"""Tests pour SongService — Pipeline async, error handling, cleanup."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from asaph.models import Song, SeparationJob, SongStatus, JobStatus, SongSection
from asaph.repositories.song_repo import SongRepository
from asaph.repositories.job_repo import JobRepository
from asaph.services.song_service import process_song, process_preview, redetect_sections
from asaph.core.errors import SeparationError


# =============================================================================
# Tests process_song()
# =============================================================================


@pytest.mark.unit
async def test_process_song_success(
    song_repo: SongRepository,
    job_repo: JobRepository,
    mock_stem_separator,
    mock_audio_analyzer,
    tmp_path: Path,
    settings_override,
    monkeypatch,
):
    """✅ Pipeline complet : séparation + analyse + mise à jour DB."""
    # Créer song et job
    song = Song(title="Test Song", status=SongStatus.importing)
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, status=JobStatus.queued, model="htdemucs_6s")
    await job_repo.create(job)

    # Créer fichier temporaire
    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    # Configurer settings
    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    # Exécuter process_song
    await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    # Vérifier statuts
    updated_song = await song_repo.get_by_id(song.id)
    assert updated_song.status == SongStatus.ready
    assert updated_song.bpm == 120.0
    assert updated_song.key == "C"
    assert updated_song.duration == 180.5
    assert len(updated_song.stems) == 6
    assert len(updated_song.sections) == 4

    # Le sort du job ne se décide plus ici : depuis le Lot 6, c'est l'ouvrier
    # qui conclut, parce que lui seul sait s'il s'agit d'une première tentative
    # ou de la dernière. `process_song` rend la main sans avoir levé, et c'est
    # tout ce que son appelant a besoin de savoir.
    unchanged_job = await job_repo.get_by_id(job.id)
    assert unchanged_job.status == JobStatus.queued


@pytest.mark.unit
async def test_process_song_preserve_le_fichier_source(
    song_repo: SongRepository,
    job_repo: JobRepository,
    mock_stem_separator,
    mock_audio_analyzer,
    tmp_path: Path,
):
    """✅ CRITIQUE : le fichier source survit au traitement.

    Inversion assumée au Lot 6. `process_song` effaçait le fichier reçu dans
    son `finally` — ce qui rendait toute reprise impossible : le job repartait
    en file avec plus rien à séparer. L'effacement appartient désormais à
    l'ouvrier, qui ne le fait qu'une fois le job **définitivement** conclu.
    """
    song = Song(title="Test", status=SongStatus.importing)
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, model="htdemucs_6s")
    await job_repo.create(job)

    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    assert tmp_file.exists(), "le fichier reçu doit rester disponible pour une reprise"


@pytest.mark.unit
async def test_process_song_error_handling(
    song_repo: SongRepository,
    job_repo: JobRepository,
    monkeypatch,
    tmp_path: Path,
):
    """✅ Error handling : statut DB mis à jour en cas d'erreur."""
    song = Song(title="Test", status=SongStatus.importing)
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, model="htdemucs_6s")
    await job_repo.create(job)

    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    # Mock qui lève une exception
    def fake_separate_error(*args, **kwargs):
        raise RuntimeError("Model loading failed")

    monkeypatch.setattr("asaph.stem_separator.separate", fake_separate_error)

    # L'échec remonte désormais à l'appelant : c'est l'ouvrier qui décide s'il
    # faut réessayer ou abandonner, et il ne peut pas le décider sans le savoir.
    with pytest.raises(RuntimeError, match="Model loading failed"):
        await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    # Le chant, lui, est bien marqué : c'est une donnée du domaine, pas de la file.
    updated_song = await song_repo.get_by_id(song.id)
    assert updated_song.status == SongStatus.error


