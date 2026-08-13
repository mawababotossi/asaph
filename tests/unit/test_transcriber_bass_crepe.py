"""Tests de la transcription de basse via `crepe_notes`.

`_notes_from_midi` est du pur `pretty_midi` : testé pour de vrai, sans
mocking, contre un `.mid` synthétique construit avec la même bibliothèque.
`_confiances_des_notes` est pure — des listes en entrée, des listes en
sortie — et se teste donc sans la pile CREPE : c'est précisément pour cela
qu'elle est séparée de `_run_crepe_notes`. Le
contrat "ne lève jamais" de `transcribe_bass_crepe` est testé en simulant
l'absence des modules (`capabilities.CREPE_BASS_MODULES` monkeypatché), pas en
faisant tourner CREPE/madmom pour de vrai — trop lourd, et non déterministe.

Un seul test fait tourner la pile complète, et seulement si elle est
installée (`pytest.mark.skipif`) : il vérifie l'absence d'exception et la
forme du retour, jamais la précision de hauteur/timing — contrairement à
`pyin`, le comportement de CREPE sur un signal de synthèse court n'a pas été
validé. La tenue sur un stem réel ne se juge qu'à l'oreille, comme documenté
dans `docs/transcription.md`.
"""

from __future__ import annotations

from importlib.util import find_spec
from pathlib import Path

import pretty_midi
import pytest

from asaph.core import capabilities
from asaph.transcriber_bass_crepe import (
    _confiances_des_notes,
    _notes_from_midi,
    transcribe_bass_crepe,
)

pytestmark = pytest.mark.unit

ABSENT = "module_absent_dbdb1e33"


