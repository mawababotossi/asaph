"""Routes pour les chants : CRUD, import, mixer, fade, sections."""

from __future__ import annotations

import hashlib
import zipfile
from pathlib import Path
from typing import Literal

import aiosqlite
import anyio
from fastapi import APIRouter, Depends, File, Form, Response, UploadFile
from pydantic import BaseModel, Field, field_validator

from ..config import get_settings
from ..core.capabilities import has_separation_engine
from ..core.errors import (
    SeparationEngineMissingError,
    TranscriptionNotFoundError,
    ValidationError,
)
from ..core.file_validator import (
    ALLOWED_AUDIO_EXTENSIONS,
    validate_media_file,
    validate_zip_file,
)
from ..db.connection import db_dependency
from ..models import (
    BandCue,
    BeatGrid,
    CueType,
    JobKind,
    JobStatus,
    LyricBlock,
    SeparationJob,
    Song,
    SongSection,
    Transcription,
    TranscriptionEdit,
    TranscriptionKind,
)
from ..repositories.job_repo import JobRepository
from ..repositories.song_repo import SongRepository
from ..repositories.transcription_repo import TranscriptionRepository

router = APIRouter(prefix="/api", tags=["songs"])

#: Horodatage figé des entrées d'une archive construite ici. Le ZIP stocke une
#: date par entrée ; la laisser courir rendrait l'archive — et donc son
#: empreinte — différente à chaque envoi des mêmes fichiers.
_EPOCH_ZIP = (1980, 1, 1, 0, 0, 0)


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

class BeatGridUpdate(BaseModel):
    """Grille rythmique posée par le client.

    Les bornes ne sont pas décoratives : une grille à 0 BPM ou à 1 000 temps
    par minute ne quantifie plus rien, elle bloque la lecture sur un saut qui
    n'arrive jamais. Le champ `source` n'est pas exposé — une grille qui passe
    par cette route vient forcément d'une correction manuelle.
    """

    bpm: float = Field(gt=20, lt=300)
    time_signature: int = Field(default=4, ge=2, le=12)
    beats: list[float] = Field(default_factory=list)
    downbeats: list[float] = Field(default_factory=list)
    source: Literal["manual"] = "manual"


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
    """Reçoit un fichier audio/vidéo et le met en file de séparation.

    Ne sépare plus rien elle-même : depuis le Lot 6 elle empile, un ouvrier
    dépile. La réponse revient donc en quelques dizaines de millisecondes,
    quelle que soit la longueur de la file — et l'import survit à un arrêt du
    serveur, ce qui n'était pas le cas d'une tâche de fond.

    Un fichier déjà importé n'est pas séparé une seconde fois : la réponse
    porte alors `duplicate: true` et l'identifiant du chant existant.
    """
    # Avant tout le reste : sans moteur, l'import ne peut aboutir. Le refuser
    # ici évite de créer un chant qui finirait en « erreur » quelques secondes
    # plus tard, et laisse l'interface proposer l'installation.
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    await validate_media_file(file)

    song_repo = SongRepository(db)
    job_repo = JobRepository(db)

    settings = get_settings()
    settings.incoming_dir.mkdir(parents=True, exist_ok=True)

    song = Song(title=title, artist=artist)
    suffix = Path(file.filename).suffix
    destination = settings.incoming_dir / f"{song.id}{suffix}"
    empreinte = await _recevoir(file, destination)

    # Après écriture, pas avant : l'empreinte se calcule sur le flux reçu, et
    # relire le fichier pour la calculer coûterait une seconde lecture complète.
    existant = await song_repo.find_by_source_hash(empreinte)
    if existant is not None:
        destination.unlink(missing_ok=True)
        return {
            "song_id": existant.id,
            "job_id": None,
            "duplicate": True,
            "title": existant.title,
        }

    if not title:
        title = Path(file.filename).stem.replace("_", " ").replace("-", " ").title()

    song.title = title
    song.source_hash = empreinte
    job = SeparationJob(song_id=song.id, model=model, source_path=str(destination))

    await song_repo.create(song)
    await job_repo.create(job)

    return {"song_id": song.id, "job_id": job.id, "duplicate": False}