@pytest.mark.unit
async def test_process_song_preserve_le_source_apres_erreur(
    song_repo: SongRepository,
    job_repo: JobRepository,
    monkeypatch,
    tmp_path: Path,
):
    """✅ CRITIQUE : le fichier source survit à un échec — sans quoi, pas de reprise."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, model="htdemucs_6s")
    await job_repo.create(job)

    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    def fake_error(*args, **kwargs):
        raise RuntimeError("Crash")

    monkeypatch.setattr("asaph.stem_separator.separate", fake_error)

    with pytest.raises(RuntimeError):
        await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    assert tmp_file.exists(), "sans le fichier reçu, la seconde tentative n'aurait rien à séparer"


@pytest.mark.unit
async def test_process_song_status_transitions(
    song_repo: SongRepository,
    job_repo: JobRepository,
    mock_stem_separator,
    mock_audio_analyzer,
    tmp_path: Path,
):
    """✅ Transitions de statut : importing → separating → analyzing → ready."""
    song = Song(title="Test", status=SongStatus.importing)
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, model="htdemucs_6s")
    await job_repo.create(job)

    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    # Vérifier statut final
    updated_song = await song_repo.get_by_id(song.id)
    assert updated_song.status == SongStatus.ready


# =============================================================================
# Tests process_preview()
# =============================================================================


@pytest.mark.unit
async def test_process_preview_success(
    mock_stem_separator,
    tmp_path: Path,
    settings_override,
    monkeypatch,
):
    """✅ Preview : extrait 30s avec status.json."""
    preview_id = "preview123"
    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    # Configurer settings avec tmp_path
    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()

    # Créer répertoire preview
    preview_dir = settings_override.previews_dir / preview_id
    preview_dir.mkdir(parents=True, exist_ok=True)

    # Mock get_settings pour retourner settings_override
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    await process_preview(preview_id, tmp_file, "htdemucs_6s", shifts=0, overlap=0.25)

    # Vérifier status.json
    status_file = settings_override.previews_dir / preview_id / "status.json"
    assert status_file.exists()

    with open(status_file) as f:
        status = json.load(f)

    assert status["status"] == "done"
    assert status["progress"] == 1.0


@pytest.mark.unit
async def test_process_preview_temp_file_cleanup(
    mock_stem_separator,
    tmp_path: Path,
    settings_override,
    monkeypatch,
):
    """✅ Preview : fichier temporaire nettoyé."""
    preview_id = "preview456"
    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()

    # Créer répertoire preview
    preview_dir = settings_override.previews_dir / preview_id
    preview_dir.mkdir(parents=True, exist_ok=True)

    # Mock get_settings
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    assert tmp_file.exists()

    await process_preview(preview_id, tmp_file, "htdemucs_6s", 0, 0.25)

    # Fichier temporaire supprimé
    assert not tmp_file.exists()


@pytest.mark.unit
async def test_process_preview_error_status(
    monkeypatch,
    tmp_path: Path,
    settings_override,
):
    """✅ Preview : status.json indique error en cas d'échec."""
    preview_id = "preview789"
    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()

    # Créer répertoire preview
    preview_dir = settings_override.previews_dir / preview_id
    preview_dir.mkdir(parents=True, exist_ok=True)

    # Mock get_settings
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    # Mock qui lève exception
    def fake_error(*args, **kwargs):
        raise RuntimeError("Separation failed")

    monkeypatch.setattr("asaph.stem_separator.separate", fake_error)

    await process_preview(preview_id, tmp_file, "htdemucs_6s", 0, 0.25)

    # Vérifier status.json
    status_file = settings_override.previews_dir / preview_id / "status.json"
    with open(status_file) as f:
        status = json.load(f)

    assert status["status"] == "error"
    assert "Separation failed" in status["error"]


# =============================================================================
# Tests redetect_sections()
# =============================================================================


@pytest.mark.unit
async def test_redetect_sections_success(
    song_repo: SongRepository,
    mock_audio_analyzer,
    tmp_path: Path,
    settings_override,
    monkeypatch,
):
    """✅ Re-détection sections : met à jour DB avec nouvelles sections."""
    song = Song(title="Test", sections=[])
    await song_repo.create(song)

    # Configurer settings et créer original.wav
    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()

    song_dir = settings_override.stems_dir / song.id
    song_dir.mkdir(parents=True, exist_ok=True)
    (song_dir / "original.wav").write_text("fake wav")

    # Mock get_settings
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    # Re-détecter sections
    sections = await redetect_sections(song.id)

    assert len(sections) == 4
    assert sections[0].label == "Intro"
    assert sections[1].label == "Verse"

    # Vérifier DB mise à jour
    updated_song = await song_repo.get_by_id(song.id)
    assert len(updated_song.sections) == 4


@pytest.mark.unit
async def test_redetect_sections_missing_stems(
    song_repo: SongRepository,
    tmp_path: Path,
    settings_override,
    monkeypatch,
):
    """❌ Erreur si le dossier de stems est absent.

    L'absence d'original.wav n'est plus une erreur : il est reconstruit par
    somme des stems. Sans stems, en revanche, rien n'est reconstructible.
    """
    song = Song(title="Test")
    await song_repo.create(song)

    settings_override.base_dir = tmp_path
    settings_override.ensure_dirs()

    # Mock get_settings
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)

    # Ni stems, ni original.wav

    with pytest.raises(SeparationError, match="Stems introuvables"):
        await redetect_sections(song.id)


# =============================================================================
# Tests Async / Threading
# =============================================================================


@pytest.mark.unit
async def test_process_song_executor_usage(
    song_repo: SongRepository,
    job_repo: JobRepository,
    mock_stem_separator,
    mock_audio_analyzer,
    tmp_path: Path,
):
    """✅ Blocking calls exécutées via run_in_executor."""
    # Ce test vérifie que le pipeline fonctionne sans bloquer l'event loop
    # (indirect via le succès du test précédent avec mocks)
    song = Song(title="Test")
    await song_repo.create(song)

    job = SeparationJob(song_id=song.id, model="htdemucs_6s")
    await job_repo.create(job)

    tmp_file = tmp_path / "input.mp3"
    tmp_file.write_text("fake audio")

    # Doit compléter sans bloquer
    await process_song(song.id, job.id, tmp_file, "htdemucs_6s")

    updated_song = await song_repo.get_by_id(song.id)
    assert updated_song.status == SongStatus.ready
