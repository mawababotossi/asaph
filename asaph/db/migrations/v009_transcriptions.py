"""Migration v009 — Les transcriptions d'un chant.

Une transcription convertit un stem en événements : des frappes, des notes, des
accords. Le principe est le remplacement, pas la génération — mêmes instants,
mêmes nuances que l'enregistrement d'origine, seul le son change.

Pourquoi une table et non une colonne de `songs`, alors que `beatgrid` est bien
une colonne. La grille pèse quelques centaines de nombres et se lit à chaque
affichage ; une batterie transcrite en pèse deux à trois mille, et la ranger sur
la ligne du chant ferait payer ce poids à chaque listage de la bibliothèque,
pour une donnée qu'on ne lit qu'en jouant.

Une ligne par `(chant, nature)` : chaque transcription se régénère seule, sans
toucher aux autres. `source = 'manual'` protège une correction humaine d'un
écrasement par une redétection — même contrat que sur la grille rythmique.
"""

from __future__ import annotations

import aiosqlite

VERSION = 9
DESCRIPTION = "Transcriptions : batterie, basse, accords, mélodie"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS transcriptions (
            song_id     TEXT NOT NULL,
            kind        TEXT NOT NULL,
            data        TEXT NOT NULL,
            confidence  REAL,
            source      TEXT NOT NULL DEFAULT 'auto',
            created_at  TEXT NOT NULL,
            PRIMARY KEY (song_id, kind),
            FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
        );
    """)
