"""Routes pour l'export/import de la bibliothèque."""

from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import StreamingResponse

from ..core.capabilities import has_separation_engine
from ..core.errors import InvalidFileError, SeparationEngineMissingError
from ..core.file_validator import validate_zip_file
from ..core.reconcile import find_orphans, recover_orphan
from ..db.connection import db_dependency
from ..services.export_service import export_library_zip, export_song_zip, import_library_zip

router = APIRouter(prefix="/api", tags=["library"])


@router.get("/songs/{song_id}/export")
async def export_song(
    song_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Exporte un chant (metadata + stems) dans un ZIP."""
    buf, filename = await export_song_zip(song_id, db)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/library/export")
async def export_library(db: aiosqlite.Connection = Depends(db_dependency)):
    """Exporte toute la bibliothèque dans un ZIP."""
    buf = await export_library_zip(db)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="asaph-library.asaph.zip"'},
    )


@router.post("/library/import")
async def import_library(
    file: UploadFile = File(...),
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Importe un .asaph.zip (individuel ou bibliothèque complète)."""
    # Valider le fichier ZIP
    await validate_zip_file(file)

    content = await file.read()
    imported = await import_library_zip(content, db)
    return {"imported": len(imported), "songs": imported}


@router.get("/library/orphans")
async def list_orphans(db: aiosqlite.Connection = Depends(db_dependency)):
    """Liste les dossiers de stems présents sur disque mais absents de la base."""
    orphans = await find_orphans(db)
    return {"count": len(orphans), "orphans": orphans}


@router.post("/library/orphans/{song_id}/recover")
async def recover_orphan_song(
    song_id: str,
    db: aiosqlite.Connection = Depends(db_dependency),
):
    """Réintègre un dossier de stems orphelin (analyse audio incluse, lent)."""
    # La récupération relance l'analyse (BPM, tonalité, sections) : elle a donc
    # besoin du moteur, alors que la simple détection d'orphelins, non.
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    song = await recover_orphan(song_id, db)
    return song
