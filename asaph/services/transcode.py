"""Service de transcodage audio.

Isole toute la logique ffmpeg (extraction audio, encodage des stems)
dans un service réutilisable. Élimine la duplication DRY.
"""

from __future__ import annotations

import logging
import os
import subprocess
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from ..config import get_settings
from ..core.errors import StemNotFoundError, TranscodeError

log = logging.getLogger(__name__)

ORIGINAL_WAV = "original.wav"

# --- Codecs de diffusion -----------------------------------------------------
#
# Opus est le format servi par défaut : à qualité perçue égale, il pèse environ
# la moitié du Vorbis que produisait `-q:a 6` (~215 kb/s mesuré sur la
# bibliothèque de test, contre 128 kb/s ici). Vorbis reste produit à la demande
# pour Safari, qui ne lit pas l'Opus en conteneur Ogg avant la version 17.
#
# `-application audio` désactive l'optimisation voix de libopus : nos stems
# sont de la musique, y compris `vocals` — une voix chantée sur un fond de
# réverbération n'est pas de la parole.

DEFAULT_CODEC = "opus"

_ENCODER_ARGS: dict[str, list[str]] = {
    "opus": ["-c:a", "libopus", "-b:a", "128k", "-vbr", "on", "-application", "audio"],
    "ogg": ["-c:a", "libvorbis", "-q:a", "6"],
}

CODECS = tuple(_ENCODER_ARGS)

# Ordre de préférence quand il faut choisir une source à décoder. Le WAV
# d'abord : c'est le seul sans perte. Les deux formats compressés suivent, pour
# qu'une bibliothèque importée avant l'Opus — dont les WAV ont été purgés —
# reste servable dans le format que demande le navigateur. Ce transcodage-là
# est une seconde génération de compression : on l'accepte parce que
# l'alternative est de ne rien servir du tout, et on le journalise.
_SOURCE_ORDER = ("wav", "ogg", "opus")


def stem_source(song_dir: Path, stem_name: str) -> Path | None:
    """Premier fichier exploitable pour ce stem, ou `None` s'il n'y en a aucun."""
    for extension in _SOURCE_ORDER:
        candidate = song_dir / f"{stem_name}.{extension}"
        if candidate.exists():
            return candidate
    return None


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
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        stderr_str = str(result.stderr) if result.stderr else "Unknown error"
        raise TranscodeError(f"ffmpeg error: {stderr_str[:500]}")


def probe_duration(path: Path) -> float:
    """Durée d'un fichier audio en secondes, via ffprobe. `0.0` si illisible.

    Existe parce que l'analyse complète (BPM, tonalité, sections) vit dans
    `audio_analyzer`, qui tire `librosa` — absent sans l'extra `[separation]`.
    Or une durée n'a pas besoin de tout cela, et un chant sans durée n'est pas
    lisible : la barre de progression et les sections en dépendent. ffprobe
    vient avec ffmpeg, qui est une dépendance de base.
    """
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        capture_output=True, text=True, check=False,
    )
    if result.returncode != 0:
        log.warning("ffprobe a échoué sur %s : %s", path.name, result.stderr[:200])
        return 0.0
    try:
        return float(result.stdout.strip())
    except ValueError:
        return 0.0


def mix_to_wav(sources: list[Path], output_wav: Path) -> Path:
    """Somme des fichiers audio en un seul WAV 32-bit float 44.1 kHz stéréo.

    `normalize=0` rend la somme exacte : le défaut `normalize=1` diviserait par
    le nombre d'entrées, et quatre micros de batterie sommés ressortiraient
    quatre fois trop bas par rapport à une basse restée seule sur sa piste.

    Une seule source passe par le même chemin — `amix` à une entrée est une
    conversion, et garder un seul chemin évite d'avoir deux comportements de
    rééchantillonnage à vérifier.

    Raises:
        ValueError: si `sources` est vide.
        TranscodeError: si ffmpeg échoue.
    """
    if not sources:
        raise ValueError("mix_to_wav appelé sans source")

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

    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        output_wav.unlink(missing_ok=True)
        stderr_str = str(result.stderr) if result.stderr else "Unknown error"
        raise TranscodeError(f"ffmpeg mix error: {stderr_str[:500]}")

    return output_wav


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
    sources = [p for p in (stem_source(song_dir, name) for name in stem_names) if p]
    if not sources:
        raise StemNotFoundError(song_dir.name, ",".join(stem_names))

    log.info("Mixdown de %d stems : %s", len(sources), song_dir.name)
    return mix_to_wav(sources, output_wav)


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


