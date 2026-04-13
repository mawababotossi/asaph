"""Tests pour JobRepository — CRUD, status updates, cascade delete."""

from __future__ import annotations

import pytest

from asaph.models import JobStatus, SeparationJob, Song
from asaph.repositories.job_repo import JobRepository
from asaph.repositories.song_repo import SongRepository
from asaph.core.errors import JobNotFoundError


# =============================================================================
# Helpers
# =============================================================================


def create_test_job(song_id: str, **overrides) -> SeparationJob:
    """Crée un SeparationJob de test."""
    defaults = {
        "song_id": song_id,
        "status": JobStatus.queued,
        "progress": 0.0,
        "model": "htdemucs_6s",
        "error": None,
    }
    defaults.update(overrides)
    return SeparationJob(**defaults)


# =============================================================================
# Tests CREATE
# =============================================================================


@pytest.mark.unit
async def test_create_job(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Création d'un job basique."""
    # Créer d'abord un song
    song = Song(title="Test Song")
    await song_repo.create(song)

    job = create_test_job(song.id)
    created = await job_repo.create(job)

    assert created.id == job.id
    assert created.song_id == song.id
    assert created.status == JobStatus.queued
    assert created.progress == 0.0


@pytest.mark.unit
async def test_create_job_with_custom_model(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Création avec modèle personnalisé."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, model="htdemucs_ft")
    await job_repo.create(job)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.model == "htdemucs_ft"


@pytest.mark.unit
async def test_create_job_with_error(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Création avec message d'erreur."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(
        song.id,
        status=JobStatus.error,
        error="Model loading failed",
    )
    await job_repo.create(job)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.status == JobStatus.error
    assert retrieved.error == "Model loading failed"


# =============================================================================
# Tests READ
# =============================================================================


@pytest.mark.unit
async def test_get_by_id_success(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Récupération d'un job existant."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id)
    await job_repo.create(job)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.id == job.id
    assert retrieved.song_id == song.id


@pytest.mark.unit
async def test_get_by_id_not_found(job_repo: JobRepository):
    """❌ JobNotFoundError pour ID inexistant."""
    with pytest.raises(JobNotFoundError, match="inexistant"):
        await job_repo.get_by_id("inexistant")


@pytest.mark.unit
async def test_get_by_id_or_none_success(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Récupération optionnelle d'un job existant."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id)
    await job_repo.create(job)

    retrieved = await job_repo.get_by_id_or_none(job.id)
    assert retrieved is not None
    assert retrieved.id == job.id


@pytest.mark.unit
async def test_get_by_id_or_none_not_found(job_repo: JobRepository):
    """✅ Retourne None pour ID inexistant."""
    result = await job_repo.get_by_id_or_none("inexistant")
    assert result is None


# =============================================================================
# Tests UPDATE
# =============================================================================


@pytest.mark.unit
async def test_update_status_only(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Mise à jour du statut seul."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, status=JobStatus.queued)
    await job_repo.create(job)

    await job_repo.update_status(job.id, JobStatus.processing)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.status == JobStatus.processing
    assert retrieved.progress == 0.0  # Inchangé


@pytest.mark.unit
async def test_update_status_with_progress(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Mise à jour statut + progress en une seule opération."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, status=JobStatus.queued, progress=0.0)
    await job_repo.create(job)

    await job_repo.update_status(job.id, JobStatus.processing, progress=0.5)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.status == JobStatus.processing
    assert retrieved.progress == 0.5


@pytest.mark.unit
async def test_update_progress(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Mise à jour du progress seul."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, status=JobStatus.processing, progress=0.0)
    await job_repo.create(job)

    await job_repo.update_progress(job.id, 0.75)

    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.progress == 0.75
    assert retrieved.status == JobStatus.processing  # Inchangé


@pytest.mark.unit
async def test_update_status_workflow(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Workflow complet : queued → processing → done."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, status=JobStatus.queued)
    await job_repo.create(job)

    # Passage à processing
    await job_repo.update_status(job.id, JobStatus.processing, progress=0.1)
    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.status == JobStatus.processing
    assert retrieved.progress == 0.1

    # Mise à jour progress
    await job_repo.update_progress(job.id, 0.5)
    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.progress == 0.5

    # Completion
    await job_repo.update_status(job.id, JobStatus.done, progress=1.0)
    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.status == JobStatus.done
    assert retrieved.progress == 1.0


# =============================================================================
# Tests CASCADE DELETE (Foreign Key)
# =============================================================================


@pytest.mark.unit
async def test_job_deleted_when_song_deleted(
    job_repo: JobRepository,
    song_repo: SongRepository,
):
    """✅ CRITIQUE: Cascade delete vérifié (job supprimé avec song)."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id)
    await job_repo.create(job)

    # Supprimer le song
    await song_repo.delete(song.id)

    # Vérifier que le job est supprimé (cascade)
    result = await job_repo.get_by_id_or_none(job.id)
    assert result is None


# =============================================================================
# Tests EDGE CASES
# =============================================================================


@pytest.mark.unit
async def test_multiple_jobs_for_same_song(
    job_repo: JobRepository,
    song_repo: SongRepository,
):
    """✅ Plusieurs jobs peuvent exister pour le même song."""
    song = Song(title="Test")
    await song_repo.create(song)

    job1 = create_test_job(song.id, model="htdemucs_6s")
    job2 = create_test_job(song.id, model="htdemucs_ft")

    await job_repo.create(job1)
    await job_repo.create(job2)

    # Les deux jobs existent
    retrieved1 = await job_repo.get_by_id(job1.id)
    retrieved2 = await job_repo.get_by_id(job2.id)

    assert retrieved1.song_id == song.id
    assert retrieved2.song_id == song.id
    assert retrieved1.model == "htdemucs_6s"
    assert retrieved2.model == "htdemucs_ft"


@pytest.mark.unit
async def test_job_progress_bounds(job_repo: JobRepository, song_repo: SongRepository):
    """✅ Progress accepte 0.0 et 1.0 (bornes)."""
    song = Song(title="Test")
    await song_repo.create(song)

    job = create_test_job(song.id, progress=0.0)
    await job_repo.create(job)

    # Progress à 0.0
    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.progress == 0.0

    # Progress à 1.0
    await job_repo.update_progress(job.id, 1.0)
    retrieved = await job_repo.get_by_id(job.id)
    assert retrieved.progress == 1.0
