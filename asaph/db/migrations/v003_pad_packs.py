"""Migration v003 — Pad packs (un fichier audio par tonalité).

Ajoute la table pad_packs et les colonnes pack_id/note à pad_files.
"""

from __future__ import annotations

import aiosqlite

VERSION = 3
DESCRIPTION = "Pad packs (fichier audio par tonalité)"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS pad_packs (
            id         TEXT PRIMARY KEY,
            name       TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        ALTER TABLE pad_files ADD COLUMN pack_id TEXT REFERENCES pad_packs(id);
        ALTER TABLE pad_files ADD COLUMN note TEXT;
    """)
