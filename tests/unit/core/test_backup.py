"""Tests des sauvegardes de la base SQLite."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from asaph.config import Settings
from asaph.core.backup import rotate_backups, snapshot_db

pytestmark = pytest.mark.unit


@pytest.fixture
def settings(temp_dir: Path) -> Settings:
    s = Settings(base_dir=temp_dir, data_dir=temp_dir / "data")
    s.ensure_dirs()
    return s


def _seed_db(path: Path, rows: int = 3) -> None:
    conn = sqlite3.connect(str(path))
    conn.execute("CREATE TABLE songs (id TEXT PRIMARY KEY, title TEXT)")
    conn.executemany(
        "INSERT INTO songs VALUES (?, ?)",
        [(f"id{i}", f"Chant {i}") for i in range(rows)],
    )
    conn.commit()
    conn.close()


class TestSnapshotDb:
    def test_returns_none_when_no_database(self, settings: Settings) -> None:
        assert snapshot_db(settings) is None

    def test_creates_readable_copy(self, settings: Settings) -> None:
        _seed_db(settings.db_path, rows=3)

        backup = snapshot_db(settings)

        assert backup is not None
        assert backup.exists()
        assert backup.parent == settings.backups_dir
        conn = sqlite3.connect(str(backup))
        assert conn.execute("SELECT count(*) FROM songs").fetchone()[0] == 3
        conn.close()

    def test_snapshot_works_while_database_is_open(self, settings: Settings) -> None:
        """L'API backup() de sqlite3 doit produire un instantané cohérent."""
        _seed_db(settings.db_path, rows=2)
        holder = sqlite3.connect(str(settings.db_path))
        holder.execute("INSERT INTO songs VALUES ('extra', 'En cours')")
        holder.commit()

        try:
            backup = snapshot_db(settings)
        finally:
            holder.close()

        conn = sqlite3.connect(str(backup))
        assert conn.execute("SELECT count(*) FROM songs").fetchone()[0] == 3
        conn.close()

    def test_two_snapshots_do_not_collide(self, settings: Settings) -> None:
        _seed_db(settings.db_path)

        first = snapshot_db(settings)
        second = snapshot_db(settings)

        assert first != second
        assert first.exists() and second.exists()

    def test_applies_rotation(self, settings: Settings) -> None:
        _seed_db(settings.db_path)

        for _ in range(4):
            snapshot_db(settings, keep=2)

        assert len(list(settings.backups_dir.glob("asaph-*.db"))) == 2


class TestRotateBackups:
    def _make(self, directory: Path, names: list[str]) -> None:
        for name in names:
            (directory / name).write_bytes(b"x")

    def test_keeps_the_most_recent(self, temp_dir: Path) -> None:
        self._make(temp_dir, [
            "asaph-20260101-000000.db",
            "asaph-20260102-000000.db",
            "asaph-20260103-000000.db",
        ])

        removed = rotate_backups(temp_dir, keep=2)

        assert [p.name for p in removed] == ["asaph-20260101-000000.db"]
        remaining = sorted(p.name for p in temp_dir.glob("asaph-*.db"))
        assert remaining == [
            "asaph-20260102-000000.db",
            "asaph-20260103-000000.db",
        ]

    def test_noop_when_under_limit(self, temp_dir: Path) -> None:
        self._make(temp_dir, ["asaph-20260101-000000.db"])

        assert rotate_backups(temp_dir, keep=5) == []
        assert len(list(temp_dir.glob("asaph-*.db"))) == 1

    def test_ignores_unrelated_files(self, temp_dir: Path) -> None:
        self._make(temp_dir, ["asaph-20260101-000000.db"])
        (temp_dir / "notes.txt").write_text("garder")

        rotate_backups(temp_dir, keep=0)

        assert (temp_dir / "notes.txt").exists()
        assert list(temp_dir.glob("asaph-*.db")) == []

    def test_missing_directory_is_not_an_error(self, temp_dir: Path) -> None:
        assert rotate_backups(temp_dir / "absent", keep=3) == []
