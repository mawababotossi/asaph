"""Fixtures pour les tests de repositories.

Fournit une DB SQLite in-memory avec les migrations appliquées
et des fixtures pour tous les repositories.
"""

from __future__ import annotations

import pytest
import aiosqlite

from asaph.db.migrator import run_migrations
from asaph.repositories.song_repo import SongRepository
from asaph.repositories.job_repo import JobRepository
from asaph.repositories.pad_file_repo import PadFileRepository
from asaph.repositories.pad_pack_repo import PadPackRepository
from asaph.repositories.settings_repo import SettingsRepository


@pytest.fixture
async def db_connection():
    """DB SQLite in-memory avec migrations appliquées.

    Se nettoie automatiquement après chaque test.
    """
    db = await aiosqlite.connect(":memory:")
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys=ON")

    # Appliquer toutes les migrations
    await run_migrations(db)

    yield db

    await db.close()


@pytest.fixture
async def song_repo(db_connection: aiosqlite.Connection) -> SongRepository:
    """Repository pour la gestion des chansons."""
    return SongRepository(db_connection)


@pytest.fixture
async def job_repo(db_connection: aiosqlite.Connection) -> JobRepository:
    """Repository pour la gestion des jobs de traitement."""
    return JobRepository(db_connection)


@pytest.fixture
async def pad_file_repo(db_connection: aiosqlite.Connection) -> PadFileRepository:
    """Repository pour la gestion des fichiers pad."""
    return PadFileRepository(db_connection)


@pytest.fixture
async def pad_pack_repo(db_connection: aiosqlite.Connection) -> PadPackRepository:
    """Repository pour la gestion des packs de pads."""
    return PadPackRepository(db_connection)


@pytest.fixture
async def settings_repo(db_connection: aiosqlite.Connection) -> SettingsRepository:
    """Repository pour la gestion des paramètres."""
    return SettingsRepository(db_connection)
