"""Moteur de migrations séquentiel pour SQLite.

Utilise une table `schema_version` pour suivre la version courante.
Les migrations sont des modules Python dans le package `migrations/`.
"""

from __future__ import annotations

import importlib
import logging

import aiosqlite

log = logging.getLogger(__name__)

# Liste ordonnée des modules de migration (ajoutez les nouvelles à la fin)
_MIGRATION_MODULES = [
    "asaph.db.migrations.v001_initial",
    "asaph.db.migrations.v002_settings_and_pad_files",
    "asaph.db.migrations.v003_pad_packs",
    "asaph.db.migrations.v004_band_cues",
    "asaph.db.migrations.v005_beatgrid",
    "asaph.db.migrations.v006_job_queue",
    "asaph.db.migrations.v007_job_kind",
    "asaph.db.migrations.v008_lyrics",
    "asaph.db.migrations.v009_transcriptions",
    "asaph.db.migrations.v010_programmes",
]


async def _get_current_version(db: aiosqlite.Connection) -> int:
    """Lit la version courante du schéma, ou 0 si la table n'existe pas."""
    await db.execute("""
        CREATE TABLE IF NOT EXISTS schema_version (
            version INTEGER NOT NULL
        )
    """)
    cursor = await db.execute("SELECT MAX(version) FROM schema_version")
    row = await cursor.fetchone()
    return row[0] if row and row[0] is not None else 0


async def run_migrations(db: aiosqlite.Connection) -> None:
    """Applique toutes les migrations manquantes dans l'ordre."""
    current = await _get_current_version(db)
    log.info("Version du schéma actuelle : %d", current)

    for module_path in _MIGRATION_MODULES:
        mod = importlib.import_module(module_path)
        version: int = mod.VERSION  # type: ignore[attr-defined]
        description: str = mod.DESCRIPTION  # type: ignore[attr-defined]

        if version <= current:
            continue

        log.info("Migration v%03d : %s ...", version, description)
        await mod.upgrade(db)  # type: ignore[attr-defined]
        await db.execute("INSERT INTO schema_version (version) VALUES (?)", (version,))
        await db.commit()
        log.info("Migration v%03d OK", version)

    final = await _get_current_version(db)
    log.info("Schéma à jour (version %d)", final)
