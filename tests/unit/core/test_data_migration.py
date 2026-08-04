"""Tests de la migration des données depuis l'ancien emplacement."""

from __future__ import annotations

from pathlib import Path

import pytest

from asaph.config import Settings
from asaph.core.data_migration import migrate_legacy_data_dir

pytestmark = pytest.mark.unit


def _make_settings(temp_dir: Path) -> Settings:
    """base_dir et data_dir distincts, comme en production."""
    return Settings(base_dir=temp_dir / "code", data_dir=temp_dir / "user")


def _seed_legacy(settings: Settings) -> None:
    legacy = settings.legacy_data_dir
    (legacy / "stems" / "abc123").mkdir(parents=True)
    (legacy / "stems" / "abc123" / "vocals.ogg").write_bytes(b"audio")
    (legacy / "asaph.db").write_bytes(b"sqlite")


class TestMigrateLegacyDataDir:
    def test_noop_without_legacy_directory(self, temp_dir: Path) -> None:
        settings = _make_settings(temp_dir)

        assert migrate_legacy_data_dir(settings) is False

    def test_noop_when_legacy_is_empty(self, temp_dir: Path) -> None:
        settings = _make_settings(temp_dir)
        settings.legacy_data_dir.mkdir(parents=True)

        assert migrate_legacy_data_dir(settings) is False

    def test_moves_data_to_new_location(self, temp_dir: Path) -> None:
        settings = _make_settings(temp_dir)
        _seed_legacy(settings)

        assert migrate_legacy_data_dir(settings) is True

        assert not settings.legacy_data_dir.exists()
        assert settings.db_path.read_bytes() == b"sqlite"
        assert (settings.stems_dir / "abc123" / "vocals.ogg").read_bytes() == b"audio"

    def test_moves_into_existing_empty_target(self, temp_dir: Path) -> None:
        """ensure_dirs() a pu créer la cible vide avant la migration."""
        settings = _make_settings(temp_dir)
        _seed_legacy(settings)
        settings.data_dir.mkdir(parents=True)

        assert migrate_legacy_data_dir(settings) is True

        assert not settings.legacy_data_dir.exists()
        assert (settings.stems_dir / "abc123" / "vocals.ogg").exists()

    def test_empty_directory_tree_does_not_block(self, temp_dir: Path) -> None:
        """Un squelette de répertoires vides n'est pas une donnée utilisateur."""
        settings = _make_settings(temp_dir)
        _seed_legacy(settings)
        settings.ensure_dirs()  # crée stems/, previews/, pad_files/, backups/ vides

        assert migrate_legacy_data_dir(settings) is True

        assert (settings.stems_dir / "abc123" / "vocals.ogg").exists()
        assert settings.db_path.read_bytes() == b"sqlite"

    def test_refuses_when_both_have_data(self, temp_dir: Path) -> None:
        """Jamais d'écrasement : on alerte et on laisse l'utilisateur trancher."""
        settings = _make_settings(temp_dir)
        _seed_legacy(settings)
        settings.data_dir.mkdir(parents=True)
        (settings.data_dir / "asaph.db").write_bytes(b"plus recent")

        assert migrate_legacy_data_dir(settings) is False

        assert settings.legacy_data_dir.exists()
        assert settings.db_path.read_bytes() == b"plus recent"

    def test_noop_when_paths_are_identical(self, temp_dir: Path) -> None:
        """Configuration explicite sur l'ancien chemin : on la respecte."""
        settings = Settings(base_dir=temp_dir, data_dir=temp_dir / "data")
        _seed_legacy(settings)

        assert migrate_legacy_data_dir(settings) is False
        assert settings.db_path.exists()

    def test_is_idempotent(self, temp_dir: Path) -> None:
        settings = _make_settings(temp_dir)
        _seed_legacy(settings)

        assert migrate_legacy_data_dir(settings) is True
        assert migrate_legacy_data_dir(settings) is False
        assert (settings.stems_dir / "abc123" / "vocals.ogg").exists()
