"""Service de traitement des chants : séparation, analyse, preview.

Orchestre les opérations longues qui étaient auparavant
directement dans server.py comme tâches de fond.
"""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import tempfile
from pathlib import Path

from ..config import get_settings
from ..core.errors import SeparationError
from ..db.connection import get_db
from ..models import JobStatus, SongSection, SongStatus
from ..repositories.job_repo import JobRepository
from ..repositories.song_repo import SongRepository
from .transcode import ORIGINAL_WAV, original_audio

log = logging.getLogger(__name__)

# `analyze`, `detect_sections` et `separate` ne sont pas importés ici : ils
# tirent `librosa` et `torch`, qui n'existent qu'avec l'extra
# `asaph[separation]`. Chaque fonction qui en a besoin les importe au moment
# de l'utiliser — c'est-à-dire uniquement lors d'un import de chant, jamais au
# démarrage du serveur ni pendant la lecture.


async def process_song(
    song_id: str, job_id: str, tmp_file: Path, model: str
) -> None:
    """Tâche de fond : séparation des stems + analyse audio.

    Gère son propre cycle de vie DB (ouvre/ferme la connexion).
    """
    settings = get_settings()
    try:
        # Import ici et pas au niveau du module : voir la note en tête de
        # fichier. Il est dans le `try` pour qu'un moteur absent marque le
        # chant en erreur au lieu de faire mourir la tâche de fond en silence.
        from ..audio_analyzer import analyze, detect_sections
        from ..stem_separator import separate

        output_dir = settings.stems_dir / song_id

        async with get_db() as db:
            song_repo = SongRepository(db)
            job_repo = JobRepository(db)

            # -- Séparation --
            await song_repo.update_status(song_id, SongStatus.separating)
            await job_repo.update_status(job_id, JobStatus.processing)

            loop = asyncio.get_event_loop()

            def _on_progress(p: float) -> None:
                asyncio.run_coroutine_threadsafe(
                    _update_job_progress(job_id, p), loop
                )

            stems = await loop.run_in_executor(
                None,
                lambda: separate(
                    tmp_file, output_dir, model_name=model, on_progress=_on_progress
                ),
            )

            # -- Analyse --
            await song_repo.update_status(song_id, SongStatus.analyzing)
            original_wav = output_dir / ORIGINAL_WAV
            metadata = await loop.run_in_executor(None, lambda: analyze(original_wav))

            # -- Détection des sections --
            sections_raw = await loop.run_in_executor(
                None, lambda: detect_sections(original_wav)
            )
            sections = [SongSection(**s) for s in sections_raw]

            # L'original a servi à l'analyse ; on ne le garde pas (~130 Mo par
            # chant). Il se reconstruit par somme des stems quand on en a besoin.
            original_wav.unlink(missing_ok=True)

            # -- Finalisation --
            await song_repo.update_status(song_id, SongStatus.ready)
            await song_repo.update_metadata(
                song_id,
                stems=stems,
                sections=sections,
                bpm=metadata["bpm"],
                key=metadata["key"],
                duration=metadata["duration"],
            )
            await job_repo.update_status(job_id, JobStatus.done, progress=1.0)
            log.info("Chant %s prêt (%d stems)", song_id, len(stems))

    except Exception as exc:
        log.exception("Erreur traitement chant %s", song_id)
        try:
            async with get_db() as db:
                song_repo = SongRepository(db)
                job_repo = JobRepository(db)
                await song_repo.update_status(song_id, SongStatus.error)
                await job_repo.update_status(
                    job_id, JobStatus.error, progress=0.0
                )
        except Exception:
            log.exception(
                "Impossible de mettre à jour le statut d'erreur pour %s", song_id
            )
        log.info("Chant %s marqué en erreur", song_id)

    finally:
        if tmp_file.exists():
            tmp_file.unlink()


async def process_preview(
    preview_id: str, tmp_file: Path, model: str, shifts: int, overlap: float
) -> None:
    """Tâche de fond : séparation d'un extrait de 30s pour pré-écoute."""
    settings = get_settings()
    output_dir = settings.previews_dir / preview_id
    status_file = output_dir / "status.json"

    try:
        from ..stem_separator import separate

        def _set_status(
            status: str, progress: float = 0.0, error: str | None = None
        ) -> None:
            with open(status_file, "w") as f:
                json.dump(
                    {"status": status, "progress": progress, "error": error}, f
                )

        _set_status("processing", 0.1)

        loop = asyncio.get_event_loop()

        def _on_progress(p: float) -> None:
            _set_status("processing", p)

        stems = await loop.run_in_executor(
            None,
            lambda: separate(
                tmp_file,
                output_dir,
                model_name=model,
                shifts=shifts,
                overlap=overlap,
                start_time=0.0,
                duration=30.0,
                on_progress=_on_progress,
            ),
        )

        _set_status("done", 1.0)
        log.info("Preview %s terminée", preview_id)

    except Exception as exc:
        log.exception("Erreur preview %s", preview_id)
        with open(status_file, "w") as f:
            json.dump({"status": "error", "error": str(exc)}, f)
    finally:
        if tmp_file.exists():
            tmp_file.unlink()


async def _update_job_progress(job_id: str, progress: float) -> None:
    """Helper pour mettre à jour la progression depuis un thread worker."""
    async with get_db() as db:
        job_repo = JobRepository(db)
        await job_repo.update_progress(job_id, progress)


async def redetect_sections(song_id: str) -> list[SongSection]:
    """Relance la détection automatique des sections.

    `original.wav` n'est plus conservé sur disque (~130 Mo par chant) : il est
    reconstruit par somme des stems le temps de l'analyse, puis supprimé.
    """
    settings = get_settings()

    async with get_db() as db:
        song = await SongRepository(db).get_by_id(song_id)

    stem_dir = settings.stems_dir / song_id
    stems = song.stems or list(settings.stem_names)
    if not stem_dir.is_dir():
        raise SeparationError(f"Stems introuvables pour le chant {song_id}")

    from ..audio_analyzer import detect_sections

    loop = asyncio.get_event_loop()

    def _detect() -> list[dict]:
        with original_audio(stem_dir, stems) as original:
            return detect_sections(original)

    sections_raw = await loop.run_in_executor(None, _detect)
    sections = [SongSection(**s) for s in sections_raw]

    async with get_db() as db:
        await SongRepository(db).update_sections(song_id, sections)

    return sections
