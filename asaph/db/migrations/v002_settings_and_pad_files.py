"""Migration v002 — Tables settings et pad_files.

Ajoute le stockage des paramètres applicatifs et des fichiers audio pad uploadés.
"""

from __future__ import annotations

import aiosqlite

VERSION = 2
DESCRIPTION = "Tables settings et pad_files"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pad_files (
            id         TEXT PRIMARY KEY,
            filename   TEXT NOT NULL,
            filepath   TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
    """)
