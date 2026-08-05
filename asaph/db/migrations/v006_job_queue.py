"""Migration v006 — La table `jobs` devient une vraie file d'attente.

Jusqu'ici un job était un **compte rendu** : le traitement vivait dans une
tâche de fond du serveur, et la ligne en base ne servait qu'à raconter où il en
était. Tuer le serveur perdait le travail sans laisser de trace exploitable —
le job restait `processing` pour toujours, et le chant `separating`.

Cinq colonnes changent cela.

`created_at` donne un ordre de service stable ; `started_at` et `heartbeat_at`
disent qu'un ouvrier tient le job et qu'il est vivant ; `attempts` compte les
reprises pour qu'un job qui fait tomber le worker à chaque essai finisse en
erreur plutôt qu'en boucle ; `source_path` est le plus important — sans le
fichier d'origine conservé sur disque, reprendre un job n'a aucun sens, il n'y
a plus rien à séparer.

`songs.source_hash` sert la déduplication : deux imports du même fichier ne
valent pas deux fois huit minutes de GPU.

Les jobs existants sont datés de maintenant : leur ordre relatif est perdu,
mais un job d'avant cette migration est de toute façon terminé ou irrécupérable.
"""

from __future__ import annotations

import aiosqlite

VERSION = 6
DESCRIPTION = "File d'attente persistée pour la séparation"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        ALTER TABLE jobs ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
        ALTER TABLE jobs ADD COLUMN started_at TEXT;
        ALTER TABLE jobs ADD COLUMN heartbeat_at TEXT;
        ALTER TABLE jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE jobs ADD COLUMN source_path TEXT;

        UPDATE jobs SET created_at = datetime('now') WHERE created_at = '';

        -- L'ouvrier lit cet index à chaque tour de boucle : « le plus ancien
        -- job en attente ». Sans lui, un balayage complet toutes les secondes.
        CREATE INDEX IF NOT EXISTS idx_jobs_status_created
            ON jobs (status, created_at);

        ALTER TABLE songs ADD COLUMN source_hash TEXT;
        CREATE INDEX IF NOT EXISTS idx_songs_source_hash ON songs (source_hash);
    """)
