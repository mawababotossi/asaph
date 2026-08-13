"""Service de traitement des chants : séparation, analyse, preview.

Orchestre les opérations longues qui étaient auparavant
directement dans server.py comme tâches de fond.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from pathlib import Path

import anyio

from ..config import get_settings
from ..core.errors import SeparationCancelled, SeparationError
from ..db.connection import get_db
from ..models import BeatGrid, SongSection, SongStatus
from ..repositories.job_repo import JobRepository
from ..repositories.settings_repo import SettingsRepository
from ..repositories.song_repo import SongRepository
from .peaks import DEFAULT_PEAKS_SAMPLES, extract_peaks
from .transcode import (
    ORIGINAL_WAV,
    encode_stems,
    original_audio,
    purge_wavs,
    stem_source,
)
from .transcription_service import (
    transcrire_accords,
    transcrire_basse,
    transcrire_batterie,
)

log = logging.getLogger(__name__)

# `analyze`, `detect_sections` et `separate` ne sont pas importés ici : ils
# tirent `librosa` et `torch`, qui n'existent qu'avec l'extra
# `asaph[separation]`. Chaque fonction qui en a besoin les importe au moment
# de l'utiliser — c'est-à-dire uniquement lors d'un import de chant, jamais au
# démarrage du serveur ni pendant la lecture.


async def process_song(
    song_id: str,
    job_id: str,
    tmp_file: Path,
    model: str,
    *,
    should_stop: Callable[[], bool] | None = None,
) -> None:
    """Sépare et analyse un chant. Gère son propre cycle de vie DB.

    Depuis le Lot 6, cette fonction ne décide plus du sort du job : elle
    **lève** en cas d'échec et laisse l'ouvrier conclure. La raison est la
    reprise — c'est l'ouvrier qui sait s'il s'agit d'une première tentative ou
    de la troisième, et donc s'il faut remettre en file ou abandonner. Le
    chant, lui, reste marqué ici : c'est une donnée du domaine, pas de la file.

    `should_stop` permet d'interrompre une séparation en cours ; il n'a d'effet
    que sur le chemin délégué (sous-processus), le seul qu'on puisse arrêter.
    """
    settings = get_settings()
    try:
        # Import ici et pas au niveau du module : voir la note en tête de
        # fichier. Il est dans le `try` pour qu'un moteur absent marque le
        # chant en erreur au lieu de faire mourir la tâche de fond en silence.
        from ..audio_analyzer import analyze, detect_beatgrid, detect_sections
        from ..stem_separator import separate

        output_dir = settings.stems_dir / song_id

        async with get_db() as db:
            song_repo = SongRepository(db)

            # -- Séparation --
            # Le statut du job n'est plus écrit ici : l'ouvrier l'a déjà passé
            # en « processing » en le prenant, et deux écrivains pour un même
            # champ finissent toujours par se contredire. Seule la progression
            # reste de notre ressort — c'est le travail qui la produit.
            await song_repo.update_status(song_id, SongStatus.separating)

            loop = asyncio.get_event_loop()

            def _on_progress(p: float) -> None:
                asyncio.run_coroutine_threadsafe(
                    update_job_progress(job_id, p), loop
                )

            stems = await loop.run_in_executor(
                None,
                lambda: separate(
                    tmp_file,
                    output_dir,
                    model_name=model,
                    on_progress=_on_progress,
                    should_stop=should_stop,
                ),
            )
            _verifier_poursuite(should_stop)

            # -- Analyse --
            await song_repo.update_status(song_id, SongStatus.analyzing)
            original_wav = output_dir / ORIGINAL_WAV
            metadata = await loop.run_in_executor(None, lambda: analyze(original_wav))

            # -- Détection des sections --
            sections_raw = await loop.run_in_executor(
                None, lambda: detect_sections(original_wav)
            )
            sections = [SongSection(**s) for s in sections_raw]
            _verifier_poursuite(should_stop)

            # -- Grille rythmique --
            # Ici et pas plus tard : c'est la seule fenêtre où l'original est
            # encore sur le disque. Après, il faudrait le reconstruire par
            # somme des stems pour lire la même chose.
            grid_raw = await loop.run_in_executor(
                None, lambda: detect_beatgrid(original_wav)
            )
            beatgrid = BeatGrid(**grid_raw)

            # L'original a servi à l'analyse ; on ne le garde pas (~130 Mo par
            # chant). Il se reconstruit par somme des stems quand on en a besoin.
            original_wav.unlink(missing_ok=True)

            # -- Transcriptions --
            # Ici, et pas après : `compact_stems` purge les WAV, et l'encodage
            # avec perte déplace les transitoires de quelques millisecondes —
            # l'ordre de grandeur même qu'on cherche à mesurer. La grille qu'on
            # vient de détecter donne le score de confiance.
            #
            # N'interrompt jamais l'import : un chant sans transcription garde
            # ses stems audio, c'est-à-dire tout ce qu'il avait.
            await transcrire_batterie(song_id, output_dir, beatgrid.beats)
            _verifier_poursuite(should_stop)
            await transcrire_basse(
                song_id, output_dir, beatgrid.beats,
                downbeats=beatgrid.downbeats, duration=metadata["duration"],
            )
            _verifier_poursuite(should_stop)
            await transcrire_accords(song_id, output_dir, beatgrid.beats)
            _verifier_poursuite(should_stop)

            # -- Compression et allègement --
            keep_wav = await read_flag(db, "keep_source_wav", default=False)
            await loop.run_in_executor(
                None, lambda: compact_stems(output_dir, stems, keep_wav=keep_wav)
            )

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
            await song_repo.update_beatgrid(song_id, beatgrid)
            log.info("Chant %s prêt (%d stems)", song_id, len(stems))

    except SeparationCancelled:
        # Rien n'a échoué : quelqu'un a changé d'avis. Le chant reste en
        # « importing » et l'ouvrier décidera de son sort ; la remontée doit
        # être distincte d'une erreur, sans quoi la reprise s'en emparerait.
        log.info("Chant %s : séparation annulée", song_id)
        raise

    except Exception:
        log.exception("Erreur traitement chant %s", song_id)
        try:
            async with get_db() as db:
                await SongRepository(db).update_status(song_id, SongStatus.error)
        except Exception:
            log.exception(
                "Impossible de mettre à jour le statut d'erreur pour %s", song_id
            )
        # L'échec remonte : c'est l'ouvrier qui sait s'il faut réessayer.
        raise


def _verifier_poursuite(should_stop: Callable[[], bool] | None) -> None:
    """Interrompt entre deux étapes si l'annulation est arrivée entre-temps.

    La séparation occupe l'essentiel du temps, mais l'analyse et l'encodage
    pèsent encore une poignée de secondes chacun. Poser la question entre les
    étapes coûte trois lignes et évite de faire tourner un ffmpeg pour un chant
    dont personne ne veut plus.
    """
    if should_stop is not None and should_stop():
        raise SeparationCancelled()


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

        await loop.run_in_executor(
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
        async with await anyio.open_file(status_file, "w") as f:
            await f.write(json.dumps({"status": "error", "error": str(exc)}))
    finally:
        if tmp_file.exists():
            tmp_file.unlink()


async def read_flag(db, key: str, *, default: bool) -> bool:
    """Lit un réglage booléen. Le front les stocke en `"true"` / `"false"`."""
    raw = await SettingsRepository(db).get(key)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def compact_stems(song_dir: Path, stem_names: list[str], *, keep_wav: bool) -> None:
    """Encode les stems, calcule les formes d'onde, puis supprime les WAV.

    L'ordre est ce qui rend la purge sûre : tant que les peaks n'ont pas été
    calculés au moins une fois, la source lossless reste la seule à pouvoir les
    produire vite. On les grave donc pendant qu'elle est encore là.

    Le tout est synchrone et tourne dans un thread : ffmpeg est le goulot, et
    l'import n'a plus rien d'urgent à ce stade.
    """
    settings = get_settings()
    encode_stems(song_dir, stem_names, settings.stem_codec)

    for name in stem_names:
        peaks_file = song_dir / f"{name}_peaks_{DEFAULT_PEAKS_SAMPLES}.json"
        if peaks_file.exists():
            continue
        source = stem_source(song_dir, name)
        if source is None:
            continue
        try:
            with open(peaks_file, "w") as f:
                json.dump(extract_peaks(source, DEFAULT_PEAKS_SAMPLES), f)
        except Exception:
            peaks_file.unlink(missing_ok=True)
            log.exception("Peaks impossibles pour %s/%s", song_dir.name, name)

    if not keep_wav:
        purge_wavs(song_dir, stem_names)


async def update_job_progress(job_id: str, progress: float) -> None:
    """Helper pour mettre à jour la progression depuis un thread worker."""
    async with get_db() as db:
        job_repo = JobRepository(db)
        await job_repo.update_progress(job_id, progress)


async def redetect_sections(song_id: str) -> list[SongSection]:
    """Relance la détection automatique des sections.

    `original.wav` n'est plus conservé sur disque (~130 Mo par chant) : il est
    reconstruit par somme des stems le temps de l'analyse, puis supprimé.
    """
    from ..audio_analyzer import detect_sections

    sections_raw = await _reanalyser(song_id, detect_sections)
    sections = [SongSection(**s) for s in sections_raw]

    async with get_db() as db:
        await SongRepository(db).update_sections(song_id, sections)

    return sections


async def redetect_beatgrid(song_id: str) -> BeatGrid:
    """Relance la détection de la grille rythmique.

    Écrase une grille corrigée à la main : c'est le sens de la demande, et
    l'interface prévient avant d'appeler. Le repli explicite reste le mode
    « saut immédiat », qui n'a besoin d'aucune grille.
    """
    from ..audio_analyzer import detect_beatgrid

    beatgrid = BeatGrid(**await _reanalyser(song_id, detect_beatgrid))

    async with get_db() as db:
        await SongRepository(db).update_beatgrid(song_id, beatgrid)

    return beatgrid


async def _reanalyser(song_id: str, analyseur):
    """Rejoue une analyse sur l'original reconstruit à la volée.

    Les deux redétections partagent la même mécanique : retrouver le chant,
    vérifier que ses stems sont là, sommer, analyser dans un thread, jeter le
    fichier temporaire. Seule la fonction d'analyse change.
    """
    settings = get_settings()

    async with get_db() as db:
        song = await SongRepository(db).get_by_id(song_id)

    stem_dir = settings.stems_dir / song_id
    stems = song.stems or list(settings.stem_names)
    if not stem_dir.is_dir():
        raise SeparationError(f"Stems introuvables pour le chant {song_id}")

    loop = asyncio.get_event_loop()

    def _analyser():
        with original_audio(stem_dir, stems) as original:
            return analyseur(original)

    return await loop.run_in_executor(None, _analyser)
