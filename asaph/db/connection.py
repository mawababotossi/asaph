"""Gestionnaire de connexion SQLite async.

Fournit un context manager et une dépendance FastAPI pour l'injection
de la connexion DB dans les routes et services.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import aiosqlite

from ..config import get_settings

log = logging.getLogger(__name__)

#: Attente maximale sur un verrou d'écriture, en millisecondes.
#:
#: Les transactions d'Asaph écrivent quelques lignes et se referment ; cinq
#: secondes sont un ordre de grandeur au-dessus du pire cas réaliste. C'est
#: assez pour absorber toute contention normale entre le serveur et l'ouvrier,
#: et assez court pour qu'un vrai blocage se voie au lieu de figer l'interface.
BUSY_TIMEOUT_MS = 5000


@asynccontextmanager
async def get_db() -> AsyncIterator[aiosqlite.Connection]:
    """Context manager pour une connexion SQLite.

    Usage::

        async with get_db() as db:
            await db.execute("SELECT ...")
    """
    settings = get_settings()
    db = await aiosqlite.connect(str(settings.db_path))
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA journal_mode=WAL")
    await db.execute("PRAGMA foreign_keys=ON")
    # Depuis le Lot 6, deux processus écrivent : le serveur empile les jobs,
    # l'ouvrier les dépile. Sans délai d'attente, la seconde écriture concurrente
    # échoue immédiatement sur « database is locked » au lieu de patienter le
    # temps — quelques millisecondes — que le verrou se libère.
    await db.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
    try:
        yield db
    finally:
        await db.close()


async def db_dependency() -> AsyncIterator[aiosqlite.Connection]:
    """Dépendance FastAPI pour injecter la connexion DB.

    Usage dans une route::

        @router.get("/songs")
        async def get_songs(db: aiosqlite.Connection = Depends(db_dependency)):
            ...
    """
    async with get_db() as db:
        yield db
