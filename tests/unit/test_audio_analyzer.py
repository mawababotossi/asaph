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

from asaph.audio_analyzer import (
    _detect_downbeat_phase,
    detect_beatgrid,
    detect_chords,
    detect_stem_activity,
)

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


#: Fréquence (Hz) de la fondamentale de chaque triade, octave 3-4.
_FREQUENCE_ACCORD = {
    "C": 261.63, "G": 392.00, "D": 293.66, "A": 220.00,
    "Em": 164.81, "Am": 220.00, "Fm": 174.61,
}
_TIERCE_MAJEURE, _TIERCE_MINEURE, _QUINTE = 4, 3, 7


def _triade_wav(path: Path, progression: list[tuple[str, float]], sr: int = SR) -> Path:
    """Écrit une suite d'accords tenus, chacun une triade de sinusoïdes.

    `progression` : `[(label, durée), ...]`. Un label finissant par `m` est
    mineur, sinon majeur — même convention que `_LABELS_ACCORDS`.
    """
    import numpy as np

    segments = []
    for label, duree in progression:
        mineur = label.endswith("m")
        fondamentale = _FREQUENCE_ACCORD[label]
        tierce = _TIERCE_MINEURE if mineur else _TIERCE_MAJEURE
        t = np.linspace(0, duree, int(duree * sr), endpoint=False)
        triade = sum(
            np.sin(2 * np.pi * fondamentale * (2 ** (demi_tons / 12)) * t)
            for demi_tons in (0, tierce, _QUINTE)
        )
        segments.append(triade)

    signal = np.concatenate(segments)
    signal /= max(float(np.abs(signal).max()), 1e-9)
    pcm = (signal * 0.8 * 32767).astype(np.int16)

    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes(pcm.tobytes())
    return path


class TestDetectChords:
    def test_retrouve_deux_accords_tenus(self, temp_dir: Path) -> None:
        piste = _triade_wav(temp_dir / "accords.wav", [("C", 2.0), ("G", 2.0)])
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]

        resultat = detect_chords([piste], beats)

        labels = [c[2] for c in resultat["chords"]]
        assert "C" in labels
        assert "G" in labels
        # Le premier accord détecté couvre le début, C ; le dernier couvre G.
        assert resultat["chords"][0][2] == "C"
        assert resultat["chords"][-1][2] == "G"

    def test_distingue_majeur_et_mineur(self, temp_dir: Path) -> None:
        piste = _triade_wav(temp_dir / "accords.wav", [("C", 2.0), ("Am", 2.0)])
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]

        resultat = detect_chords([piste], beats)

        labels = {c[2] for c in resultat["chords"]}
        assert "C" in labels
        assert "Am" in labels

    def test_somme_plusieurs_stems(self, temp_dir: Path) -> None:
        """Deux stems silencieux + un stem porteur d'accord donnent le même
        résultat que le stem seul — la somme ne doit rien casser."""
        piste = _triade_wav(temp_dir / "accords.wav", [("C", 2.0)])
        beats = [0.0, 0.5, 1.0, 1.5, 2.0]

        import numpy as np

        silence = temp_dir / "silence.wav"
        with wave.open(str(silence), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(np.zeros(int(2.0 * SR), dtype=np.int16).tobytes())

        resultat = detect_chords([piste, silence, silence], beats)

        assert resultat["chords"][0][2] == "C"

    def test_grille_trop_courte_ne_leve_pas(self, temp_dir: Path) -> None:
        piste = _triade_wav(temp_dir / "accords.wav", [("C", 1.0)])

        assert detect_chords([piste], [0.5]) == {"chords": []}

    def test_un_fichier_illisible_ne_leve_pas(self, temp_dir: Path) -> None:
        vide = temp_dir / "pas-un-wav.wav"
        vide.write_bytes(b"ceci n'est pas de l'audio")

        assert detect_chords([vide], [0.0, 0.5, 1.0]) == {"chords": []}


class TestDetectStemActivity:
    """Où un stem joue vraiment, et où il se tait.

    Sur du vrai matériel, la séparation est franche — quarante décibels entre
    un bassiste qui joue et un bassiste qui attend — d'où un seuil qui peut se
    poser sans être un pari, contrairement à ceux qu'on a essayés pour
    déclencher le filet automatiquement.
    """

    def _moitie_muette(self, path: Path, *, joue_dabord: bool) -> Path:
        import numpy as np

        t = np.linspace(0, 2.0, int(2.0 * SR), endpoint=False)
        sonore = (np.sin(2 * np.pi * 110.0 * t) * 0.8 * 32767).astype(np.int16)
        muet = np.zeros(int(2.0 * SR), dtype=np.int16)
        morceaux = [sonore, muet] if joue_dabord else [muet, sonore]

        with wave.open(str(path), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(np.concatenate(morceaux).tobytes())
        return path

    def test_retrouve_la_moitie_jouee(self, temp_dir: Path) -> None:
        piste = self._moitie_muette(temp_dir / "basse.wav", joue_dabord=True)
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]

        actifs = detect_stem_activity(piste, beats)["active"]

        assert actifs, "la moitié jouée doit ressortir"
        assert max(fin for _, fin in actifs) <= 2.0
        assert min(debut for debut, _ in actifs) == 0.0

    def test_une_intro_muette_n_est_pas_active(self, temp_dir: Path) -> None:
        """Le cas qui a motivé cette fonction : le groupe joue, pas le bassiste."""
        piste = self._moitie_muette(temp_dir / "basse.wav", joue_dabord=False)
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]

        actifs = detect_stem_activity(piste, beats)["active"]

        assert actifs
        assert min(debut for debut, _ in actifs) >= 2.0

    def test_les_intervalles_contigus_sont_fusionnes(self, temp_dir: Path) -> None:
        piste = self._moitie_muette(temp_dir / "basse.wav", joue_dabord=True)
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]

        actifs = detect_stem_activity(piste, beats)["active"]

        assert len(actifs) == 1, f"quatre temps joués d'affilée, un seul intervalle : {actifs}"

    def test_grille_trop_courte_ne_leve_pas(self, temp_dir: Path) -> None:
        piste = self._moitie_muette(temp_dir / "basse.wav", joue_dabord=True)

        assert detect_stem_activity(piste, [0.5]) == {"active": []}

    def test_un_fichier_illisible_ne_leve_pas(self, temp_dir: Path) -> None:
        casse = temp_dir / "pas-un-wav.wav"
        casse.write_bytes(b"ceci n'est pas de l'audio")

        assert detect_stem_activity(casse, [0.0, 0.5, 1.0]) == {"active": []}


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
