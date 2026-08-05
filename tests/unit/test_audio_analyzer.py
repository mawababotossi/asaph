"""Tests de la détection de grille rythmique.

Le matériau est un métronome de synthèse, pas un extrait musical : c'est le
seul moyen de connaître la bonne réponse à l'avance. Un clic tous les
`60 / bpm` secondes, accentué une fois par mesure — exactement ce que la
détection prétend retrouver.

Ces tests portent donc sur la mécanique (tempo médian, phase du temps fort,
repli en cas d'échec), pas sur la robustesse au worship rubato, qui ne se juge
qu'à l'oreille et pour laquelle la parade est la correction manuelle.
"""

from __future__ import annotations

import itertools
import wave
from pathlib import Path

import pytest

from asaph.audio_analyzer import _detect_downbeat_phase, detect_beatgrid

pytestmark = pytest.mark.unit

SR = 22050


def _click_track(
    path: Path,
    *,
    bpm: float,
    beats: int,
    metrique: int = 4,
    phase: int = 0,
    accent: float = 4.0,
) -> Path:
    """Écrit un métronome WAV mono, temps forts accentués."""
    import numpy as np

    intervalle = 60.0 / bpm
    duree = intervalle * (beats + 1)
    signal = np.zeros(int(duree * SR), dtype=np.float32)

    # Un clic = une salve courte de bruit, enveloppe décroissante. Plus riche
    # spectralement qu'une sinusoïde, donc mieux vu par `onset_strength`.
    rng = np.random.default_rng(0)
    longueur = int(0.01 * SR)
    salve = rng.standard_normal(longueur).astype(np.float32)
    salve *= np.exp(-np.linspace(0, 8, longueur, dtype=np.float32))

    for i in range(beats):
        debut = int(i * intervalle * SR)
        gain = accent if (i - phase) % metrique == 0 else 1.0
        signal[debut : debut + longueur] += salve * gain

    signal /= max(float(np.abs(signal).max()), 1e-9)
    pcm = (signal * 0.8 * 32767).astype(np.int16)

    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    return path


class TestDetectBeatgrid:
    def test_retrouve_le_tempo_d_un_metronome(self, temp_dir: Path) -> None:
        piste = _click_track(temp_dir / "click.wav", bpm=120, beats=64)

        grille = detect_beatgrid(piste)

        assert grille["bpm"] == pytest.approx(120, abs=2)
        assert grille["source"] == "auto"

    def test_les_temps_sont_regulierement_espaces(self, temp_dir: Path) -> None:
        piste = _click_track(temp_dir / "click.wav", bpm=90, beats=48)

        beats = detect_beatgrid(piste)["beats"]

        assert len(beats) >= 40
        ecarts = [b - a for a, b in itertools.pairwise(beats)]
        attendu = 60 / 90
        # 30 ms de tolérance : la résolution d'une trame librosa à 22 050 Hz
        # vaut déjà 23 ms, un temps ne peut pas être plus précis que ça.
        assert all(abs(e - attendu) < 0.03 for e in ecarts)

    def test_les_temps_forts_sont_un_sous_ensemble_des_temps(self, temp_dir: Path) -> None:
        piste = _click_track(temp_dir / "click.wav", bpm=100, beats=48)

        grille = detect_beatgrid(piste)

        assert set(grille["downbeats"]) <= set(grille["beats"])
        assert len(grille["downbeats"]) >= 1

    def test_un_metronome_en_quatre_temps_donne_une_mesure_sur_quatre(
        self, temp_dir: Path
    ) -> None:
        piste = _click_track(temp_dir / "click.wav", bpm=120, beats=64, metrique=4)

        grille = detect_beatgrid(piste)

        assert grille["time_signature"] == 4
        # Un temps fort tous les quatre temps, à un temps près sur les bords.
        assert abs(len(grille["downbeats"]) - len(grille["beats"]) / 4) <= 1

    def test_un_fichier_illisible_ne_leve_pas(self, temp_dir: Path) -> None:
        vide = temp_dir / "pas-un-wav.wav"
        vide.write_bytes(b"ceci n'est pas de l'audio")

        grille = detect_beatgrid(vide)

        assert grille == {
            "bpm": 0.0,
            "time_signature": 4,
            "beats": [],
            "downbeats": [],
            "source": "auto",
        }


class TestDetectDownbeatPhase:
    """La phase du temps fort, sur des énergies fabriquées à la main.

    `_detect_downbeat_phase` reçoit l'enveloppe d'attaque et les trames des
    temps ; en lui donnant une enveloppe dont on connaît les accents, on teste
    le choix de métrique et de phase sans passer par la détection de tempo.
    """

    @staticmethod
    def _enveloppe(accents: list[float]):
        import numpy as np

        # Une trame par temps : les temps tombent sur les indices 0, 1, 2, ...
        return np.array(accents, dtype=float), np.arange(len(accents))

    def test_trouve_la_phase_d_un_quatre_temps_decale(self) -> None:
        # Accent sur le troisième temps de chaque groupe de quatre.
        force, frames = self._enveloppe([1, 1, 4, 1] * 8)

        metrique, phase = _detect_downbeat_phase(force, frames)

        assert (metrique, phase) == (4, 2)

    def test_reconnait_un_trois_temps_franc(self) -> None:
        force, frames = self._enveloppe([6, 1, 1] * 12)

        metrique, phase = _detect_downbeat_phase(force, frames)

        assert (metrique, phase) == (3, 0)

    def test_retombe_sur_quatre_temps_sans_energie(self) -> None:
        force, frames = self._enveloppe([0] * 16)

        assert _detect_downbeat_phase(force, frames) == (4, 0)

    def test_retombe_sur_quatre_temps_sur_une_grille_trop_courte(self) -> None:
        # Moins de deux mesures : aucune métrique n'est départageable.
        force, frames = self._enveloppe([3, 1, 1])

        assert _detect_downbeat_phase(force, frames) == (4, 0)
