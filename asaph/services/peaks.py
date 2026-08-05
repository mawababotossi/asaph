"""Extraction de l'enveloppe d'amplitude d'un fichier audio (forme d'onde).

Historiquement, ces valeurs venaient de `librosa.load()`. C'était le dernier
lien entre l'affichage d'un chant et la pile d'apprentissage automatique : sans
`librosa` installé, plus de forme d'onde, alors que la lecture doit rester
entièrement fonctionnelle sur un poste sans moteur de séparation.

`ffmpeg` est déjà une dépendance dure du lecteur (transcodage OGG). Décoder
avec lui puis réduire en Python standard donne exactement le même service pour
zéro dépendance supplémentaire.
"""

from __future__ import annotations

import logging
import subprocess
from array import array
from pathlib import Path

from ..core.errors import TranscodeError

log = logging.getLogger(__name__)

# Fréquence de décodage. Identique à celle qu'utilisait `librosa.load` ici, pour
# que la forme d'onde affichée reste la même qu'avant le changement de moteur.
PEAKS_SAMPLE_RATE = 22050

# Nombre de points demandé par le front. Partagé avec la route et avec la
# génération à l'import, pour que le fichier produit d'avance soit exactement
# celui qui sera réclamé — sinon on paie le calcul deux fois.
DEFAULT_PEAKS_SAMPLES = 800

_INT16_FULL_SCALE = 32768.0


def extract_peaks(wav_path: Path, samples: int = 1000) -> list[float]:
    """Réduit un fichier audio à `samples` amplitudes maximales, entre 0 et 1.

    Args:
        wav_path: fichier audio source (tout format lisible par ffmpeg).
        samples: nombre de points voulus dans l'enveloppe.

    Raises:
        ValueError: si `samples` n'est pas strictement positif.
        TranscodeError: si ffmpeg ne parvient pas à décoder le fichier.
    """
    if samples <= 0:
        raise ValueError(f"samples doit être strictement positif, reçu {samples}")

    log.info("Extraction des peaks (%d points) pour %s", samples, wav_path.name)

    result = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-i", str(wav_path),
            "-f", "s16le",          # PCM 16 bits brut sur stdout
            "-acodec", "pcm_s16le",
            "-ac", "1",             # mixdown mono : une enveloppe, pas deux
            "-ar", str(PEAKS_SAMPLE_RATE),
            "-",
        ],
        capture_output=True, check=False,
    )
    if result.returncode != 0:
        raise TranscodeError(
            f"ffmpeg n'a pas pu décoder {wav_path.name} : "
            f"{result.stderr.decode(errors='replace')[:500]}"
        )

    pcm = array("h")
    # Un échantillon fait 2 octets : une longueur impaire signalerait un flux
    # tronqué, que `frombytes` refuserait. On coupe l'octet orphelin.
    payload = result.stdout
    pcm.frombytes(payload[: len(payload) - len(payload) % pcm.itemsize])

    return _envelope(pcm, samples)


def _envelope(pcm: array, samples: int) -> list[float]:
    """Découpe `pcm` en `samples` tranches et retourne le maximum de chacune.

    Les tranches sont calculées en virgule flottante puis arrondies, sinon
    l'erreur d'arrondi s'accumule et la dernière tranche avale tout le reste.
    """
    if len(pcm) == 0:
        return [0.0] * samples

    step = len(pcm) / samples
    peaks: list[float] = []
    for i in range(samples):
        start = int(i * step)
        end = int((i + 1) * step) if i < samples - 1 else len(pcm)
        chunk = pcm[start:end] if end > start else pcm[start : start + 1]
        peaks.append(max(abs(v) for v in chunk) / _INT16_FULL_SCALE)

    return peaks