@router.post("/songs/import-stems")
async def import_stems(
    files: list[UploadFile] = File(...),
    title: str = Form(""),
    artist: str = Form(""),
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Importe des stems déjà séparées, sans rien séparer.

    Accepte soit une archive ZIP (ce que distribuent les sites de multitracks),
    soit les pistes en vrac. Les pistes en vrac sont rassemblées ici en une
    archive : le job de la file porte **un** chemin de source, et c'est ce qui
    lui permet d'être repris après un arrêt du serveur.

    Contrairement à `/songs/import`, n'exige aucun moteur de séparation — c'est
    précisément la voie ouverte aux postes qui n'en ont pas. L'analyse (BPM,
    tonalité, sections) reste facultative et se fait au mieux côté ouvrier.
    """
    if not files:
        raise ValidationError("Aucun fichier fourni")

    settings = get_settings()
    settings.incoming_dir.mkdir(parents=True, exist_ok=True)

    song = Song(title=title, artist=artist)
    destination = settings.incoming_dir / f"{song.id}.zip"

    seul = files[0]
    archive_directe = len(files) == 1 and (seul.filename or "").lower().endswith(".zip")

    if archive_directe:
        await validate_zip_file(seul)
        empreinte = await _recevoir(seul, destination)
        defaut = Path(seul.filename).stem
    else:
        for piste in files:
            await validate_media_file(piste, allowed_extensions=ALLOWED_AUDIO_EXTENSIONS)
        empreinte = await _emballer(files, destination)
        defaut = "Pack de stems"

    existant = await SongRepository(db).find_by_source_hash(empreinte)
    if existant is not None:
        destination.unlink(missing_ok=True)
        return {
            "song_id": existant.id,
            "job_id": None,
            "duplicate": True,
            "title": existant.title,
        }

    song.title = title or defaut.replace("_", " ").replace("-", " ").strip().title()
    song.source_hash = empreinte
    job = SeparationJob(
        song_id=song.id,
        kind=JobKind.stem_import,
        source_path=str(destination),
    )

    await SongRepository(db).create(song)
    await JobRepository(db).create(job)

    return {"song_id": song.id, "job_id": job.id, "duplicate": False}


async def _emballer(files: list[UploadFile], destination: Path) -> str:
    """Rassemble des pistes en vrac dans une archive, et rend son empreinte.

    Les entrées sont triées et horodatées à une date fixe : sans cela, deux
    envois des mêmes fichiers produiraient deux archives différentes au bit
    près, et la déduplication par empreinte ne reconnaîtrait jamais un doublon.
    """
    ordonnes = sorted(files, key=lambda f: f.filename or "")
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_STORED) as zf:
        for piste in ordonnes:
            info = zipfile.ZipInfo(Path(piste.filename or "piste").name, _EPOCH_ZIP)
            await piste.seek(0)
            zf.writestr(info, await piste.read())

    return await anyio.to_thread.run_sync(_empreinte_du_fichier, destination)


def _empreinte_du_fichier(chemin: Path) -> str:
    """SHA-256 par morceaux d'un fichier déjà sur disque. Fonction bloquante."""
    empreinte = hashlib.sha256()
    with open(chemin, "rb") as fichier:
        while morceau := fichier.read(1024 * 1024):
            empreinte.update(morceau)
    return empreinte.hexdigest()


async def _recevoir(file: UploadFile, destination: Path) -> str:
    """Écrit le fichier reçu sur disque et rend son empreinte SHA-256.

    Par morceaux, et non d'un `await file.read()` : un culte se prépare avec
    des fichiers de plusieurs dizaines de mégaoctets, parfois des vidéos, et
    charger l'ensemble en mémoire pour le réécrire aussitôt n'a jamais eu de
    justification. L'empreinte se calcule au passage, sans seconde lecture.
    """
    empreinte = hashlib.sha256()
    await file.seek(0)
    async with await anyio.open_file(destination, "wb") as sortie:
        while morceau := await file.read(1024 * 1024):
            empreinte.update(morceau)
            await sortie.write(morceau)
    return empreinte.hexdigest()


@router.get("/jobs")
async def list_jobs(db: aiosqlite.Connection = Depends(db_dependency)):
    """La file d'attente : imports en attente et en cours, dans l'ordre de service.

    Sert au premier affichage et de repli quand le flux d'évènements ne passe
    pas. Le parcours nominal, lui, n'appelle rien de tout cela.
    """
    return [job.model_dump(mode="json") for job in await JobRepository(db).list_active()]


@router.get("/jobs/{job_id}")
async def get_job_status(
    job_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Statut de la séparation."""
    repo = JobRepository(db)
    job = await repo.get_by_id(job_id)  # lève JobNotFoundError
    return job.model_dump(mode="json")


@router.delete("/jobs/{job_id}")
async def cancel_job(
    job_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Annule un import, en attente comme en cours.

    Deux cas, deux conclusions. Un job **en attente** n'appartient à personne :
    le nettoyage se fait ici, tout de suite, et le chant à moitié créé
    disparaît. Un job **en cours** est tenu par l'ouvrier, dans un autre
    processus : le marquer suffit, il le verra à son prochain battement — au
    plus cinq secondes — arrêtera sa séparation et fera le ménage lui-même.

    Annuler un job déjà terminé n'est pas une erreur : c'est une course perdue
    de peu, et le résultat souhaité est déjà là.
    """
    repo = JobRepository(db)
    await repo.get_by_id(job_id)  # 404 si inconnu

    avant = await repo.cancel(job_id)
    if avant is None:
        return {"cancelled": False, "reason": "Le traitement était déjà terminé"}

    if avant.status is JobStatus.queued:
        if avant.source_path:
            Path(avant.source_path).unlink(missing_ok=True)
        await SongRepository(db).delete(avant.song_id)

    return {"cancelled": True, "was": avant.status.value}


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


# --- Grille rythmique --------------------------------------------------------

@router.put("/songs/{song_id}/beatgrid")
async def update_beatgrid(
    song_id: str,
    beatgrid: BeatGridUpdate,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Remplace la grille rythmique, typiquement après correction manuelle."""
    repo = SongRepository(db)
    await repo.get_by_id(song_id)  # 404 si le chant n'existe pas
    grille = BeatGrid(**beatgrid.model_dump())
    await repo.update_beatgrid(song_id, grille)
    return grille.model_dump()


@router.post("/songs/{song_id}/beatgrid/redetect")
async def redetect_song_beatgrid(song_id: str):
    """Relance la détection automatique de la grille rythmique."""
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    from ..services.song_service import redetect_beatgrid
    grille = await redetect_beatgrid(song_id)
    return grille.model_dump()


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


# --- Transcriptions -----------------------------------------------------------
#
# Pas de cache long ici, contrairement aux stems. Un stem est immuable une fois
# écrit ; une transcription se redétecte et se corrige, et une correction qu'un
# navigateur continue d'ignorer pendant un an serait pire que pas de correction
# du tout.

_TRANSCRIPTION_CACHE = {"Cache-Control": "no-cache"}


@router.get("/songs/{song_id}/transcriptions")
async def list_transcriptions(
    song_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Natures de transcription disponibles pour ce chant, sans les données.

    C'est ce que l'interface consulte pour savoir s'il faut proposer la bascule
    sur une tranche de mixage, et à quel point s'y fier. Charger les frappes
    pour répondre à cette question-là annulerait tout l'intérêt d'une table à
    part — d'où la confiance ici, et les données nulle part.
    """
    resumes = await TranscriptionRepository(db).summaries_for(song_id)
    return [resume.model_dump(mode="json") for resume in resumes]


@router.get("/songs/{song_id}/transcriptions/{kind}")
async def get_transcription(
    song_id: str,
    kind: TranscriptionKind,
    response: Response,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Retourne une transcription. 404 si elle n'existe pas.

    Le 404 n'est pas une erreur à afficher : c'est la réponse normale pour un
    chant importé avant la transcription, ou dont l'analyse n'a rien donné. Le
    client y répond en jouant le stem audio.
    """
    transcription = await TranscriptionRepository(db).get(song_id, kind)
    if transcription is None:
        raise TranscriptionNotFoundError(song_id, kind.value)
    response.headers.update(_TRANSCRIPTION_CACHE)
    return transcription.model_dump(mode="json")


@router.post("/songs/{song_id}/transcriptions/{kind}/redetect")
async def redetect_transcription(song_id: str, kind: TranscriptionKind):
    """Relance la transcription, correction manuelle comprise.

    Écrase ce qui a pu être corrigé à la main : c'est le sens de la demande, et
    l'interface prévient avant d'appeler — même contrat que la grille rythmique.
    """
    if kind not in (
        TranscriptionKind.drums,
        TranscriptionKind.bass,
        TranscriptionKind.chords,
    ):
        raise ValidationError(
            f"La transcription « {kind.value} » n'est pas encore disponible. "
            "Seules la batterie, la basse et les accords le sont pour l'instant."
        )
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    from ..services.transcription_service import redetect
    transcription = await redetect(song_id, kind)
    if transcription is None:
        raise TranscriptionNotFoundError(song_id, kind.value)
    return transcription.model_dump(mode="json")


@router.post("/songs/{song_id}/transcriptions/bass/force-chords")
async def force_bass_chord_fallback(song_id: str):
    """Force le filet d'accords (Lot D) sur la basse, jugement humain requis.

    Distinct de `.../bass/redetect` : celui-ci ne relance pas `pyin` ni
    `crepe_notes`, il remplace directement ce qu'il y a par la fondamentale de
    chaque accord détecté. Voir `transcription_service.forcer_filet_accords`
    pour pourquoi ce choix ne peut pas encore se prendre tout seul.
    """
    from ..services.transcription_service import forcer_filet_accords
    transcription = await forcer_filet_accords(song_id)
    if transcription is None:
        raise TranscriptionNotFoundError(song_id, "bass")
    return transcription.model_dump(mode="json")


def _valider_donnees_editees(kind: TranscriptionKind, data: dict) -> None:
    """Rejette poliment une forme de `data` incohérente avec `kind`.

    Moins tolérant que `Transcription.fromDrums`/`BassLine.from` côté client, qui
    écartent les événements malformés un par un : ici la source est notre propre
    éditeur et non un import externe, donc une forme incohérente signale un bug
    côté client plutôt qu'un enregistrement à sauver coûte que coûte.
    """
    if kind == TranscriptionKind.drums:
        pieces = data.get("pieces")
        if not isinstance(pieces, list) or not pieces or not all(
            isinstance(p, str) for p in pieces
        ):
            raise ValidationError("« pieces » doit être une liste de noms non vide.")
        hits = data.get("hits")
        if not isinstance(hits, list):
            raise ValidationError("« hits » doit être une liste.")
        for hit in hits:
            valide = (
                isinstance(hit, list)
                and len(hit) >= 3
                and isinstance(hit[0], (int, float))
                and isinstance(hit[1], int)
                and 0 <= hit[1] < len(pieces)
                and isinstance(hit[2], (int, float))
            )
            if not valide:
                raise ValidationError(f"Frappe invalide : {hit!r}")
    else:  # bass
        notes = data.get("notes")
        if not isinstance(notes, list):
            raise ValidationError("« notes » doit être une liste.")
        for note in notes:
            valide = (
                isinstance(note, list)
                and len(note) >= 4
                and all(isinstance(v, (int, float)) for v in note[:4])
            )
            if not valide:
                raise ValidationError(f"Note invalide : {note!r}")


@router.put("/songs/{song_id}/transcriptions/{kind}")
async def save_transcription(
    song_id: str,
    kind: TranscriptionKind,
    body: TranscriptionEdit,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Enregistre une correction manuelle. Toujours rangée `source: manual`.

    C'est le sens même d'un PUT sur cette route : l'utilisateur vient de
    trancher à la main, et cette correction ne sera plus jamais écrasée par une
    détection automatique lancée en arrière-plan — seule une redétection
    demandée explicitement (`/redetect`) y passera outre.

    `confidence` n'est pas recalculée ici : elle mesure la fidélité d'une
    *détection* à la grille rythmique, et une correction manuelle ne la rend ni
    meilleure ni pire. Le client renvoie la valeur qu'il avait chargée.
    """
    if kind not in (TranscriptionKind.drums, TranscriptionKind.bass):
        raise ValidationError(
            f"La transcription « {kind.value} » ne s'édite pas. "
            "Seules la batterie et la basse le peuvent."
        )
    _valider_donnees_editees(kind, body.data)

    transcription = Transcription(
        song_id=song_id,
        kind=kind,
        data=body.data,
        confidence=body.confidence,
        source="manual",
    )
    enregistree = await TranscriptionRepository(db).upsert(transcription)
    return enregistree.model_dump(mode="json")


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


# --- Paroles -----------------------------------------------------------------

@router.put("/songs/{song_id}/lyrics")
async def update_lyrics(
    song_id: str,
    lyrics: list[LyricBlock],
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Remplace toutes les paroles d'un chant.

    L'éditeur envoie l'état complet plutôt que des modifications : les blocs
    sont peu nombreux, ils se réordonnent et se fusionnent en cours d'édition,
    et un protocole incrémental n'aurait ici que des inconvénients.
    """
    repo = SongRepository(db)
    await repo.get_by_id(song_id)
    await repo.update_lyrics(song_id, lyrics)
    return {"ok": True}


@router.post("/songs/{song_id}/lyrics/import")
async def import_lyrics(
    song_id: str,
    file: UploadFile = File(...),
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Convertit un fichier de paroles en blocs — **sans rien enregistrer**.

    L'analyse d'un texte libre se trompe forcément quelque part : découpage,
    étiquettes, rattachement. Le résultat est donc une proposition, que
    l'éditeur affiche et que l'utilisateur corrige avant de la valider par un
    `PUT`. Écrire ici écraserait un texte déjà saisi sur un pari.
    """
    from ..services import lyrics_import

    nom = file.filename or ""
    extension = "." + nom.rsplit(".", 1)[1].lower() if "." in nom else ""
    if extension and extension not in lyrics_import.EXTENSIONS_ACCEPTEES:
        raise ValidationError(
            f"Format de paroles non reconnu : {extension}. "
            f"Formats acceptés : {', '.join(sorted(lyrics_import.EXTENSIONS_ACCEPTEES))}."
        )

    octets = await file.read()
    if len(octets) > lyrics_import.MAX_TAILLE_OCTETS:
        raise ValidationError(
            f"Fichier de paroles trop volumineux "
            f"({len(octets) // 1024} ko, maximum {lyrics_import.MAX_TAILLE_OCTETS // 1024} ko)."
        )

    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)

    blocs = lyrics_import.analyser(lyrics_import.decoder(octets), nom)
    lyrics_import.rattacher(blocs, song.sections)
    return [bloc.model_dump() for bloc in blocs]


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
