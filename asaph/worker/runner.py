"""La boucle de l'ouvrier : prendre un job, le tenir, le finir.

Trois responsabilités, et rien d'autre. Le travail lui-même reste dans
`services/song_service.py` — l'ouvrier ne sait pas ce qu'est un stem, il sait
qu'un job se prend, se tient vivant, et se conclut.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from ..core.errors import SeparationCancelled
from ..db.connection import get_db
from ..models import JobKind, JobStatus, SeparationJob, SongStatus
from ..repositories.job_repo import MAX_ATTEMPTS, JobRepository
from ..repositories.song_repo import SongRepository
from ..services.song_service import process_song
from ..services.stem_import import process_stem_import

log = logging.getLogger(__name__)

#: Intervalle entre deux battements de cœur, en secondes.
#:
#: Douze fois plus court que le délai au bout duquel un job est déclaré
#: orphelin (`STALE_AFTER_SECONDS`). La marge absorbe une machine chargée par
#: une séparation sur GPU sans jamais faire reprendre un job bien vivant.
HEARTBEAT_SECONDS = 5

#: Attente entre deux tours quand la file est vide, en secondes.
#:
#: L'import est un geste rare et jamais urgent à la seconde près : une seconde
#: de latence ne se remarque pas, et un réveil par seconde sur une base SQLite
#: locale ne se mesure pas non plus.
IDLE_POLL_SECONDS = 1.0


async def run(*, max_jobs: int | None = None, idle_poll: float = IDLE_POLL_SECONDS) -> int:
    """Boucle principale. Rend le nombre de jobs traités.

    `max_jobs` borne la boucle — un pour les tests, `None` en production, où
    l'ouvrier tourne jusqu'à ce qu'on l'arrête.

    La boucle ne meurt jamais d'un job raté : `run_once` avale ce qu'il faut
    pour que l'échec d'un import ne prive pas les suivants d'un ouvrier.
    """
    traites = 0
    log.info("Ouvrier de séparation démarré")
    try:
        while max_jobs is None or traites < max_jobs:
            fait = await run_once()
            if fait:
                traites += 1
            else:
                await asyncio.sleep(idle_poll)
    except asyncio.CancelledError:
        log.info("Ouvrier de séparation arrêté (%d job(s) traité(s))", traites)
        raise
    return traites


async def run_once() -> bool:
    """Prend et traite un job. Rend faux si la file était vide.

    Un tour à vide sert aussi de ronde : c'est là qu'on récupère les jobs dont
    l'ouvrier précédent est mort. Le faire ici plutôt qu'au seul démarrage du
    serveur couvre le cas d'un serveur qui tourne des semaines sans redémarrer.
    """
    async with get_db() as db:
        job = await JobRepository(db).claim_next()

    if job is None:
        # Une reprise n'est pas un job traité : le job récupéré retourne dans
        # la file et sera pris au tour suivant, par le chemin normal.
        async with get_db() as db:
            await JobRepository(db).recover_stale()
        return False

    await _traiter(job)
    return True


async def _traiter(job: SeparationJob) -> None:
    """Traite un job déjà pris, en le tenant vivant du début à la fin."""
    log.info(
        "Job %s : %s de %s (tentative %d/%d)",
        job.id, job.kind.value, job.song_id, job.attempts, MAX_ATTEMPTS,
    )

    annule = asyncio.Event()
    battement = asyncio.create_task(_battre(job.id, annule))
    source = Path(job.source_path) if job.source_path else None

    try:
        if source is None or not source.exists():
            raise FileNotFoundError(
                "Le fichier importé n'est plus sur le disque : rien à traiter"
            )

        # Deux métiers, une file. L'aiguillage tient en un `if` parce que c'est
        # tout ce qui les distingue : l'ordre de service, le battement de cœur,
        # la reprise et l'annulation leur sont communs.
        if job.kind is JobKind.stem_import:
            await process_stem_import(
                job.song_id, job.id, source, should_stop=annule.is_set
            )
        else:
            await process_song(
                job.song_id, job.id, source, job.model, should_stop=annule.is_set
            )
        await _conclure(job, JobStatus.done, progress=1.0)

    except SeparationCancelled:
        await _conclure(job, JobStatus.cancelled)

    except Exception as exc:
        # Une tentative qui reste sous le plafond retourne dans la file : la
        # panne est peut-être passagère (disque plein, GPU occupé, moteur qui
        # démarre mal). Au-delà, s'obstiner ne ferait que rejouer l'échec.
        if job.attempts < MAX_ATTEMPTS:
            log.warning(
                "Job %s en échec, remis en file : %s", job.id, exc, exc_info=True
            )
            await _remettre_en_file(job)
        else:
            log.error("Job %s abandonné après %d tentatives : %s", job.id, job.attempts, exc)
            await _conclure(job, JobStatus.error, error=str(exc)[:500])

    finally:
        battement.cancel()
        await asyncio.gather(battement, return_exceptions=True)


async def _battre(job_id: str, annule: asyncio.Event) -> None:
    """Signale que l'ouvrier est vivant, et écoute la réponse.

    Le battement va dans les deux sens : il dit « je tiens ce job », et
    apprend en retour qu'on le lui a repris — c'est-à-dire qu'il a été annulé.
    Le seul canal disponible, l'ouvrier étant dans un autre processus.
    """
    while True:
        await asyncio.sleep(HEARTBEAT_SECONDS)
        try:
            async with get_db() as db:
                tenu = await JobRepository(db).heartbeat(job_id)
        except Exception:
            # Une base momentanément verrouillée ne doit pas passer pour une
            # annulation : on retentera au battement suivant.
            log.warning("Battement impossible pour le job %s", job_id, exc_info=True)
            continue

        if not tenu:
            log.info("Job %s : annulation demandée, arrêt en cours", job_id)
            annule.set()
            return


async def _conclure(
    job: SeparationJob,
    status: JobStatus,
    *,
    progress: float | None = None,
    error: str | None = None,
) -> None:
    """Clôt le job, aligne le chant, et efface le fichier reçu."""
    async with get_db() as db:
        await JobRepository(db).finish(job.id, status, progress=progress, error=error)
        if status is JobStatus.error:
            await SongRepository(db).update_status(job.song_id, SongStatus.error, error)
        elif status is JobStatus.cancelled:
            # Un import annulé ne laisse pas de chant à moitié séparé dans la
            # bibliothèque : il n'a jamais rien eu à y faire.
            await SongRepository(db).delete(job.song_id)

    _effacer_source(job)


async def _remettre_en_file(job: SeparationJob) -> None:
    """Rend le job à la file, sans toucher au fichier reçu — il resservira."""
    async with get_db() as db:
        await JobRepository(db).update_status(job.id, JobStatus.queued, progress=0.0)
        await SongRepository(db).update_status(job.song_id, SongStatus.importing)


def _effacer_source(job: SeparationJob) -> None:
    """Le fichier reçu ne survit pas à son job. Ne lève jamais."""
    if not job.source_path:
        return
    try:
        Path(job.source_path).unlink(missing_ok=True)
    except OSError:
        log.warning("Fichier reçu non effacé : %s", job.source_path, exc_info=True)