@pytest.fixture
def sans_moteur_crepe_bass(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(capabilities, "CREPE_BASS_MODULES", (ABSENT,))


def _midi_synthetique(chemin: Path, notes: list[tuple[float, float, int, int]]) -> None:
    """Écrit un `.mid` mono-piste avec les notes `(start, end, pitch, velocity)`."""
    midi = pretty_midi.PrettyMIDI()
    instrument = pretty_midi.Instrument(program=33)
    for start, end, pitch, velocity in notes:
        instrument.notes.append(
            pretty_midi.Note(start=start, end=end, pitch=pitch, velocity=velocity)
        )
    midi.instruments.append(instrument)
    midi.write(str(chemin))


class TestNotesFromMidi:
    def test_extrait_instant_duree_midi_velocite(self, temp_dir: Path) -> None:
        chemin = temp_dir / "bass.mid"
        _midi_synthetique(chemin, [(0.5, 1.2, 36, 90), (2.0, 2.4, 38, 60)])

        notes = _notes_from_midi(chemin)

        assert len(notes) == 2
        instant, duree, midi_note, velocite = notes[0]
        assert instant == pytest.approx(0.5, abs=1e-3)
        assert duree == pytest.approx(0.7, abs=1e-3)
        assert midi_note == 36
        assert velocite == 90

    def test_trie_par_instant(self, temp_dir: Path) -> None:
        chemin = temp_dir / "bass.mid"
        _midi_synthetique(chemin, [(3.0, 3.5, 40, 80), (0.2, 0.6, 36, 70)])

        notes = _notes_from_midi(chemin)

        assert [n[0] for n in notes] == sorted(n[0] for n in notes)

    def test_fichier_sans_notes(self, temp_dir: Path) -> None:
        chemin = temp_dir / "vide.mid"
        _midi_synthetique(chemin, [])

        assert _notes_from_midi(chemin) == []


class TestConfiancesDesNotes:
    """La confiance d'une note est la moyenne de la confiance CREPE sur son
    empan, à raison d'une trame toutes les 10 ms.

    C'est le signal que `process()` consommait puis jetait : il dit ce que le
    contour de hauteur valait pendant la note, donc à quel point la note
    mérite d'être crue. Tout se teste ici en pur — des listes, pas la pile.
    """

    def test_moyenne_sur_lempan_de_la_note(self) -> None:
        # Une note de 50 ms à l'instant 0 couvre les trames 0 à 4 : sa
        # confiance est la moyenne de ces cinq trames, pas celle du chant.
        conf = [0.1, 0.2, 0.3, 0.4, 0.5, 0.9, 0.9, 0.9]

        notes = _confiances_des_notes([[0.0, 0.05, 36, 90]], conf)

        assert notes == [[0.0, 0.05, 36, 90, 0.3]]

    def test_une_note_plus_courte_quune_trame_prend_celle_de_son_instant(
        self,
    ) -> None:
        # L'empan `[instant, instant + durée[` est vide : la note existe
        # pourtant, et la trame de son instant est ce qu'on sait d'elle.
        conf = [0.1, 0.2, 0.9, 0.4]

        notes = _confiances_des_notes([[0.02, 0.001, 36, 90]], conf)

        assert notes == [[0.02, 0.001, 36, 90, 0.9]]

    def test_une_note_au_dela_du_contour_prend_la_derniere_trame(self) -> None:
        # crepe_notes peut dater une note une trame après la fin du contour
        # (arrondis de part et d'autre) : borner vaut mieux que lever, et la
        # dernière trame est la moins mauvaise estimation qui reste.
        conf = [0.5, 0.5, 0.5, 0.8]

        notes = _confiances_des_notes([[1.0, 0.2, 36, 90]], conf)

        assert notes == [[1.0, 0.2, 36, 90, 0.8]]

    def test_un_empan_qui_deborde_est_tronque_au_contour(self) -> None:
        # La note commence dans le contour et finit après lui : la moyenne se
        # prend sur ce qui existe, les trames 2 et 3.
        conf = [0.1, 0.1, 0.6, 0.8]

        notes = _confiances_des_notes([[0.02, 0.5, 36, 90]], conf)

        assert notes == [[0.02, 0.5, 36, 90, 0.7]]

    def test_un_contour_vide_laisse_les_notes_intactes(self) -> None:
        # Pas de confiance vaut mieux qu'une confiance inventée : les notes
        # ressortent à quatre éléments, comme la voie pyin les rend.
        notes = [[0.5, 1.2, 36, 90], [2.0, 0.4, 38, 60]]

        assert _confiances_des_notes(notes, []) == notes
        assert all(len(n) == 4 for n in _confiances_des_notes(notes, []))

    def test_arrondie_au_grain_du_json(self) -> None:
        # Deux décimales, le grain du JSON stocké : 1/3 devient 0,33.
        conf = [0.0, 0.5, 0.5]

        notes = _confiances_des_notes([[0.0, 0.03, 36, 90]], conf)

        assert notes[0][4] == 0.33

    def test_accepte_un_ndarray_sans_le_demander(self) -> None:
        # `run_pitch_tracker` rend du numpy ; la fonction n'en dépend pas —
        # seule l'indexation est utilisée, et les deux formes la parlent.
        import numpy as np

        conf = np.array([0.2, 0.4, 0.6, 0.8])

        notes = _confiances_des_notes([[0.0, 0.02, 36, 90]], conf)

        assert notes == [[0.0, 0.02, 36, 90, 0.3]]


class TestTranscribeBassCrepeContrat:
    def test_ne_leve_jamais_sans_moteur(
        self, sans_moteur_crepe_bass: None, temp_dir: Path
    ) -> None:
        source = temp_dir / "bass.wav"
        source.write_bytes(b"pas un vrai wav")

        assert transcribe_bass_crepe(source) == {"notes": []}


@pytest.mark.skipif(
    find_spec("crepe_notes") is None or find_spec("madmom") is None,
    reason="crepe_notes/madmom non installés (extra bass_crepe absent)",
)
class TestTranscribeBassCrepeReel:
    def test_ne_leve_pas_sur_un_wav_synthetique(self, temp_dir: Path) -> None:
        import wave

        import numpy as np

        chemin = temp_dir / "bass.wav"
        sr = 22050
        duree = 2.0
        t = np.linspace(0, duree, int(sr * duree), endpoint=False)
        signal = 0.5 * np.sin(2 * np.pi * 55 * t)
        pcm = (signal * 32767).astype(np.int16)
        with wave.open(str(chemin), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(sr)
            f.writeframes(pcm.tobytes())

        resultat = transcribe_bass_crepe(chemin)

        assert "notes" in resultat
        for instant, duree_note, midi_note, velocite, confiance in resultat["notes"]:
            assert instant >= 0
            assert duree_note > 0
            assert 0 <= midi_note <= 127
            assert 0 <= velocite <= 127
            assert 0.0 <= confiance <= 1.0