def ensure_encoded(song_dir: Path, stem_name: str, codec: str = DEFAULT_CODEC) -> Path:
    """Retourne le stem dans `codec`, en l'encodant depuis la meilleure source disponible.

    Le fichier produit est écrit sous un nom temporaire unique puis déplacé :
    six stems s'encodent en parallèle au premier chargement d'un chant, et deux
    requêtes concurrentes sur le même stem ne doivent pas se marcher dessus ni
    laisser un fichier tronqué derrière elles.

    Raises:
        ValueError: si `codec` n'est pas un codec connu.
        StemNotFoundError: si aucune source n'existe pour ce stem.
        TranscodeError: si l'encodage échoue.
    """
    if codec not in _ENCODER_ARGS:
        raise ValueError(f"codec inconnu : {codec!r} (attendu : {', '.join(CODECS)})")

    target = song_dir / f"{stem_name}.{codec}"
    if target.exists():
        return target

    source = stem_source(song_dir, stem_name)
    if source is None:
        raise StemNotFoundError(song_dir.name, stem_name)
    if source.suffix != ".wav":
        log.warning(
            "Encodage %s de %s/%s depuis %s : seconde génération de compression "
            "(le WAV d'origine n'est plus là)",
            codec, song_dir.name, stem_name, source.name,
        )

    tmp = target.with_name(f"{target.name}.{uuid.uuid4().hex[:8]}.tmp")
    result = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(source),
         *_ENCODER_ARGS[codec], "-f", "ogg", str(tmp)],
        capture_output=True, check=False,
    )
    if result.returncode != 0:
        tmp.unlink(missing_ok=True)
        raise TranscodeError(
            f"ffmpeg {codec} transcode failed: {result.stderr.decode(errors='replace')[:500]}"
        )
    # `os.replace` écrase sans broncher, y compris sous Windows où `Path.rename`
    # échouerait si un autre encodage nous avait devancés d'un cheveu.
    os.replace(tmp, target)
    return target


def ensure_ogg(song_dir: Path, stem_name: str) -> Path:
    """Retourne le stem en OGG Vorbis. Conservé pour Safari et pour l'export."""
    return ensure_encoded(song_dir, stem_name, "ogg")


def encode_stems(
    song_dir: Path, stem_names: list[str], codec: str = DEFAULT_CODEC
) -> list[Path]:
    """Encode tous les stems d'un chant. Utilisé à l'import, avant la purge des WAV.

    Un stem qui échoue n'interrompt pas les autres : mieux vaut un chant à cinq
    pistes qu'un import perdu. Le stem manquant sera réencodé à la demande — sa
    source, elle, n'est purgée que si l'encodage a réussi.
    """
    encoded: list[Path] = []
    for name in stem_names:
        try:
            encoded.append(ensure_encoded(song_dir, name, codec))
        except (StemNotFoundError, TranscodeError):
            log.exception("Encodage %s impossible pour %s/%s", codec, song_dir.name, name)
    return encoded


def purge_wavs(song_dir: Path, stem_names: list[str]) -> int:
    """Supprime les WAV des stems déjà encodés. Retourne les octets libérés.

    Un WAV n'est supprimé que si au moins un fichier compressé du même stem
    existe : sans cette garde, un encodage raté ferait disparaître la seule
    copie de la piste.
    """
    freed = 0
    for name in stem_names:
        wav = song_dir / f"{name}.wav"
        if not wav.exists():
            continue
        if not any((song_dir / f"{name}.{codec}").exists() for codec in CODECS):
            log.warning("WAV conservé pour %s/%s : aucun encodage disponible", song_dir.name, name)
            continue
        freed += wav.stat().st_size
        wav.unlink()
    if freed:
        log.info("Purge des WAV de %s : %.1f Mo libérés", song_dir.name, freed / 1e6)
    return freed
