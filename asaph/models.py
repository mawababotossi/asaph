"""Schemas Pydantic et creation de la base SQLite."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

class CueType(str, Enum):
    key_change = "key_change"
    dynamic_change = "dynamic_change"
    solo_warning = "solo_warning"
    drum_break = "drum_break"
    custom = "custom"


class SongStatus(str, Enum):
    importing = "importing"
    separating = "separating"
    analyzing = "analyzing"
    ready = "ready"
    error = "error"


class JobStatus(str, Enum):
    queued = "queued"
    processing = "processing"
    done = "done"
    error = "error"


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------

def _uuid() -> str:
    return uuid.uuid4().hex[:12]


def _now() -> datetime:
    return datetime.now(timezone.utc)


class SongSection(BaseModel):
    id: str
    label: str          # "Section A", "Chorus", etc. (renommable)
    start: float        # secondes
    end: float          # secondes
    type: str = "auto"
    color: str = ""


class BandCue(BaseModel):
    id: str = Field(default_factory=_uuid)
    timestamp: float          # Position en secondes
    type: CueType = CueType.custom
    message: str = ""
    countdown_seconds: int = 4
    visual_color: str = "#FF6B6B"


class Song(BaseModel):
    id: str = Field(default_factory=_uuid)
    title: str = ""
    artist: str = ""
    bpm: float | None = None
    key: str | None = None
    duration: float = 0.0
    stems: list[str] = Field(default_factory=list)
    sections: list[SongSection] = Field(default_factory=list)
    fade_in: float = 0.0   # seconds, 0 = disabled
    fade_out: float = 0.0  # seconds, 0 = disabled
    cues: list[BandCue] = Field(default_factory=list)
    mixer_state: dict | None = None # dictionary containing volumes/mutes
    status: SongStatus = SongStatus.importing
    created_at: datetime = Field(default_factory=_now)
    error: str | None = None


class SeparationJob(BaseModel):
    id: str = Field(default_factory=_uuid)
    song_id: str
    status: JobStatus = JobStatus.queued
    progress: float = 0.0
    model: str = "htdemucs_6s"
    error: str | None = None


class PadPack(BaseModel):
    id: str = Field(default_factory=_uuid)
    name: str
    created_at: datetime = Field(default_factory=_now)


class PadFile(BaseModel):
    id: str = Field(default_factory=_uuid)
    filename: str
    filepath: str
    pack_id: str | None = None
    note: str | None = None  # 'C', 'C#', 'D', ... 'B'
    created_at: datetime = Field(default_factory=_now)


class SettingsUpdate(BaseModel):
    settings: dict[str, str]


# ---------------------------------------------------------------------------
# SQLite schema
# ---------------------------------------------------------------------------

SCHEMA_SQL = """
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
"""
