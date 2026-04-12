"""Routes pour l'export/import de la bibliothèque."""

from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import StreamingResponse

from ..core.errors import InvalidFileError
from ..core.file_validator import validate_zip_file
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
