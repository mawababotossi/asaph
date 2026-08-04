"""Tests de la réconciliation stems sur disque / lignes en base."""

from __future__ import annotations

from pathlib import Path

import aiosqlite
import pytest

from asaph.config import Settings
from asaph.core.reconcile import (
    OrphanNotFoundError,
    available_stems,
    find_orphans,
    recover_orphan,
)
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongStatus
from asaph.repositories.song_repo import SongRepository

pytestmark = pytest.mark.unit


@pytest.fixture
async def db():
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys=ON")
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def settings(temp_dir: Path) -> Settings:
    s = Settings(base_dir=temp_dir, data_dir=temp_dir / "data")
    s.ensure_dirs()
    return s


def make_stem_dir(settings: Settings, song_id: str, stems: list[str] | None = None) -> Path:
    """Crée un dossier de stems factice sur disque."""
    stems = stems if stems is not None else list(settings.stem_names)
    directory = settings.stems_dir / song_id
    directory.mkdir(parents=True, exist_ok=True)
    for name in stems:
        (directory / f"{name}.ogg").write_bytes(b"audio")
    return directory


@pytest.fixture
def fake_analysis(monkeypatch):
    """Neutralise l'analyse audio et le mixdown ffmpeg (lourds)."""
    calls: dict[str, int] = {"mixdown": 0, "analyze": 0, "sections": 0}

    def fake_mixdown(song_dir: Path, stem_names: list[str], output_wav: Path) -> Path:
        calls["mixdown"] += 1
        output_wav.write_bytes(b"wav")
        return output_wav

    def fake_analyze(path: Path) -> dict:
        calls["analyze"] += 1
        return {"bpm": 120.0, "key": "Am", "duration": 210.0}

    def fake_detect_sections(path: Path) -> list[dict]:
        calls["sections"] += 1
        return [
            {"id": "s1", "label": "Intro", "start": 0.0, "end": 12.0},
            {"id": "s2", "label": "Verse 1", "start": 12.0, "end": 60.0},
        ]

    # `original_audio` appelle mixdown_stems dans son propre module.
    monkeypatch.setattr("asaph.services.transcode.mixdown_stems", fake_mixdown)
    # `recover_orphan` importe l'analyse au moment de l'appel (elle tire
    # librosa) : c'est donc le module de définition qu'il faut doubler.
    monkeypatch.setattr("asaph.audio_analyzer.analyze", fake_analyze)
    monkeypatch.setattr("asaph.audio_analyzer.detect_sections", fake_detect_sections)
    return calls


class TestAvailableStems:
    def test_returns_canonical_order(self, settings: Settings) -> None:
        directory = make_stem_dir(settings, "abc", ["other", "vocals", "bass"])

        assert available_stems(directory, settings) == ["vocals", "bass", "other"]

    def test_empty_when_no_ogg(self, settings: Settings) -> None:
        directory = settings.stems_dir / "vide"
        directory.mkdir(parents=True)

        assert available_stems(directory, settings) == []


class TestFindOrphans:
    async def test_empty_when_nothing_on_disk(
        self, db: aiosqlite.Connection, settings: Settings
    ) -> None:
        assert await find_orphans(db, settings) == []

    async def test_detects_directories_absent_from_db(
        self, db: aiosqlite.Connection, settings: Settings
    ) -> None:
        make_stem_dir(settings, "aaa111")
        make_stem_dir(settings, "bbb222")

        assert await find_orphans(db, settings) == ["aaa111", "bbb222"]

    async def test_ignores_songs_present_in_db(
        self, db: aiosqlite.Connection, settings: Settings
    ) -> None:
        make_stem_dir(settings, "connu")
        make_stem_dir(settings, "orphelin")
        await SongRepository(db).create(Song(id="connu", title="Déjà là"))

        assert await find_orphans(db, settings) == ["orphelin"]

    async def test_ignores_directories_without_stems(
        self, db: aiosqlite.Connection, settings: Settings
    ) -> None:
        (settings.stems_dir / "vide").mkdir(parents=True)
        make_stem_dir(settings, "complet")

        assert await find_orphans(db, settings) == ["complet"]

    async def test_no_error_when_stems_dir_missing(
        self, db: aiosqlite.Connection, temp_dir: Path
    ) -> None:
        settings = Settings(base_dir=temp_dir, data_dir=temp_dir / "absent")

        assert await find_orphans(db, settings) == []


class TestRecoverOrphan:
    async def test_recreates_song_row(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        make_stem_dir(settings, "abc123")

        song = await recover_orphan("abc123", db, settings)

        assert song.id == "abc123"
        assert song.status is SongStatus.ready
        assert song.bpm == 120.0
        assert song.key == "Am"
        assert song.duration == 210.0
        assert song.stems == list(settings.stem_names)
        assert len(song.sections) == 2

        stored = await SongRepository(db).get_by_id("abc123")
        assert stored.bpm == 120.0
        assert stored.status is SongStatus.ready

    async def test_rebuilds_original_wav_without_keeping_it(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        """~130 Mo par chant : reconstruit pour l'analyse, puis supprimé."""
        directory = make_stem_dir(settings, "abc123")

        await recover_orphan("abc123", db, settings)

        assert fake_analysis["mixdown"] == 1
        assert not (directory / "original.wav").exists()

    async def test_single_mixdown_for_both_analyses(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        make_stem_dir(settings, "abc123")

        await recover_orphan("abc123", db, settings)

        assert fake_analysis["analyze"] == 1
        assert fake_analysis["sections"] == 1
        assert fake_analysis["mixdown"] == 1

    async def test_reuses_and_preserves_existing_original_wav(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        """Un original.wav déjà présent appartient à l'appelant : on n'y touche pas."""
        directory = make_stem_dir(settings, "abc123")
        (directory / "original.wav").write_bytes(b"deja la")

        await recover_orphan("abc123", db, settings)

        assert fake_analysis["mixdown"] == 0
        assert (directory / "original.wav").read_bytes() == b"deja la"

    async def test_only_declares_present_stems(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        make_stem_dir(settings, "partiel", ["vocals", "drums"])

        song = await recover_orphan("partiel", db, settings)

        assert song.stems == ["vocals", "drums"]

    async def test_rejects_unknown_directory(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        with pytest.raises(OrphanNotFoundError):
            await recover_orphan("inexistant", db, settings)

    async def test_rejects_directory_without_stems(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        (settings.stems_dir / "vide").mkdir(parents=True)

        with pytest.raises(OrphanNotFoundError):
            await recover_orphan("vide", db, settings)

    async def test_rejects_song_already_in_db(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        make_stem_dir(settings, "connu")
        await SongRepository(db).create(Song(id="connu", title="Déjà là"))

        with pytest.raises(OrphanNotFoundError):
            await recover_orphan("connu", db, settings)

    async def test_recovered_song_is_no_longer_orphan(
        self, db: aiosqlite.Connection, settings: Settings, fake_analysis
    ) -> None:
        make_stem_dir(settings, "abc123")

        await recover_orphan("abc123", db, settings)

        assert await find_orphans(db, settings) == []
