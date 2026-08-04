"""Routes pour les chants : CRUD, import, mixer, fade, sections."""

from __future__ import annotations

import asyncio
import shutil
import tempfile
from pathlib import Path

import aiosqlite
from fastapi import APIRouter, Depends, File, Form, UploadFile
from pydantic import BaseModel, Field, field_validator

from ..core.background_tasks import create_safe_task
from ..core.capabilities import has_separation_engine
from ..core.errors import SeparationEngineMissingError, ValidationError
from ..core.file_validator import validate_media_file
from ..db.connection import db_dependency
from ..models import BandCue, CueType, Song, SeparationJob, SongSection
from ..repositories.song_repo import SongRepository
from ..repositories.job_repo import JobRepository
from ..services.song_service import process_song

router = APIRouter(prefix="/api", tags=["songs"])


# --- DTOs --------------------------------------------------------------------

class SongUpdate(BaseModel):
    """Champs éditables d'un chant.

    Les deux sont optionnels : on ne modifie que ce qui est fourni. Le titre et
    l'artiste ne sont déduits d'aucun fichier — ils n'existent qu'en base, et
    sont donc les seules métadonnées qu'une perte de base rend irrécupérables.
    """

    title: str | None = Field(default=None, max_length=200)
    artist: str | None = Field(default=None, max_length=200)

    @field_validator("title", "artist")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None


class FadeUpdate(BaseModel):
    fade_in: float = 0.0
    fade_out: float = 0.0

class SectionCreate(BaseModel):
    label: str
    start: float
    end: float
    type: str = "auto"
    color: str = ""

class SectionUpdate(BaseModel):
    label: str | None = None
    start: float | None = None
    end: float | None = None
    type: str | None = None
    color: str | None = None

class CueCreate(BaseModel):
    timestamp: float
    type: CueType = CueType.custom
    message: str = ""
    countdown_seconds: int = 4
    visual_color: str = "#FF6B6B"

class CueUpdate(BaseModel):
    timestamp: float | None = None
    type: CueType | None = None
    message: str | None = None
    countdown_seconds: int | None = None
    visual_color: str | None = None


# --- Endpoints ---------------------------------------------------------------

