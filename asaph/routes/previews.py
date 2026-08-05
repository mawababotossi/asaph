"""Routes pour les pré-écoutes (previews)."""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import tempfile
import uuid
from pathlib import Path

import anyio
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import FileResponse

from ..config import get_settings
from ..core.background_tasks import create_safe_task
from ..core.capabilities import has_separation_engine
from ..core.errors import (
    PreviewNotFoundError,
    SeparationEngineMissingError,
    StemNotFoundError,
)
from ..core.file_validator import validate_media_file
from ..services.song_service import process_preview
from ..services.transcode import ensure_ogg

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/previews", tags=["previews"])

_STEM_CACHE_HEADERS = {
    "Cache-Control": "public, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
}


@router.post("", include_in_schema=False)
@router.post("/")
async def create_preview(
    file: UploadFile = File(...),
    model: str = Form("bs_roformer"),
    shifts: int = Form(0),
    overlap: float = Form(0.25),
):
    """Crée une pré-écoute de 30s avec les paramètres spécifiés."""
    # Une pré-écoute est une séparation sur 30 s : même prérequis que l'import.
    if not has_separation_engine():
        raise SeparationEngineMissingError()

    # Valider le fichier
    await validate_media_file(file)

    settings = get_settings()
    preview_id = uuid.uuid4().hex[:12]
    preview_dir = settings.previews_dir / preview_id
    preview_dir.mkdir(parents=True, exist_ok=True)

    tmp_file = Path(tempfile.gettempdir()) / f"preview_source_{preview_id}.tmp"

    def _deposer_la_source() -> None:
        """Copie l'envoi sur disque. Bloquant, donc hors de la boucle."""
        with open(tmp_file, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

    await anyio.to_thread.run_sync(_deposer_la_source)

    async with await anyio.open_file(preview_dir / "status.json", "w") as f:
        await f.write(json.dumps({"status": "queued", "progress": 0.0}))

    create_safe_task(
        process_preview(preview_id, tmp_file, model, shifts, overlap),
        name=f"process_preview_{preview_id}"
    )

    return {"preview_id": preview_id}


@router.get("/{preview_id}/status")
async def get_preview_status(preview_id: str):
    """Retourne l'état d'avancement de la pré-écoute."""
    settings = get_settings()
    status_file = settings.previews_dir / preview_id / "status.json"
    if not status_file.exists():
        raise PreviewNotFoundError(preview_id)
    async with await anyio.open_file(status_file) as f:
        return json.loads(await f.read())


@router.get("/{preview_id}/stems/{stem_name}.ogg")
async def get_preview_stem_ogg(preview_id: str, stem_name: str):
    """Sert un stem de pré-écoute au format OGG."""
    settings = get_settings()
    preview_dir = settings.previews_dir / preview_id

    ogg_path = preview_dir / f"{stem_name}.ogg"
    if not ogg_path.exists():
        wav_path = preview_dir / f"{stem_name}.wav"
        if not wav_path.exists():
            raise StemNotFoundError(preview_id, stem_name)

        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, ensure_ogg, preview_dir, stem_name)

    return FileResponse(
        ogg_path,
        media_type="audio/ogg",
        headers=_STEM_CACHE_HEADERS,
    )
