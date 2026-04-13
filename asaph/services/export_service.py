"""Service d'import/export de la bibliothèque Asaph.

Gère la création de fichiers .asaph.zip (export individuel, export global)
et l'import depuis ces mêmes fichiers ZIP.
"""

from __future__ import annotations

import io
import json
import logging
import zipfile

import aiosqlite

from ..config import get_settings
from ..core.errors import InvalidFileError, SongNotFoundError
from ..models import Song, SongSection, SongStatus, _uuid
from ..repositories.song_repo import SongRepository
from .transcode import ensure_ogg

log = logging.getLogger(__name__)


def _song_metadata_dict(song: Song) -> dict:
    """Construit un dictionnaire de métadonnées pour l'export."""
    return {
        "title": song.title,
        "artist": song.artist,
        "bpm": song.bpm,
        "key": song.key,
        "duration": song.duration,
        "stems": song.stems,
        "sections": [s.model_dump() for s in song.sections],
        "fade_in": song.fade_in,
        "fade_out": song.fade_out,
    }


async def export_song_zip(song_id: str, db: aiosqlite.Connection) -> tuple[io.BytesIO, str]:
    """Exporte un chant (metadata + stems OGG) dans un ZIP en mémoire.

    Returns:
        Tuple (buffer ZIP, nom du fichier).
    """
    settings = get_settings()
    repo = SongRepository(db)
    song = await repo.get_by_id(song_id)  # lève SongNotFoundError

    if song.status != SongStatus.ready:
        raise InvalidFileError("Le chant n'est pas prêt pour l'export")

    stems_dir = settings.stems_dir / song_id

    # Transcoder tous les stems en OGG
    for stem_name in song.stems:
        ensure_ogg(stems_dir, stem_name)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "metadata.json",
            json.dumps(_song_metadata_dict(song), ensure_ascii=False, indent=2),
        )
        for stem_name in song.stems:
            ogg_path = stems_dir / f"{stem_name}.ogg"
            if ogg_path.exists():
                zf.write(ogg_path, f"stems/{stem_name}.ogg")
        original_path = stems_dir / "original.wav"
        if original_path.exists():
            zf.write(original_path, "stems/original.wav")

    buf.seek(0)
    safe_title = "".join(c for c in song.title if c.isalnum() or c in " -_").strip() or "export"
    safe_artist = "".join(c for c in song.artist if c.isalnum() or c in " -_").strip()
    filename = f"{safe_title} - {safe_artist}.asaph.zip" if safe_artist else f"{safe_title}.asaph.zip"
    return buf, filename


async def export_library_zip(db: aiosqlite.Connection) -> io.BytesIO:
    """Exporte toute la bibliothèque (chants ready) dans un ZIP."""
    settings = get_settings()
    repo = SongRepository(db)
    songs = await repo.list_all()
    ready_songs = [s for s in songs if s.status == SongStatus.ready]

    if not ready_songs:
        raise SongNotFoundError("library-empty")

    for song in ready_songs:
        stems_dir = settings.stems_dir / song.id
        for stem_name in song.stems:
            ensure_ogg(stems_dir, stem_name)

    index: list[dict] = []
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for song in ready_songs:
            stems_dir = settings.stems_dir / song.id
            prefix = song.id

            zf.writestr(
                f"{prefix}/metadata.json",
                json.dumps(_song_metadata_dict(song), ensure_ascii=False, indent=2),
            )
            for stem_name in song.stems:
                ogg_path = stems_dir / f"{stem_name}.ogg"
                if ogg_path.exists():
                    zf.write(ogg_path, f"{prefix}/stems/{stem_name}.ogg")
            original_path = stems_dir / "original.wav"
            if original_path.exists():
                zf.write(original_path, f"{prefix}/stems/original.wav")

            index.append({"id": song.id, "title": song.title, "artist": song.artist})

        zf.writestr("index.json", json.dumps(index, ensure_ascii=False, indent=2))

    buf.seek(0)
    return buf


async def import_library_zip(content: bytes, db: aiosqlite.Connection) -> list[dict]:
    """Importe un .asaph.zip (individuel ou bibliothèque).

    Returns:
        Liste de dicts {"id": ..., "title": ...} pour chaque chant importé.
    """
    try:
        zf = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile:
        raise InvalidFileError("Fichier ZIP invalide")

    names = zf.namelist()
    is_global = "index.json" in names

    imported: list[dict] = []

    if is_global:
        index_data = json.loads(zf.read("index.json"))
        for entry in index_data:
            old_id = entry["id"]
            metadata_path = f"{old_id}/metadata.json"
            if metadata_path not in names:
                continue
            meta = json.loads(zf.read(metadata_path))
            song = await _import_single_song(zf, meta, prefix=f"{old_id}/", db=db)
            imported.append({"id": song.id, "title": song.title})
    else:
        if "metadata.json" not in names:
            raise InvalidFileError("metadata.json introuvable dans le ZIP")
        meta = json.loads(zf.read("metadata.json"))
        song = await _import_single_song(zf, meta, prefix="", db=db)
        imported.append({"id": song.id, "title": song.title})

    zf.close()
    return imported


async def _import_single_song(
    zf: zipfile.ZipFile, meta: dict, prefix: str, db: aiosqlite.Connection
) -> Song:
    """Importe un chant depuis un ZIP."""
    settings = get_settings()
    new_id = _uuid()
    output_dir = settings.stems_dir / new_id
    output_dir.mkdir(parents=True, exist_ok=True)

    stems_prefix = f"{prefix}stems/"
    stem_names: set[str] = set()

    ogg_entries: dict[str, str] = {}
    wav_entries: dict[str, str] = {}

    for name in zf.namelist():
        if not name.startswith(stems_prefix):
            continue
        stem_filename = name[len(stems_prefix):]
        if "/" in stem_filename:
            continue

        if stem_filename.endswith(".ogg"):
            base = stem_filename.removesuffix(".ogg")
            ogg_entries[base] = name
        elif stem_filename.endswith(".wav"):
            base = stem_filename.removesuffix(".wav")
            wav_entries[base] = name

    all_bases = set(ogg_entries) | set(wav_entries)
    for base in all_bases:
        if base in ogg_entries:
            entry = ogg_entries[base]
            ext = ".ogg"
        else:
            entry = wav_entries[base]
            ext = ".wav"
        target = output_dir / f"{base}{ext}"
        target.write_bytes(zf.read(entry))
        if base != "original":
            stem_names.add(base)

    stem_names_list = sorted(stem_names)
    sections = [SongSection(**s) for s in meta.get("sections", [])]

    song = Song(
        id=new_id,
        title=meta.get("title", "Sans titre"),
        artist=meta.get("artist", ""),
        bpm=meta.get("bpm"),
        key=meta.get("key"),
        duration=meta.get("duration", 0.0),
        fade_in=meta.get("fade_in", 0.0),
        fade_out=meta.get("fade_out", 0.0),
        stems=stem_names_list if stem_names_list else meta.get("stems", []),
        sections=sections,
        status=SongStatus.ready,
    )

    repo = SongRepository(db)
    await repo.create(song)
    log.info("Chant importé : %s (%s)", song.title, song.id)
    return song
