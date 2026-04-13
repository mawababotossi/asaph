"""Repository pour la table pad_packs."""

from __future__ import annotations

import aiosqlite

from ..models import PadPack


class PadPackRepository:
    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    async def create(self, pack: PadPack) -> PadPack:
        await self._db.execute(
            "INSERT INTO pad_packs (id, name, created_at) VALUES (?, ?, ?)",
            (pack.id, pack.name, pack.created_at.isoformat()),
        )
        await self._db.commit()
        return pack

    async def list_all(self) -> list[PadPack]:
        cursor = await self._db.execute(
            "SELECT id, name, created_at FROM pad_packs ORDER BY created_at DESC"
        )
        rows = await cursor.fetchall()
        return [
            PadPack(id=r[0], name=r[1], created_at=r[2])
            for r in rows
        ]

    async def get_by_id(self, pack_id: str) -> PadPack | None:
        cursor = await self._db.execute(
            "SELECT id, name, created_at FROM pad_packs WHERE id = ?",
            (pack_id,),
        )
        row = await cursor.fetchone()
        if not row:
            return None
        return PadPack(id=row[0], name=row[1], created_at=row[2])

    async def delete(self, pack_id: str) -> bool:
        cursor = await self._db.execute(
            "DELETE FROM pad_packs WHERE id = ?", (pack_id,)
        )
        await self._db.commit()
        return cursor.rowcount > 0
