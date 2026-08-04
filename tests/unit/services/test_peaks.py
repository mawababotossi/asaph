"""Tests de l'extraction d'enveloppe (forme d'onde).

Ces valeurs pilotent l'affichage de la forme d'onde, qui doit fonctionner sur
une installation dépourvue du moteur de séparation. On teste donc contre de
vrais fichiers décodés par ffmpeg, sans librosa nulle part.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from asaph.core.errors import TranscodeError
from asaph.services.peaks import extract_peaks

pytestmark = [
    pytest.mark.unit,
    pytest.mark.skipif(
        shutil.which("ffmpeg") is None, reason="ffmpeg est requis pour décoder"
    ),
]


def _synthesize(
    path: Path, source: str, duration: float = 2.0, gain: float = 1.0
) -> Path:
    """Génère un WAV via un filtre lavfi — aucun binaire versionné."""
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", f"{source}:duration={duration}",
            "-filter:a", f"volume={gain}",
            "-ac", "2", "-ar", "44100",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


@pytest.fixture
def tone(tmp_path: Path) -> Path:
    """Sinusoïde 440 Hz à pleine échelle."""
    return _synthesize(tmp_path / "tone.wav", "sine=frequency=440")


@pytest.fixture
def silence(tmp_path: Path) -> Path:
    return _synthesize(tmp_path / "silence.wav", "anullsrc=r=44100:cl=stereo")


def test_retourne_exactement_le_nombre_de_points_demande(tone: Path) -> None:
    assert len(extract_peaks(tone, samples=800)) == 800
    assert len(extract_peaks(tone, samples=37)) == 37


def test_une_amplitude_constante_donne_une_enveloppe_plate(tone: Path) -> None:
    """440 Hz à 22 050 Hz : chaque tranche couvre des dizaines de périodes.

    Le maximum local vaut donc partout le maximum global, et la forme d'onde
    affichée est un rectangle plein — ce qu'on attend d'un signal continu.
    """
    peaks = extract_peaks(tone, samples=200)

    assert all(0.0 < p <= 1.0 for p in peaks)
    assert max(peaks) - min(peaks) < 0.01


def test_l_enveloppe_est_proportionnelle_au_niveau(tmp_path: Path) -> None:
    """Diviser le signal par deux doit diviser l'enveloppe par deux.

    C'est la propriété qui rend la forme d'onde lisible : les nuances d'un
    chant se voient parce que les hauteurs sont comparables entre elles.
    """
    fort = _synthesize(tmp_path / "fort.wav", "sine=frequency=440")
    faible = _synthesize(tmp_path / "faible.wav", "sine=frequency=440", gain=0.5)

    hauts = extract_peaks(fort, samples=100)
    bas = extract_peaks(faible, samples=100)

    assert max(bas) == pytest.approx(max(hauts) / 2, rel=0.02)


def test_le_silence_donne_une_enveloppe_plate(silence: Path) -> None:
    assert extract_peaks(silence, samples=50) == [0.0] * 50


def test_plus_de_points_que_d_echantillons_reste_defini(tmp_path: Path) -> None:
    """Un fichier très court ne doit ni planter ni renvoyer de tranche vide.

    Cas réel : une pastille sonore de quelques centièmes de seconde demandée
    avec la résolution par défaut de l'interface.
    """
    court = _synthesize(tmp_path / "court.wav", "sine=frequency=440", duration=0.01)

    peaks = extract_peaks(court, samples=1000)

    assert len(peaks) == 1000
    assert all(isinstance(p, float) for p in peaks)


def test_refuse_un_nombre_de_points_absurde(tone: Path) -> None:
    with pytest.raises(ValueError, match="strictement positif"):
        extract_peaks(tone, samples=0)


def test_un_fichier_illisible_leve_plutot_que_de_mentir(tmp_path: Path) -> None:
    """Une enveloppe plate ferait croire à un chant silencieux.

    L'échec doit remonter : c'est la différence entre « ce stem est vide » et
    « ce stem est corrompu ».
    """
    bidon = tmp_path / "pas-de-l-audio.wav"
    bidon.write_text("ceci n'est pas un WAV")

    with pytest.raises(TranscodeError):
        extract_peaks(bidon, samples=100)