@router.post("/songs/import")
async def import_song(
    file: UploadFile = File(...),
    title: str = Form(""),
    artist: str = Form(""),
    model: str = Form("bs_roformer"),
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Upload un fichier audio/vidéo et lance la séparation en background."""
    # Avant tout le reste : sans moteur, l'import ne peut aboutir. Le refuser
    # ici évite de créer un chant qui finirait en « erreur » quelques secondes
    # plus tard, et laisse l'interface proposer l'installation.
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    # Valider le fichier
    await validate_media_file(file)

    suffix = Path(file.filename).suffix
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    content = await file.read()
    tmp.write(content)
    tmp.close()
    tmp_path = Path(tmp.name)

    if not title:
        title = Path(file.filename).stem.replace("_", " ").replace("-", " ").title()

    song = Song(title=title, artist=artist)
    job = SeparationJob(song_id=song.id)

    song_repo = SongRepository(db)
    job_repo = JobRepository(db)
    await song_repo.create(song)
    await job_repo.create(job)

    create_safe_task(
        process_song(song.id, job.id, tmp_path, model),
        name=f"process_song_{song.id}"
    )

    return {"song_id": song.id, "job_id": job.id}


@router.get("/jobs/{job_id}")
async def get_job_status(
    job_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Statut de la séparation."""
    repo = JobRepository(db)
    job = await repo.get_by_id(job_id)  # lève JobNotFoundError
    return job.model_dump()


@router.get("/songs")
async def get_songs(db: aiosqlite.Connection = Depends(db_dependency)):
    """Liste des chants."""
    repo = SongRepository(db)
    songs = await repo.list_all()
    return [s.model_dump() for s in songs]


@router.get("/songs/{song_id}")
async def get_song_detail(
    song_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Détails d'un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)
    return song.model_dump()


@router.put("/songs/{song_id}")
async def update_song(
    song_id: str,
    body: SongUpdate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Renomme un chant (titre et/ou artiste)."""
    if body.title is None and body.artist is None:
        raise ValidationError("Fournir au moins un champ : title ou artist")
    if body.title is not None and not body.title:
        raise ValidationError("Le titre ne peut pas être vide")

    repo = SongRepository(db)
    await repo.get_by_id(song_id)  # vérifie existence (404 sinon)
    await repo.update_details(song_id, title=body.title, artist=body.artist)
    song = await repo.get_by_id(song_id)
    return song.model_dump()


@router.put("/songs/{song_id}/mixer")
async def update_song_mixer(
    song_id: str,
    mixer_state: dict,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour l'état du mixer pour ce chant."""
    repo = SongRepository(db)
    await repo.get_by_id(song_id)  # vérifie existence
    await repo.update_mixer_state(song_id, mixer_state)
    return {"status": "ok"}


@router.put("/songs/{song_id}/fade")
async def update_fade(
    song_id: str,
    body: FadeUpdate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour les durées de fade d'un chant."""
    repo = SongRepository(db)
    await repo.get_by_id(song_id)
    await repo.update_fade(song_id, body.fade_in, body.fade_out)
    return {"ok": True}


@router.put("/songs/{song_id}/sections")
async def update_sections(
    song_id: str,
    sections: list[SongSection],
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour les sections d'un chant."""
    repo = SongRepository(db)
    await repo.get_by_id(song_id)
    await repo.update_sections(song_id, sections)
    return {"ok": True}


@router.post("/songs/{song_id}/sections")
async def add_section(
    song_id: str,
    body: SectionCreate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Ajoute une section à un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)

    from ..models import _uuid
    section = SongSection(
        id=_uuid(),
        label=body.label,
        start=body.start,
        end=body.end,
        type=body.type,
        color=body.color
    )
    song.sections.append(section)
    song.sections.sort(key=lambda s: s.start)
    await repo.update_sections(song_id, song.sections)
    return section.model_dump()


@router.put("/songs/{song_id}/sections/{section_id}")
async def update_section(
    song_id: str,
    section_id: str,
    body: SectionUpdate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour une section d'un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)
    
    found = False
    for s in song.sections:
        if s.id == section_id:
            updates = body.model_dump(exclude_unset=True)
            for k, v in updates.items():
                if hasattr(s, k):
                    setattr(s, k, v)
            found = True
            break
            
    if not found:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Section non trouvée")
        
    song.sections.sort(key=lambda s: s.start)
    await repo.update_sections(song_id, song.sections)
    return {"ok": True}


@router.delete("/songs/{song_id}/sections/{section_id}")
async def delete_section(
    song_id: str,
    section_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Supprime une section d'un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)
    
    song.sections = [s for s in song.sections if s.id != section_id]
    await repo.update_sections(song_id, song.sections)
    return {"ok": True}


@router.post("/songs/{song_id}/sections/redetect")
async def redetect_song_sections(
    song_id: str,
):
    """Relance la détection automatique des sections."""
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    from ..services.song_service import redetect_sections
    sections = await redetect_sections(song_id)
    return [s.model_dump() for s in sections]


# --- Band Cues ---------------------------------------------------------------

@router.post("/songs/{song_id}/cues")
async def add_cue(
    song_id: str,
    body: CueCreate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Ajoute un cue à un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)

    from ..models import _uuid
    cue = BandCue(
        id=_uuid(),
        timestamp=body.timestamp,
        type=body.type,
        message=body.message,
        countdown_seconds=body.countdown_seconds,
        visual_color=body.visual_color,
    )
    song.cues.append(cue)
    song.cues.sort(key=lambda c: c.timestamp)
    await repo.update_cues(song_id, song.cues)
    return cue.model_dump()


@router.put("/songs/{song_id}/cues")
async def update_cues_bulk(
    song_id: str,
    cues: list[BandCue],
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour tous les cues d'un chant."""
    repo = SongRepository(db)
    await repo.get_by_id(song_id)
    await repo.update_cues(song_id, cues)
    return {"ok": True}


@router.put("/songs/{song_id}/cues/{cue_id}")
async def update_cue(
    song_id: str,
    cue_id: str,
    body: CueUpdate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Met à jour un cue d'un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)

    found = False
    for c in song.cues:
        if c.id == cue_id:
            updates = body.model_dump(exclude_unset=True)
            for k, v in updates.items():
                if hasattr(c, k):
                    setattr(c, k, v)
            found = True
            break

    if not found:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Cue non trouvé")

    song.cues.sort(key=lambda c: c.timestamp)
    await repo.update_cues(song_id, song.cues)
    return {"ok": True}


@router.delete("/songs/{song_id}/cues/{cue_id}")
async def delete_cue(
    song_id: str,
    cue_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Supprime un cue d'un chant."""
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)
    song.cues = [c for c in song.cues if c.id != cue_id]
    await repo.update_cues(song_id, song.cues)
    return {"ok": True}


@router.delete("/songs/{song_id}")
async def remove_song(
    song_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Supprime un chant et ses stems."""
    repo = SongRepository(db)
    deleted = await repo.delete(song_id)
    if not deleted:
        from ..core.errors import SongNotFoundError
        raise SongNotFoundError(song_id)
    return {"deleted": True}
