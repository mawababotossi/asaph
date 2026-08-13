"""Repository pour les programmes de culte."""

from __future__ import annotations

import json

import aiosqlite

from ..models import Programme, ProgrammeStep

_COLONNES = "id, name, steps, is_active, created_at"


def _vers_programme(row: aiosqlite.Row) -> Programme:
    return Programme(
        id=row[0],
        name=row[1],
        steps=[ProgrammeStep(**e) for e in json.loads(row[2])],
        is_active=bool(row[3]),
        created_at=row[4],
    )


class ProgrammeRepository:
    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    async def list_all(self) -> list[Programme]:
        cursor = await self._db.execute(
            f"SELECT {_COLONNES} FROM programmes ORDER BY created_at DESC"
        )
        return [_vers_programme(row) for row in await cursor.fetchall()]

    async def get_by_id(self, programme_id: str) -> Programme | None:
        cursor = await self._db.execute(
            f"SELECT {_COLONNES} FROM programmes WHERE id = ?", (programme_id,)
        )
        row = await cursor.fetchone()
        return _vers_programme(row) if row else None

    async def get_active(self) -> Programme | None:
        """Le programme que l'écran de scène joue, s'il y en a un."""
        cursor = await self._db.execute(
            f"SELECT {_COLONNES} FROM programmes WHERE is_active = 1 LIMIT 1"
        )
        row = await cursor.fetchone()
        return _vers_programme(row) if row else None

    async def create(self, programme: Programme) -> Programme:
        if programme.is_active:
            await self._db.execute("UPDATE programmes SET is_active = 0")
        await self._db.execute(
            f"INSERT INTO programmes ({_COLONNES}) VALUES (?, ?, ?, ?, ?)",
            (
                programme.id,
                programme.name,
                json.dumps([e.model_dump() for e in programme.steps]),
                int(programme.is_active),
                programme.created_at.isoformat(),
            ),
        )
        await self._db.commit()
        return programme

    async def update(
        self,
        programme_id: str,
        *,
        name: str | None = None,
        steps: list[ProgrammeStep] | None = None,
    ) -> Programme | None:
        """Renomme et/ou réécrit la suite d'étapes. `None` = ne pas toucher.

        Les étapes s'écrivent toujours en entier : les réordonner est le geste
        d'édition le plus courant, et une mise à jour partielle de liste
        ordonnée n'aurait pas de sens plus simple que « voici la nouvelle ».
        """
        sets: list[str] = []
        valeurs: list[object] = []
        if name is not None:
            sets.append("name = ?")
            valeurs.append(name)
        if steps is not None:
            sets.append("steps = ?")
            valeurs.append(json.dumps([e.model_dump() for e in steps]))

        if sets:
            valeurs.append(programme_id)
            await self._db.execute(
                f"UPDATE programmes SET {', '.join(sets)} WHERE id = ?", valeurs
            )
            await self._db.commit()

        return await self.get_by_id(programme_id)

    async def activate(self, programme_id: str) -> Programme | None:
        """Rend ce programme actif, et lui seul.

        Les deux écritures tiennent dans une transaction : sans cela, un plantage
        entre les deux laisserait le culte sans programme actif, ou avec deux.
        """
        if await self.get_by_id(programme_id) is None:
            return None
        await self._db.execute("UPDATE programmes SET is_active = 0")
        await self._db.execute(
            "UPDATE programmes SET is_active = 1 WHERE id = ?", (programme_id,)
        )
        await self._db.commit()
        return await self.get_by_id(programme_id)

    async def deactivate_all(self) -> None:
        """Sort du mode programmé : la bibliothèque entière redevient jouable."""
        await self._db.execute("UPDATE programmes SET is_active = 0")
        await self._db.commit()

    async def delete(self, programme_id: str) -> bool:
        cursor = await self._db.execute(
            "DELETE FROM programmes WHERE id = ?", (programme_id,)
        )
        await self._db.commit()
        return cursor.rowcount > 0
