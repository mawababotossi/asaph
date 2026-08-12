"""Routes pour les paramètres applicatifs et fichiers pad."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path

import anyio
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel as PydanticBaseModel

from ..config import get_settings
from ..core.file_validator import ALLOWED_AUDIO_EXTENSIONS, validate_media_file
from ..db.connection import get_db
from ..models import PadFile, PadPack, SettingsUpdate
from ..repositories.pad_file_repo import PadFileRepository
from ..repositories.pad_pack_repo import PadPackRepository
from ..repositories.settings_repo import SettingsRepository

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/settings", tags=["settings"])


# ---------------------------------------------------------------------------
# Settings CRUD
# ---------------------------------------------------------------------------

@router.get("")
async def get_all_settings():
    """Retourne tous les paramètres sous forme de dict clé/valeur."""
    async with get_db() as db:
        repo = SettingsRepository(db)
        return await repo.get_all()


@router.put("")
async def update_settings(body: SettingsUpdate):
    """Upsert de multiples clés de paramètres."""
    async with get_db() as db:
        repo = SettingsRepository(db)
        await repo.set_many(body.settings)
        return await repo.get_all()


# ---------------------------------------------------------------------------
# Pad Files
# ---------------------------------------------------------------------------

@router.get("/pad-files")
async def list_pad_files():
    """Liste tous les fichiers audio pad uploadés."""
    async with get_db() as db:
        repo = PadFileRepository(db)
        files = await repo.list_all()
        return [f.model_dump() for f in files]


# Un pad du commerce dure dix à vingt minutes — c'est ce qui lui évite de
# tourner en rond de façon audible. À 192 kbit/s, vingt minutes pèsent ~28 Mo,
# soit trois fois l'ancienne limite de 10 Mo : elle rejetait la quasi-totalité
# des packs réellement distribués.
MAX_PAD_FILE_SIZE = 60 * 1024 * 1024  # 60 MB


@router.post("/pad-files")
async def upload_pad_file(
    file: UploadFile = File(...),
    pack_id: str | None = Form(None),
    note: str | None = Form(None),
):
    """Upload un fichier audio comme source de pad."""
    # Valider le fichier audio (10 MB max pour les pads)
    await validate_media_file(
        file,
        max_size=MAX_PAD_FILE_SIZE,
        allowed_extensions=ALLOWED_AUDIO_EXTENSIONS,
    )

    cfg = get_settings()
    pad_dir = cfg.pad_files_dir
    pad_dir.mkdir(parents=True, exist_ok=True)

    file_id = uuid.uuid4().hex[:12]
    filename = file.filename or f"pad_{file_id}"
    dest = pad_dir / f"{file_id}_{filename}"

    # Écriture hors de la boucle : un pad fait couramment plusieurs dizaines
    # de mégaoctets, et la barre de progression d'un import en cours attend sur
    # la même boucle.
    content = await file.read()
    async with await anyio.open_file(dest, "wb") as f:
        await f.write(content)

    pad_file = PadFile(
        id=file_id,
        filename=filename,
        filepath=str(dest),
        pack_id=pack_id,
        note=note,
        created_at=datetime.now(timezone.utc),
    )

    async with get_db() as db:
        repo = PadFileRepository(db)
        await repo.create(pad_file)

    return pad_file.model_dump()


@router.delete("/pad-files/{file_id}")
async def delete_pad_file(file_id: str):
    """Supprime un fichier pad."""
    async with get_db() as db:
        repo = PadFileRepository(db)
        pad_file = await repo.get_by_id(file_id)
        if not pad_file:
            return JSONResponse(status_code=404, content={"detail": "Fichier pad introuvable"})

        # Supprimer le fichier physique
        path = Path(pad_file.filepath)
        if path.exists():
            path.unlink()

        await repo.delete(file_id)
        return {"ok": True}


@router.get("/pad-files/{file_id}/audio")
async def get_pad_file_audio(file_id: str):
    """Retourne le fichier audio pad pour lecture.

    Le contenu est immuable : un identifiant de pad désigne toujours le même
    fichier, remplacer un pad revient à en créer un autre. Le navigateur peut
    donc le garder sans jamais revalider — un pad pèse une quinzaine de
    mégaoctets et doit sonner à l'instant où on le demande, pas après un
    aller-retour réseau.
    """
    async with get_db() as db:
        repo = PadFileRepository(db)
        pad_file = await repo.get_by_id(file_id)
        if not pad_file:
            return JSONResponse(status_code=404, content={"detail": "Fichier pad introuvable"})

        path = Path(pad_file.filepath)
        if not path.exists():
            return JSONResponse(status_code=404, content={"detail": "Fichier physique manquant"})

        return FileResponse(
            str(path),
            filename=pad_file.filename,
            headers={"Cache-Control": "private, max-age=31536000, immutable"},
        )


class PadFileUpdate(PydanticBaseModel):
    note: str | None = None
    pack_id: str | None = None


@router.patch("/pad-files/{file_id}")
async def update_pad_file(file_id: str, body: PadFileUpdate):
    """Met à jour note et/ou pack_id d'un fichier pad."""
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        return JSONResponse(status_code=400, content={"detail": "Aucune mise à jour fournie"})

    async with get_db() as db:
        repo = PadFileRepository(db)
        pad_file = await repo.get_by_id(file_id)
        if not pad_file:
            return JSONResponse(status_code=404, content={"detail": "Fichier pad introuvable"})
        await repo.update(file_id, updates)
        updated = await repo.get_by_id(file_id)
        return updated.model_dump()


# ---------------------------------------------------------------------------
# Pad Packs
# ---------------------------------------------------------------------------

@router.get("/pad-packs")
async def list_pad_packs():
    """Liste tous les packs de pad."""
    async with get_db() as db:
        repo = PadPackRepository(db)
        packs = await repo.list_all()
        return [p.model_dump() for p in packs]


class CreatePackBody(PydanticBaseModel):
    name: str


@router.post("/pad-packs")
async def create_pad_pack(body: CreatePackBody):
    """Crée un nouveau pack de pad."""
    pack = PadPack(name=body.name)
    async with get_db() as db:
        repo = PadPackRepository(db)
        await repo.create(pack)
    return pack.model_dump()


@router.delete("/pad-packs/{pack_id}")
async def delete_pad_pack(pack_id: str):
    """Supprime un pack et tous ses fichiers."""
    async with get_db() as db:
        pack_repo = PadPackRepository(db)
        pack = await pack_repo.get_by_id(pack_id)
        if not pack:
            return JSONResponse(status_code=404, content={"detail": "Pack introuvable"})

        # Supprimer les fichiers physiques du pack
        file_repo = PadFileRepository(db)
        files = await file_repo.delete_by_pack(pack_id)
        for f in files:
            path = Path(f.filepath)
            if path.exists():
                path.unlink()

        await pack_repo.delete(pack_id)
        return {"ok": True}


@router.get("/pad-packs/{pack_id}/files")
async def list_pack_files(pack_id: str):
    """Liste les fichiers d'un pack."""
    async with get_db() as db:
        repo = PadFileRepository(db)
        files = await repo.list_by_pack(pack_id)
        return [f.model_dump() for f in files]
