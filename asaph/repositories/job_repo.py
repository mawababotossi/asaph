"""Repository pour les jobs de séparation — CRUD SQLite async typé."""

from __future__ import annotations

import logging

import aiosqlite

from ..core.errors import JobNotFoundError
from ..models import JobStatus, SeparationJob

log = logging.getLogger(__name__)


class JobRepository:
    """Accès aux données des jobs dans SQLite."""

    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    async def create(self, job: SeparationJob) -> SeparationJob:
        await self._db.execute(
            """INSERT INTO jobs (id, song_id, status, progress, model, error)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (job.id, job.song_id, job.status.value, job.progress, job.model, job.error),
        )
        await self._db.commit()
        return job

    async def get_by_id(self, job_id: str) -> SeparationJob:
        """Retourne un job ou lève JobNotFoundError."""
        cursor = await self._db.execute(
            "SELECT * FROM jobs WHERE id = ?", (job_id,)
        )
        row = await cursor.fetchone()
        if not row:
            raise JobNotFoundError(job_id)
        return self._row_to_job(row)

    async def get_by_id_or_none(self, job_id: str) -> SeparationJob | None:
        cursor = await self._db.execute(
            "SELECT * FROM jobs WHERE id = ?", (job_id,)
        )
        row = await cursor.fetchone()
        return self._row_to_job(row) if row else None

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

    @staticmethod
    def _row_to_job(row: aiosqlite.Row) -> SeparationJob:
        return SeparationJob(
            id=row["id"],
            song_id=row["song_id"],
            status=JobStatus(row["status"]),
            progress=row["progress"],
            model=row["model"],
            error=row["error"],
        )
