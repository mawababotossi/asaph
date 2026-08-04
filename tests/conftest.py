"""Fixtures globales pour tous les tests."""

from __future__ import annotations

import tempfile
from pathlib import Path

import aiosqlite
import pytest

from asaph.config import Settings
from asaph.db.migrator import run_migrations
from asaph.repositories.job_repo import JobRepository
from asaph.repositories.pad_file_repo import PadFileRepository
from asaph.repositories.pad_pack_repo import PadPackRepository
from asaph.repositories.settings_repo import SettingsRepository
from asaph.repositories.song_repo import SongRepository


@pytest.fixture(scope="session")
def test_data_dir() -> Path:
    """Chemin vers le répertoire fixtures/ contenant les fichiers de test."""
    return Path(__file__).parent / "fixtures"


@pytest.fixture
def temp_dir() -> Path:
    """Répertoire temporaire isolé pour chaque test.

    Se nettoie automatiquement après le test.
    """
    with tempfile.TemporaryDirectory() as tmpdir:
        yield Path(tmpdir)


@pytest.fixture
def settings_override(temp_dir: Path) -> Settings:
    """Settings de test avec chemins temporaires.

    Utilise un répertoire temporaire pour éviter les conflits
    avec les données réelles de l'application.

    `data_dir` est passé explicitement : depuis qu'il est indépendant de
    `base_dir`, il vaut par défaut le répertoire personnel de l'utilisateur.
    L'omettre ferait écrire les tests dans la vraie bibliothèque.
    """
    settings = Settings(
        base_dir=temp_dir,
        data_dir=temp_dir / "data",
        stem_model="htdemucs_6s",  # Modèle plus rapide pour tests
    )
    # Créer les répertoires nécessaires
    settings.ensure_dirs()
    return settings


# ---------------------------------------------------------------------------
# Base de données et repositories
#
# Ces fixtures vivaient dans `tests/unit/repositories/conftest.py` et n'étaient
# donc visibles que des tests de ce répertoire — ce qui laissait huit tests de
# `tests/unit/services/` en erreur permanente sur « fixture 'song_repo' not
# found ». Elles sont désormais globales : les services ont autant besoin d'une
# base que les repositories.
# ---------------------------------------------------------------------------


@pytest.fixture
async def db_connection():
    """Base SQLite in-memory, migrations appliquées, détruite après le test."""
    db = await aiosqlite.connect(":memory:")
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys=ON")
    await run_migrations(db)

    yield db

    await db.close()


@pytest.fixture
async def song_repo(db_connection: aiosqlite.Connection) -> SongRepository:
    return SongRepository(db_connection)


@pytest.fixture
async def job_repo(db_connection: aiosqlite.Connection) -> JobRepository:
    return JobRepository(db_connection)


@pytest.fixture
async def pad_file_repo(db_connection: aiosqlite.Connection) -> PadFileRepository:
    return PadFileRepository(db_connection)


@pytest.fixture
async def pad_pack_repo(db_connection: aiosqlite.Connection) -> PadPackRepository:
    return PadPackRepository(db_connection)


@pytest.fixture
async def settings_repo(db_connection: aiosqlite.Connection) -> SettingsRepository:
    return SettingsRepository(db_connection)
