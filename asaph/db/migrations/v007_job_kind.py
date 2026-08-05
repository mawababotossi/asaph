"""Migration v007 — Un job dit désormais quel travail il porte.

Jusqu'ici la file n'avait qu'un métier : séparer un mixdown en stems. Le type
de travail était donc implicite, et l'ouvrier pouvait appeler `process_song`
sans se poser de question.

L'import de stems déjà séparées casse cette hypothèse. Le travail n'est plus le
même — aucun modèle à charger, aucun GPU, mais une extraction d'archive, un
regroupement de pistes et un encodage — alors que tout le reste de la file
convient parfaitement : même ordre de service, même reprise après un arrêt du
serveur, même annulation par battement de cœur.

`kind` est donc la plus petite chose à ajouter pour que la file serve deux
métiers au lieu d'un. Les jobs existants sont des séparations par définition :
c'est le seul métier qui existait quand ils ont été créés.
"""

from __future__ import annotations

import aiosqlite

VERSION = 7
DESCRIPTION = "Type de travail porté par un job (séparation ou import de stems)"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        ALTER TABLE jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'separation';
    """)
