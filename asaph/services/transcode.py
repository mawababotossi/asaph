"""Service de transcodage audio.

Isole toute la logique ffmpeg (extraction audio, conversion OGG)
dans un service réutilisable. Élimine la duplication DRY.
"""

from __future__ import annotations

import logging
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from ..config import get_settings
from ..core.errors import StemNotFoundError, TranscodeError

log = logging.getLogger(__name__)

ORIGINAL_WAV = "original.wav"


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


def mixdown_stems(song_dir: Path, stem_names: list[str], output_wav: Path) -> Path:
    """Reconstruit le mix original en sommant les stems d'un chant.

    La séparation est additive : la somme des stems reconstitue le mix de départ.
    `amix` avec `normalize=0` fait cette somme exacte (sans le `normalize=1` par
    défaut, qui diviserait par le nombre d'entrées et écraserait le niveau).

    Sert à régénérer un `original.wav` perdu, requis par l'analyse audio.

    Raises:
        StemNotFoundError: si aucun stem n'est présent.
        TranscodeError: si ffmpeg échoue.
    """
    sources = [song_dir / f"{name}.ogg" for name in stem_names]
    sources = [p for p in sources if p.exists()]
    if not sources:
        raise StemNotFoundError(song_dir.name, ",".join(stem_names))

    settings = get_settings()
    cmd: list[str] = ["ffmpeg", "-y", "-loglevel", "error"]
    for path in sources:
        cmd.extend(["-i", str(path)])
    cmd.extend([
        "-filter_complex", f"amix=inputs={len(sources)}:normalize=0",
        "-acodec", "pcm_f32le",
        "-ar", str(settings.stem_sample_rate),
        "-ac", "2",
        str(output_wav),
    ])

    log.info("Mixdown de %d stems : %s", len(sources), song_dir.name)
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        output_wav.unlink(missing_ok=True)
        stderr_str = str(result.stderr) if result.stderr else "Unknown error"
        raise TranscodeError(f"ffmpeg mixdown error: {stderr_str[:500]}")

    return output_wav


@contextmanager
def original_audio(song_dir: Path, stem_names: list[str]) -> Iterator[Path]:
    """Fournit un `original.wav` exploitable, reconstruit à la volée s'il manque.

    Un `original.wav` pèse ~130 Mo par chant pour un usage strictement ponctuel
    (analyse BPM / tonalité / sections). On ne le conserve donc pas : s'il a
    fallu le reconstruire, il est supprimé en sortie de bloc. S'il était déjà
    présent, on n'y touche pas — c'est l'appelant qui en a la charge.

    Raises:
        StemNotFoundError: si aucun stem ne permet la reconstruction.
        TranscodeError: si le mixdown échoue.
    """
    original = song_dir / ORIGINAL_WAV
    rebuilt = not original.exists()

    if rebuilt:
        mixdown_stems(song_dir, stem_names, original)
    try:
        yield original
    finally:
        if rebuilt:
            original.unlink(missing_ok=True)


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
