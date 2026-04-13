"""Système de migrations séquentiel pour SQLite.

Chaque migration est un module Python dans ce package avec :
- VERSION : int
- DESCRIPTION : str
- async def upgrade(db: aiosqlite.Connection) -> None
"""
