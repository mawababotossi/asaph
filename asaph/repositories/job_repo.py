"""Repository pour les jobs de séparation — CRUD SQLite async typé.

Depuis le Lot 6, ce dépôt n'est plus un simple CRUD : c'est **la file
d'attente**, partagée entre le serveur qui empile et l'ouvrier qui dépile, deux
processus distincts. D'où les trois opérations qui n'existaient pas — `claim`,
`heartbeat`, `recover_stale` — et le soin particulier apporté à `claim`, seul
endroit du code où deux processus peuvent se disputer la même ligne.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import aiosqlite

from ..core.errors import JobNotFoundError
from ..models import TERMINAL_JOB_STATUSES, JobKind, JobStatus, SeparationJob

log = logging.getLogger(__name__)

#: Au-delà, on considère que l'ouvrier qui tenait le job est mort.
#:
#: Soixante secondes pour un battement toutes les cinq : douze battements
#: manqués avant de conclure. Large, et c'est voulu — reprendre un job qu'un
#: ouvrier bien vivant est en train de traiter le ferait tourner deux fois,
#: ce qui est bien pire que d'attendre une minute.
STALE_AFTER_SECONDS = 60

#: Au-delà, un job qui échoue à chaque reprise est déclaré perdu.
#:
#: Sans ce plafond, un fichier qui fait tomber le moteur repartirait
#: indéfiniment : la reprise transformerait une panne en boucle.
MAX_ATTEMPTS = 3


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(moment: datetime | None) -> str | None:
    return moment.isoformat() if moment else None


def _parse(brut: str | None) -> datetime | None:
    if not brut:
        return None
    try:
        return datetime.fromisoformat(brut)
    except ValueError:
        return None


class JobRepository:
    """Accès aux données des jobs dans SQLite."""

    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    # --- Écriture -------------------------------------------------------------

    async def create(self, job: SeparationJob) -> SeparationJob:
        await self._db.execute(
            """INSERT INTO jobs
               (id, song_id, status, progress, kind, model, error,
                created_at, started_at, heartbeat_at, attempts, source_path)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                job.id, job.song_id, job.status.value, job.progress,
                job.kind.value, job.model,
                job.error, job.created_at.isoformat(), _iso(job.started_at),
                _iso(job.heartbeat_at), job.attempts, job.source_path,
            ),
        )
        await self._db.commit()
        return job

    async def update_status(
        self, job_id: str, status: JobStatus, progress: float | None = None
    ) -> None:
        if progress is not None:
            await self._db.execute(
                "UPDATE jobs SET status = ?, progress = ? WHERE id = ?",
                (status.value, progress, job_id),
            )
        else:
            await self._db.execute(
                "UPDATE jobs SET status = ? WHERE id = ?",
                (status.value, job_id),
            )
        await self._db.commit()

    async def update_progress(self, job_id: str, progress: float) -> None:
        await self._db.execute(
            "UPDATE jobs SET progress = ? WHERE id = ?",
            (progress, job_id),
        )
        await self._db.commit()

    # --- File d'attente -------------------------------------------------------

    async def claim_next(self) -> SeparationJob | None:
        """Prend le plus ancien job en attente, ou rend `None` s'il n'y en a pas.

        Le point délicat de tout le lot. Deux ouvriers — ou un ouvrier et un
        serveur relancé qui en démarre un second avant que le premier soit
        mort — peuvent lire la même ligne au même instant et la traiter deux
        fois. La séparation durant plusieurs minutes sur le GPU, la
        conséquence n'est pas théorique.

        `BEGIN IMMEDIATE` prend le verrou d'écriture **avant** la lecture :
        l'autre transaction attend son tour (d'où le `busy_timeout` posé à
        l'ouverture de la connexion) et ne voit la ligne qu'une fois passée en
        `processing`, donc ne la prend pas. Le `WHERE status = 'queued'` du
        `UPDATE` reste une seconde ceinture : si la ligne a changé entre-temps,
        `rowcount` vaut zéro et on rend `None` plutôt que de traiter un job
        qu'on ne détient pas.
        """
        await self._db.execute("BEGIN IMMEDIATE")
        try:
            cursor = await self._db.execute(
                """SELECT * FROM jobs WHERE status = ?
                   ORDER BY created_at, id LIMIT 1""",
                (JobStatus.queued.value,),
            )
            row = await cursor.fetchone()
            if row is None:
                await self._db.rollback()
                return None

            maintenant = _now()
            cursor = await self._db.execute(
                """UPDATE jobs
                   SET status = ?, started_at = ?, heartbeat_at = ?, attempts = attempts + 1
                   WHERE id = ? AND status = ?""",
                (
                    JobStatus.processing.value, maintenant.isoformat(),
                    maintenant.isoformat(), row["id"], JobStatus.queued.value,
                ),
            )
            if cursor.rowcount == 0:
                await self._db.rollback()
                return None
            await self._db.commit()
        except BaseException:
            await self._db.rollback()
            raise

        job = self._row_to_job(row)
        job.status = JobStatus.processing
        job.started_at = maintenant
        job.heartbeat_at = maintenant
        job.attempts += 1
        return job

    async def heartbeat(self, job_id: str) -> bool:
        """Dit que l'ouvrier est toujours là. Faux si le job ne lui appartient plus.

        Le retour n'est pas décoratif : c'est par lui que l'ouvrier apprend
        qu'on a annulé son job. Rien d'autre ne le lui dirait — il est dans un
        autre processus, occupé à faire tourner un modèle.
        """
        cursor = await self._db.execute(
            "UPDATE jobs SET heartbeat_at = ? WHERE id = ? AND status = ?",
            (_now().isoformat(), job_id, JobStatus.processing.value),
        )
        await self._db.commit()
        return cursor.rowcount > 0

    async def finish(
        self,
        job_id: str,
        status: JobStatus,
        *,
        progress: float | None = None,
        error: str | None = None,
    ) -> None:
        """Clôt un job et libère sa source. Le battement s'arrête là."""
        await self._db.execute(
            """UPDATE jobs
               SET status = ?, progress = COALESCE(?, progress), error = ?,
                   heartbeat_at = NULL, source_path = NULL
               WHERE id = ?""",
            (status.value, progress, error, job_id),
        )
        await self._db.commit()

    async def cancel(self, job_id: str) -> SeparationJob | None:
        """Annule un job. Rend le job tel qu'il était, ou `None` s'il était déjà fini.

        Un job en attente s'annule pour de bon ici même : personne ne le
        prendra jamais. Un job en cours est seulement **marqué** — c'est
        l'ouvrier qui, au battement suivant, verra qu'il ne le détient plus et
        arrêtera son sous-processus. Deux temps, parce que le serveur n'a
        aucune prise directe sur ce qui tourne dans l'autre processus.
        """
        job = await self.get_by_id_or_none(job_id)
        if job is None or job.status in TERMINAL_JOB_STATUSES:
            return None

        await self._db.execute(
            "UPDATE jobs SET status = ?, heartbeat_at = NULL WHERE id = ?",
            (JobStatus.cancelled.value, job_id),
        )
        await self._db.commit()
        return job

    async def recover_stale(
        self, *, stale_after: int = STALE_AFTER_SECONDS, max_attempts: int = MAX_ATTEMPTS
    ) -> tuple[list[str], list[str]]:
        """Remet en file les jobs dont l'ouvrier ne donne plus signe de vie.

        Appelée au démarrage du serveur, et par l'ouvrier à chaque tour à vide :
        un serveur qui ne redémarre jamais doit lui aussi finir par récupérer
        un job orphelin.

        Un job sans source sur disque n'est pas récupérable — il n'y a plus
        rien à séparer — et part directement en erreur.

        @returns (repris, abandonnés)
        """
        limite = (_now() - timedelta(seconds=stale_after)).isoformat()
        cursor = await self._db.execute(
            """SELECT * FROM jobs
               WHERE status = ? AND (heartbeat_at IS NULL OR heartbeat_at < ?)""",
            (JobStatus.processing.value, limite),
        )
        rows = await cursor.fetchall()

        repris: list[str] = []
        abandonnes: list[str] = []
        for row in rows:
            job = self._row_to_job(row)
            if job.attempts >= max_attempts:
                await self.finish(
                    job.id,
                    JobStatus.error,
                    error=f"Abandonné après {job.attempts} tentatives interrompues",
                )
                abandonnes.append(job.id)
            elif not job.source_path:
                await self.finish(
                    job.id,
                    JobStatus.error,
                    error="Fichier source introuvable : l'import ne peut pas être repris",
                )
                abandonnes.append(job.id)
            else:
                await self._db.execute(
                    "UPDATE jobs SET status = ?, heartbeat_at = NULL WHERE id = ?",
                    (JobStatus.queued.value, job.id),
                )
                await self._db.commit()
                repris.append(job.id)

        if repris or abandonnes:
            log.info(
                "Reprise de file : %d job(s) remis en attente, %d abandonné(s)",
                len(repris), len(abandonnes),
            )
        return repris, abandonnes

    # --- Lecture --------------------------------------------------------------

    async def get_by_id(self, job_id: str) -> SeparationJob:
        """Retourne un job ou lève JobNotFoundError."""
        job = await self.get_by_id_or_none(job_id)
        if job is None:
            raise JobNotFoundError(job_id)
        return job

    async def get_by_id_or_none(self, job_id: str) -> SeparationJob | None:
        cursor = await self._db.execute(
            "SELECT * FROM jobs WHERE id = ?", (job_id,)
        )
        row = await cursor.fetchone()
        return self._row_to_job(row) if row else None

    async def list_active(self) -> list[SeparationJob]:
        """Jobs en attente ou en cours, dans l'ordre de service."""
        cursor = await self._db.execute(
            """SELECT * FROM jobs WHERE status IN (?, ?)
               ORDER BY created_at, id""",
            (JobStatus.queued.value, JobStatus.processing.value),
        )
        return [self._row_to_job(row) for row in await cursor.fetchall()]

    # --- Helpers --------------------------------------------------------------

    @staticmethod
    def _row_to_job(row: aiosqlite.Row) -> SeparationJob:
        return SeparationJob(
            id=row["id"],
            song_id=row["song_id"],
            status=JobStatus(row["status"]),
            progress=row["progress"],
            kind=JobKind(row["kind"]),
            model=row["model"],
            error=row["error"],
            created_at=_parse(row["created_at"]) or _now(),
            started_at=_parse(row["started_at"]),
            heartbeat_at=_parse(row["heartbeat_at"]),
            attempts=row["attempts"],
            source_path=row["source_path"],
        )
