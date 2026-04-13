"""Service de transcodage audio.

Isole toute la logique ffmpeg (extraction audio, conversion OGG)
dans un service réutilisable. Élimine la duplication DRY.
"""

from __future__ import annotations

import logging
import subprocess
from pathlib import Path

from ..config import get_settings
from ..core.errors import StemNotFoundError, TranscodeError

log = logging.getLogger(__name__)


def extract_audio(
    input_path: Path,
    output_wav: Path,
    *,
    start_time: float | None = None,
    duration: float | None = None,
) -> None:
    """Extrait l'audio d'un fichier (vidéo ou audio) vers WAV 32-bit float 44.1kHz."""
    settings = get_settings()
    cmd: list[str] = ["ffmpeg", "-y"]

    if start_time is not None:
        cmd.extend(["-ss", str(start_time)])
    if duration is not None:
        cmd.extend(["-t", str(duration)])

    cmd.extend([
        "-i", str(input_path),
        "-vn",
        "-acodec", "pcm_f32le",
        "-ar", str(settings.stem_sample_rate),
        "-ac", "2",
        str(output_wav),
    ])

    log.info("Extraction audio : %s", " ".join(cmd))
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        stderr_str = str(result.stderr) if result.stderr else "Unknown error"
        raise TranscodeError(f"ffmpeg error: {stderr_str[:500]}")


def ensure_ogg(song_dir: Path, stem_name: str) -> Path:
    """Retourne le chemin du fichier OGG, en le transcodant depuis le WAV si nécessaire.

    Raises:
        StemNotFoundError: si ni le OGG ni le WAV n'existent.
        TranscodeError: si le transcodage échoue.
    """
    ogg_path = song_dir / f"{stem_name}.ogg"
    if ogg_path.exists():
        return ogg_path

    wav_path = song_dir / f"{stem_name}.wav"
    if not wav_path.exists():
        raise StemNotFoundError("unknown", stem_name)

    tmp_ogg = ogg_path.with_suffix(".ogg.tmp")
    result = subprocess.run(
        ["ffmpeg", "-y", "-i", str(wav_path),
         "-c:a", "libvorbis", "-q:a", "6", "-f", "ogg", str(tmp_ogg)],
        capture_output=True,
    )
    if result.returncode != 0:
        tmp_ogg.unlink(missing_ok=True)
        raise TranscodeError(
            f"ffmpeg OGG transcode failed: {result.stderr.decode()}"
        )
    tmp_ogg.rename(ogg_path)
    return ogg_path
