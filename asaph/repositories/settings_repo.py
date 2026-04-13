"""Repository pour la table settings (clé/valeur)."""

from __future__ import annotations

import aiosqlite


class SettingsRepository:
    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    async def get_all(self) -> dict[str, str]:
        cursor = await self._db.execute("SELECT key, value FROM settings")
        rows = await cursor.fetchall()
        return {row[0]: row[1] for row in rows}

    async def get(self, key: str) -> str | None:
        cursor = await self._db.execute(
            "SELECT value FROM settings WHERE key = ?", (key,)
        )
        row = await cursor.fetchone()
        return row[0] if row else None

    async def set(self, key: str, value: str) -> None:
        await self._db.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        await self._db.commit()

    async def set_many(self, pairs: dict[str, str]) -> None:
        for key, value in pairs.items():
            await self._db.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )
        await self._db.commit()

    async def delete(self, key: str) -> None:
        await self._db.execute("DELETE FROM settings WHERE key = ?", (key,))
        await self._db.commit()
