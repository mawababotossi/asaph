"""Validation des fichiers uploadés."""

from __future__ import annotations

from pathlib import Path

from fastapi import UploadFile

from .errors import InvalidFileError

# Extensions autorisées pour les fichiers audio/vidéo
ALLOWED_AUDIO_EXTENSIONS = {
    ".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wma",
}

ALLOWED_VIDEO_EXTENSIONS = {
    ".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv", ".wmv",
}

ALLOWED_MEDIA_EXTENSIONS = ALLOWED_AUDIO_EXTENSIONS | ALLOWED_VIDEO_EXTENSIONS

# Types MIME autorisés
ALLOWED_AUDIO_MIMES = {
    "audio/mpeg",      # mp3
    "audio/wav",       # wav
    "audio/x-wav",     # wav
    "audio/flac",      # flac
    "audio/mp4",       # m4a
    "audio/aac",       # aac
    "audio/ogg",       # ogg
    "audio/opus",      # opus
    "audio/x-ms-wma",  # wma
}

ALLOWED_VIDEO_MIMES = {
    "video/mp4",
    "video/x-matroska",  # mkv
    "video/avi",
    "video/x-msvideo",   # avi
    "video/quicktime",   # mov
    "video/webm",
    "video/x-flv",       # flv
    "video/x-ms-wmv",    # wmv
}

ALLOWED_MEDIA_MIMES = ALLOWED_AUDIO_MIMES | ALLOWED_VIDEO_MIMES

# Types MIME acceptés pour une archive ZIP. Voir la note dans
# `validate_zip_file` sur la présence d'`application/octet-stream`.
ALLOWED_ARCHIVE_MIMES = {
    "application/zip",
    "application/x-zip-compressed",
    "application/x-zip",
    "multipart/x-zip",
    "application/octet-stream",
}

# Taille maximale (en octets) - 500 MB par défaut
MAX_FILE_SIZE = 500 * 1024 * 1024


async def validate_media_file(
    file: UploadFile,
    max_size: int = MAX_FILE_SIZE,
    allowed_extensions: set[str] | None = None,
    allowed_mimes: set[str] | None = None,
) -> None:
    """Valide un fichier audio/vidéo uploadé.

    Args:
        file: Fichier uploadé via FastAPI
        max_size: Taille maximale en octets
        allowed_extensions: Extensions autorisées (défaut: ALLOWED_MEDIA_EXTENSIONS)
        allowed_mimes: Types MIME autorisés (défaut: ALLOWED_MEDIA_MIMES)

    Raises:
        InvalidFileError: Si le fichier est invalide
    """
    if allowed_extensions is None:
        allowed_extensions = ALLOWED_MEDIA_EXTENSIONS
    if allowed_mimes is None:
        allowed_mimes = ALLOWED_MEDIA_MIMES

    # Vérifier que le fichier a un nom
    if not file.filename:
        raise InvalidFileError("Aucun nom de fichier fourni")

    # Vérifier l'extension
    ext = Path(file.filename).suffix.lower()
    if ext not in allowed_extensions:
        raise InvalidFileError(
            f"Extension '{ext}' non autorisée. "
            f"Extensions valides : {', '.join(sorted(allowed_extensions))}"
        )

    # Vérifier le type MIME
    content_type = file.content_type or ""
    if content_type and content_type not in allowed_mimes:
        raise InvalidFileError(
            f"Type de fichier '{content_type}' non autorisé. "
            f"Types valides : {', '.join(sorted(allowed_mimes))}"
        )

    # Vérifier la taille
    # Note: file.size peut ne pas être disponible sur tous les uploads
    # On fait une lecture partielle pour estimer la taille
    if hasattr(file, 'size') and file.size:
        if file.size > max_size:
            raise InvalidFileError(
                f"Fichier trop volumineux ({file.size / 1024 / 1024:.1f} MB). "
                f"Taille maximale : {max_size / 1024 / 1024:.1f} MB"
            )
    else:
        # Fallback: lire le début du fichier pour vérifier
        content = await file.read(max_size + 1)
        await file.seek(0)  # Reset position
        if len(content) > max_size:
            raise InvalidFileError(
                f"Fichier trop volumineux (> {max_size / 1024 / 1024:.1f} MB)"
            )


async def validate_zip_file(
    file: UploadFile,
    max_size: int = MAX_FILE_SIZE,
    required_suffix: str = ".zip",
) -> None:
    """Valide un fichier ZIP uploadé.

    Args:
        file: Fichier uploadé via FastAPI
        max_size: Taille maximale en octets
        required_suffix: Suffixe requis (défaut: .zip)

    Raises:
        InvalidFileError: Si le fichier est invalide
    """
    # Vérifier que le fichier a un nom
    if not file.filename:
        raise InvalidFileError("Aucun nom de fichier fourni")

    # Vérifier l'extension
    if not file.filename.endswith(required_suffix):
        raise InvalidFileError(
            f"Le fichier doit être un {required_suffix}"
        )

    # Vérifier le type MIME
    #
    # `application/octet-stream` est accepté à dessein : c'est le type que
    # déclarent la plupart des clients qui ne consultent pas de base MIME —
    # curl, plusieurs navigateurs sous Linux, la majorité des bibliothèques
    # HTTP. Le refuser rejetait des archives parfaitement valides sur la seule
    # foi d'un en-tête que l'expéditeur n'a pas choisi.
    #
    # Le laisser passer ne relâche rien : l'extension est déjà vérifiée
    # au-dessus, et surtout `zipfile` lèvera `BadZipFile` à l'ouverture si le
    # contenu n'est pas une archive. C'est cette lecture-là qui fait foi, pas
    # une déclaration du client.
    content_type = file.content_type or ""
    if content_type and content_type not in ALLOWED_ARCHIVE_MIMES:
        raise InvalidFileError(
            f"Type de fichier '{content_type}' non autorisé. "
            f"Le fichier doit être un ZIP."
        )

    # Vérifier la taille
    if hasattr(file, 'size') and file.size:
        if file.size > max_size:
            raise InvalidFileError(
                f"Fichier trop volumineux ({file.size / 1024 / 1024:.1f} MB). "
                f"Taille maximale : {max_size / 1024 / 1024:.1f} MB"
            )
    else:
        # Fallback: lire le début du fichier pour vérifier
        content = await file.read(max_size + 1)
        await file.seek(0)  # Reset position
        if len(content) > max_size:
            raise InvalidFileError(
                f"Fichier trop volumineux (> {max_size / 1024 / 1024:.1f} MB)"
            )
