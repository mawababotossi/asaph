"""Migration v001 — Schéma initial complet.

Regroupe le schéma original + toutes les migrations ad-hoc historiques
(sections, fade_in, fade_out, mixer_state) en une seule migration propre.
"""

from __future__ import annotations

import aiosqlite

VERSION = 1
DESCRIPTION = "Schéma initial (songs + jobs)"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS songs (
            id          TEXT PRIMARY KEY,
            title       TEXT NOT NULL DEFAULT '',
            artist      TEXT NOT NULL DEFAULT '',
            bpm         REAL,
            key_sig     TEXT,
            duration    REAL NOT NULL DEFAULT 0.0,
            stems       TEXT NOT NULL DEFAULT '[]',
            sections    TEXT NOT NULL DEFAULT '[]',
            fade_in     REAL NOT NULL DEFAULT 0.0,
            fade_out    REAL NOT NULL DEFAULT 0.0,
            mixer_state TEXT,
            status      TEXT NOT NULL DEFAULT 'importing',
            created_at  TEXT NOT NULL,
            error       TEXT
        );

        CREATE TABLE IF NOT EXISTS jobs (
            id          TEXT PRIMARY KEY,
            song_id     TEXT NOT NULL,
            status      TEXT NOT NULL DEFAULT 'queued',
            progress    REAL NOT NULL DEFAULT 0.0,
            model       TEXT NOT NULL DEFAULT 'htdemucs_6s',
            error       TEXT,
            FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
        );
    """)
