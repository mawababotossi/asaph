"""Migration v004 — Band Cues.

Ajoute la colonne cues (JSON) à la table songs.
"""

from __future__ import annotations

import aiosqlite

VERSION = 4
DESCRIPTION = "Band cues pour le worship spontané"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        ALTER TABLE songs ADD COLUMN cues TEXT NOT NULL DEFAULT '[]';
    """)
