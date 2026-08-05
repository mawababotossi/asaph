"""Routes pour les stems audio (WAV, OGG, peaks JSON)."""

from __future__ import annotations

import asyncio
import json
import logging

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from ..config import get_settings
from ..core.errors import StemNotFoundError, TranscodeError
from ..db.connection import db_dependency
from ..services.peaks import DEFAULT_PEAKS_SAMPLES, extract_peaks
from ..services.transcode import ensure_encoded, stem_source

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/songs/{song_id}/stems", tags=["stems"])

_STEM_CACHE_HEADERS = {
    "Cache-Control": "public, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
}


@router.get("/{stem_name}.wav")
async def get_stem_wav(song_id: str, stem_name: str):
    """Télécharge un stem WAV."""
    settings = get_settings()
    stem_path = settings.stems_dir / song_id / f"{stem_name}.wav"
    if not stem_path.exists():
        raise StemNotFoundError(song_id, stem_name)
    return FileResponse(
        stem_path,
        media_type="audio/wav",
        headers=_STEM_CACHE_HEADERS,
    )


async def _serve_encoded(song_id: str, stem_name: str, codec: str) -> FileResponse:
    settings = get_settings()
    song_dir = settings.stems_dir / song_id

    loop = asyncio.get_event_loop()
    path = await loop.run_in_executor(None, ensure_encoded, song_dir, stem_name, codec)

    return FileResponse(
        path,
        # Les deux codecs voyagent dans un conteneur Ogg : c'est bien le même
        # type MIME, seul le codec interne change.
        media_type="audio/ogg",
        headers=_STEM_CACHE_HEADERS,
    )


@router.get("/{stem_name}.opus")
async def get_stem_opus(song_id: str, stem_name: str):
    """Sert un stem en Opus — format par défaut, deux fois plus léger que le Vorbis."""
    return await _serve_encoded(song_id, stem_name, "opus")


@router.get("/{stem_name}.ogg")
async def get_stem_ogg(song_id: str, stem_name: str):
    """Sert un stem en OGG Vorbis. Demandé par les navigateurs sans Opus (Safari < 17)."""
    return await _serve_encoded(song_id, stem_name, "ogg")


@router.get("/{stem_name}.json")
async def get_stem_peaks(song_id: str, stem_name: str, samples: int = DEFAULT_PEAKS_SAMPLES):
    """Retourne les peaks fractionnels de la forme d'onde, et les met en cache."""
    settings = get_settings()
    song_dir = settings.stems_dir / song_id
    peaks_file = song_dir / f"{stem_name}_peaks_{samples}.json"

    if peaks_file.exists():
        return FileResponse(
            peaks_file,
            media_type="application/json",
            headers=_STEM_CACHE_HEADERS,
        )

    # N'importe quelle source fait l'affaire : `extract_peaks` passe par ffmpeg,
    # qui décode aussi bien l'Opus que le WAV. C'est ce qui permet de purger les
    # WAV sans perdre la forme d'onde.
    source = stem_source(song_dir, stem_name)
    if source is None:
        raise StemNotFoundError(song_id, stem_name)

    loop = asyncio.get_event_loop()
    peaks = await loop.run_in_executor(None, extract_peaks, source, samples)

    with open(peaks_file, "w") as f:
        json.dump(peaks, f)

    return peaks
