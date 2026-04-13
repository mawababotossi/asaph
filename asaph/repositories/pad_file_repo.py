"""Repository pour la table pad_files."""

from __future__ import annotations

import aiosqlite

from ..models import PadFile


class PadFileRepository:
    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    def _row_to_model(self, r: tuple) -> PadFile:
        return PadFile(
            id=r[0], filename=r[1], filepath=r[2],
            pack_id=r[3], note=r[4], created_at=r[5],
        )

    _COLS = "id, filename, filepath, pack_id, note, created_at"

    async def create(self, pad_file: PadFile) -> PadFile:
        await self._db.execute(
            "INSERT INTO pad_files (id, filename, filepath, pack_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (pad_file.id, pad_file.filename, pad_file.filepath, pad_file.pack_id, pad_file.note, pad_file.created_at.isoformat()),
        )
        await self._db.commit()
        return pad_file

    async def list_all(self) -> list[PadFile]:
        cursor = await self._db.execute(
            f"SELECT {self._COLS} FROM pad_files ORDER BY created_at DESC"
        )
        rows = await cursor.fetchall()
        return [self._row_to_model(r) for r in rows]

    async def get_by_id(self, file_id: str) -> PadFile | None:
        cursor = await self._db.execute(
            f"SELECT {self._COLS} FROM pad_files WHERE id = ?",
            (file_id,),
        )
        row = await cursor.fetchone()
        if not row:
            return None
        return self._row_to_model(row)

    async def list_by_pack(self, pack_id: str) -> list[PadFile]:
        cursor = await self._db.execute(
            f"SELECT {self._COLS} FROM pad_files WHERE pack_id = ? ORDER BY created_at DESC",
            (pack_id,),
        )
        rows = await cursor.fetchall()
        return [self._row_to_model(r) for r in rows]

    async def update(self, file_id: str, updates: dict) -> bool:
        allowed = {"note", "pack_id"}
        filtered = {k: v for k, v in updates.items() if k in allowed}
        if not filtered:
            return False
        set_clause = ", ".join(f"{k} = ?" for k in filtered)
        values = list(filtered.values()) + [file_id]
        cursor = await self._db.execute(
            f"UPDATE pad_files SET {set_clause} WHERE id = ?", values,
        )
        await self._db.commit()
        return cursor.rowcount > 0

    async def delete(self, file_id: str) -> bool:
        cursor = await self._db.execute(
            "DELETE FROM pad_files WHERE id = ?", (file_id,)
        )
        await self._db.commit()
        return cursor.rowcount > 0

    async def delete_by_pack(self, pack_id: str) -> list[PadFile]:
        """Delete all files in a pack, returning them (for physical cleanup)."""
        files = await self.list_by_pack(pack_id)
        if files:
            await self._db.execute(
                "DELETE FROM pad_files WHERE pack_id = ?", (pack_id,)
            )
            await self._db.commit()
        return files
