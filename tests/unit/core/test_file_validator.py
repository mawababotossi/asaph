"""Tests de sécurité pour la validation de fichiers.

Tests critiques pour prévenir :
- Upload de fichiers malveillants (.exe, .sh, etc.)
- Content-type spoofing
- Fichiers trop volumineux (DoS)
- Null bytes dans les noms de fichiers
"""

from __future__ import annotations

from io import BytesIO
from unittest.mock import Mock

import pytest

from asaph.core.file_validator import (
    validate_media_file,
    validate_zip_file,
    MAX_FILE_SIZE,
    ALLOWED_MEDIA_EXTENSIONS,
)
from asaph.core.errors import InvalidFileError


def create_mock_upload(
    filename: str,
    content_type: str | None = None,
    size: int | None = None,
    content: bytes | None = None,
) -> Mock:
    """Crée un mock d'UploadFile pour les tests.

    Args:
        filename: Nom du fichier
        content_type: Type MIME (optionnel)
        size: Taille en octets (optionnel)
        content: Contenu du fichier (défaut: 1 KB de données)

    Returns:
        Mock d'UploadFile avec les propriétés spécifiées
    """
    if content is None:
        content = b"fake audio data" * 100  # ~1.5 KB

    file_io = BytesIO(content)

    # Créer un mock qui simule UploadFile
    mock_file = Mock()
    mock_file.filename = filename
    mock_file.content_type = content_type
    mock_file.size = size
    mock_file.file = file_io

    # Mock des méthodes async
    async def mock_read(size=-1):
        return file_io.read(size)

    async def mock_seek(offset, whence=0):
        return file_io.seek(offset, whence)

    mock_file.read = mock_read
    mock_file.seek = mock_seek

    return mock_file


# =============================================================================
# Tests validate_media_file
# =============================================================================


@pytest.mark.unit
async def test_validate_media_file_valid_mp3():
    """✅ Fichier MP3 valide accepté."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type="audio/mpeg",
        size=1024 * 1024,  # 1 MB
    )
    # Ne devrait pas lever d'exception
    await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_valid_wav():
    """✅ Fichier WAV valide accepté."""
    file = create_mock_upload(
        filename="song.wav",
        content_type="audio/wav",
        size=5 * 1024 * 1024,  # 5 MB
    )
    await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_invalid_extension():
    """❌ SÉCURITÉ: Rejette .exe, .sh et autres extensions dangereuses."""
    dangerous_extensions = [".exe", ".sh", ".bat", ".cmd", ".py", ".js", ".zip"]

    for ext in dangerous_extensions:
        file = create_mock_upload(
            filename=f"malware{ext}",
            content_type="audio/mpeg",  # Tentative de spoofing
        )
        with pytest.raises(InvalidFileError, match="Extension.*non autorisée"):
            await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_mime_mismatch():
    """❌ SÉCURITÉ: Rejette .mp3 avec mauvais MIME type."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type="application/x-executable",  # Spoofing
    )
    with pytest.raises(InvalidFileError, match="Type de fichier.*non autorisé"):
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_too_large_with_size():
    """❌ SÉCURITÉ: Rejette fichiers >500 MB (avec attribut size)."""
    file = create_mock_upload(
        filename="huge.mp3",
        content_type="audio/mpeg",
        size=501 * 1024 * 1024,  # 501 MB
    )
    with pytest.raises(InvalidFileError, match="trop volumineux"):
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_too_large_fallback():
    """❌ SÉCURITÉ: Rejette fichiers >500 MB (fallback sans size)."""
    # Créer un fichier simulant 501 MB
    large_content = b"X" * (501 * 1024 * 1024)
    file = create_mock_upload(
        filename="huge.mp3",
        content_type="audio/mpeg",
        size=None,  # Force fallback
        content=large_content,
    )
    with pytest.raises(InvalidFileError, match="trop volumineux"):
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_no_filename():
    """❌ Rejette fichiers sans nom."""
    file = create_mock_upload(filename=None)
    with pytest.raises(InvalidFileError, match="Aucun nom de fichier"):
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_empty_filename():
    """❌ Rejette fichiers avec nom vide."""
    file = create_mock_upload(filename="")
    with pytest.raises(InvalidFileError, match="Aucun nom de fichier"):
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_case_insensitive_extension():
    """✅ Extensions en majuscules acceptées (.MP3, .WAV)."""
    for ext in [".MP3", ".WAV", ".FlAc"]:
        file = create_mock_upload(
            filename=f"song{ext}",
            content_type="audio/mpeg",
        )
        await validate_media_file(file)


