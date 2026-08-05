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


class JobKind(str, Enum):
    """Le métier d'un job. La file est commune, le travail ne l'est pas.

    `separation` part d'un mixdown et produit des stems ; `stem_import` part de
    stems déjà séparées et n'a donc rien à séparer. Les deux partagent l'ordre
    de service, la reprise et l'annulation — d'où une seule file.
    """

    separation = "separation"
    stem_import = "stem_import"


class JobStatus(str, Enum):
    queued = "queued"
    processing = "processing"
    done = "done"
    error = "error"
    cancelled = "cancelled"


#: États dont plus rien ne sort. L'ouvrier n'y touche plus, le flux d'évènements
#: peut cesser de les suivre, et la source sur disque peut être effacée.
TERMINAL_JOB_STATUSES = frozenset(
    {JobStatus.done, JobStatus.error, JobStatus.cancelled}
)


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


class BeatGrid(BaseModel):
    """Grille rythmique d'un chant : où tombent les temps, et lesquels sont forts.

    C'est ce qui transforme un saut de section en geste musical. Les deux
    listes sont en secondes depuis le début du morceau, et `downbeats` est un
    sous-ensemble de `beats` — la redondance est volontaire : le client
    quantifie sur l'une ou l'autre sans avoir à refaire le tri à chaque saut.

    `source` distingue une grille détectée d'une grille corrigée à la main.
    La détection se trompe sur du worship rubato ; une correction manuelle ne
    doit pas être écrasée par une redétection silencieuse.
    """

    bpm: float = 0.0
    time_signature: int = 4
    beats: list[float] = Field(default_factory=list)
    downbeats: list[float] = Field(default_factory=list)
    source: Literal["auto", "manual"] = "auto"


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
    beatgrid: BeatGrid | None = None  # None = chant importé avant le Lot 5, ou détection échouée
    #: SHA-256 du fichier importé. Sert à ne pas séparer deux fois le même.
    source_hash: str | None = None
    mixer_state: dict | None = None # dictionary containing volumes/mutes
    status: SongStatus = SongStatus.importing
    created_at: datetime = Field(default_factory=_now)
    error: str | None = None


class SeparationJob(BaseModel):
    """Une séparation à faire, ou en cours, ou faite.

    Depuis le Lot 6 cet objet **est** la file d'attente : il porte de quoi
    reprendre le travail après un arrêt du serveur — la source sur disque, le
    nombre de tentatives déjà faites, et la dernière fois qu'un ouvrier a donné
    signe de vie.
    """

    id: str = Field(default_factory=_uuid)
    song_id: str
    status: JobStatus = JobStatus.queued
    progress: float = 0.0
    #: Le métier du job. Par défaut la séparation — c'était le seul avant v007.
    kind: JobKind = JobKind.separation
    #: Modèle de séparation. Sans objet pour un `stem_import`, qui ne sépare rien.
    model: str = "htdemucs_6s"
    error: str | None = None
    created_at: datetime = Field(default_factory=_now)
    started_at: datetime | None = None
    #: Dernier signe de vie de l'ouvrier. Périmé = job à reprendre.
    heartbeat_at: datetime | None = None
    attempts: int = 0
    #: Fichier d'origine, conservé jusqu'à la fin du job. `None` = plus rien à séparer.
    source_path: str | None = None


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