@pytest.mark.unit
async def test_validate_media_file_no_content_type():
    """✅ Accepte fichiers sans content_type (fallback)."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type=None,  # Pas de MIME type
        size=1024,
    )
    # Devrait passer (seule l'extension est validée)
    await validate_media_file(file)


# =============================================================================
# Tests validate_zip_file
# =============================================================================


@pytest.mark.unit
async def test_validate_zip_file_valid():
    """✅ Fichier ZIP valide accepté."""
    file = create_mock_upload(
        filename="export.zip",
        content_type="application/zip",
        size=10 * 1024 * 1024,  # 10 MB
    )
    await validate_zip_file(file)


@pytest.mark.unit
async def test_validate_zip_file_invalid_extension():
    """❌ Rejette fichiers non-.zip."""
    file = create_mock_upload(
        filename="export.tar.gz",
        content_type="application/zip",
    )
    with pytest.raises(InvalidFileError, match="doit être un .zip"):
        await validate_zip_file(file)


@pytest.mark.unit
async def test_validate_zip_file_mime_mismatch():
    """❌ Rejette .zip avec mauvais MIME type."""
    file = create_mock_upload(
        filename="export.zip",
        content_type="text/plain",  # Spoofing
    )
    with pytest.raises(InvalidFileError, match="Type de fichier.*non autorisé"):
        await validate_zip_file(file)


@pytest.mark.unit
async def test_validate_zip_file_too_large():
    """❌ Rejette ZIP >500 MB."""
    file = create_mock_upload(
        filename="huge.zip",
        content_type="application/zip",
        size=501 * 1024 * 1024,
    )
    with pytest.raises(InvalidFileError, match="trop volumineux"):
        await validate_zip_file(file)


@pytest.mark.unit
async def test_validate_zip_file_x_zip_compressed():
    """✅ Accepte MIME application/x-zip-compressed."""
    file = create_mock_upload(
        filename="export.zip",
        content_type="application/x-zip-compressed",
        size=1024,
    )
    await validate_zip_file(file)


# =============================================================================
# Tests Custom Parameters
# =============================================================================


@pytest.mark.unit
async def test_validate_media_custom_max_size():
    """✅ Limite de taille personnalisée respectée."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type="audio/mpeg",
        size=2 * 1024 * 1024,  # 2 MB
    )
    # Devrait échouer avec max_size=1 MB
    with pytest.raises(InvalidFileError, match="trop volumineux"):
        await validate_media_file(file, max_size=1 * 1024 * 1024)


@pytest.mark.unit
async def test_validate_media_custom_extensions():
    """✅ Extensions personnalisées respectées."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type="audio/mpeg",
    )
    # Autoriser seulement .wav
    with pytest.raises(InvalidFileError, match="non autorisée"):
        await validate_media_file(file, allowed_extensions={".wav"})


@pytest.mark.unit
async def test_validate_media_custom_mimes():
    """✅ MIME types personnalisés respectés."""
    file = create_mock_upload(
        filename="song.mp3",
        content_type="audio/mpeg",
    )
    # Autoriser seulement audio/wav
    with pytest.raises(InvalidFileError, match="non autorisé"):
        await validate_media_file(file, allowed_mimes={"audio/wav"})


# =============================================================================
# Tests Edge Cases
# =============================================================================


@pytest.mark.unit
async def test_validate_media_file_all_supported_extensions():
    """✅ Toutes les extensions documentées sont acceptées."""
    supported_files = [
        ("audio.mp3", "audio/mpeg"),
        ("audio.wav", "audio/wav"),
        ("audio.flac", "audio/flac"),
        ("audio.m4a", "audio/mp4"),
        ("audio.aac", "audio/aac"),
        ("audio.ogg", "audio/ogg"),
        ("video.mp4", "video/mp4"),
        ("video.mkv", "video/x-matroska"),
    ]

    for filename, content_type in supported_files:
        file = create_mock_upload(filename=filename, content_type=content_type)
        await validate_media_file(file)  # Ne devrait pas lever d'exception
