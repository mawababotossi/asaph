"""Tests de la transcription de batterie.

Le matériau est une batterie de synthèse, pas un extrait de disque : c'est le
seul moyen de connaître la bonne réponse à l'avance. Trois pièces aux timbres
franchement distincts — une grosse caisse qui glisse de 120 à 45 Hz, une caisse
claire de bruit filtré, une charleston brève et aiguë — placées à des instants
que le test connaît puisqu'il les a écrits.

**La transcription ne rend pas de caisse claire, et ces tests l'exigent.** Toute
frappe du bas du spectre sort en grosse caisse. Ce n'est pas une lacune que ces
tests toléreraient en attendant mieux : c'est le contrat, et le renverser
demanderait une mesure sur stem réel, pas un test de plus sur du synthétique.
Cinq façons de séparer les deux pièces ont été essayées ; toutes atteignent F1
1,00 **ici** et échouent différemment sur chaque vrai stem. Voir la docstring de
`transcribe_drums`.

Ce que ces tests prouvent donc : que chaque frappe est rendue **une fois** et à
son instant, qu'aucune pièce fantôme n'apparaît, et qu'aucun chemin d'échec ne
lève. Ce qu'ils ne prouvent pas — et ne peuvent pas prouver : la tenue sur un
stem séparé réel. Cela ne se juge qu'à l'oreille.

**Deux motifs, et le second existe pour une raison précise.** Le premier place
une charleston sur chaque croche, donc sur chaque caisse claire : les deux
populations d'attaques du médium y ont exactement le même contenu au même
instant, et *aucun* réglage du médium ne peut y être validé. Ce motif-là a
certifié à F1 1,00 une règle qui, mesurée ensuite sur un vrai stem, rendait
vingt-cinq caisses claires pour trois mille grosses caisses — un test qui ne
peut pas distinguer ce qu'il teste ne le teste pas, il le certifie. Le second
motif fait jouer la charleston sur les seuls contretemps, et ajoute un tom :
chaque frappe du bas y est isolée, donc comptable une à une.
"""

from __future__ import annotations

import itertools
import statistics
import wave
from pathlib import Path

import pytest

from asaph.transcriber import (
    _BASSE_CALAGE,
    _BASSE_ESPACEMENT_NOTES,
    _BASSE_HOP,
    DRUM_PIECES,
    bass_notes_from_chords,
    grid_confidence,
    transcribe_bass,
    transcribe_drums,
)

pytestmark = pytest.mark.unit

SR = 22050

#: Durée d'une trame d'analyse de la basse, en secondes (11,6 ms).
_TRAME_BASSE = _BASSE_HOP / SR

#: Tolérance de placement, en secondes. Deux frappes séparées de moins de
#: 35 ms ne s'entendent plus comme deux frappes ; c'est donc la limite au-delà
#: de laquelle une frappe est ailleurs, et non simplement imprécise.
TOLERANCE = 0.035


def _kick(np, duree: float = 0.25):
    """Une sinusoïde qui descend de 120 à 45 Hz, amortie. Toute l'énergie en bas."""
    n = int(duree * SR)
    t = np.arange(n) / SR
    f = np.linspace(120.0, 45.0, n)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 18)


def _snare(np, duree: float = 0.18):
    """Du bruit large et un corps à 190 Hz : un bruit, pas une note."""
    n = int(duree * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(0)
    bruit = rng.standard_normal(n) * np.exp(-t * 25)
    corps = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30) * 0.5
    return (bruit * 0.6 + corps) * 0.8


def _hihat(np, duree: float = 0.06):
    """Du bruit dérivé — donc pentu vers l'aigu — et très court."""
    n = int(duree * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(1)
    bruit = rng.standard_normal(n) * np.exp(-t * 90)
    return np.diff(np.concatenate([[0.0], bruit])) * 0.5


def _batterie(
    path: Path, *, bpm: float = 120.0, mesures: int = 10, depart: float = 0.1
) -> tuple[Path, dict[str, list[float]]]:
    """Écrit un motif rock élémentaire et rend les instants qu'il contient.

    Grosse caisse sur 1 et 3, caisse claire sur 2 et 4, charleston aux croches
    — le motif que tout batteur joue en premier, et celui dont la transcription
    doit venir à bout avant qu'on parle du reste.

    `depart` décale l'ensemble de cent millisecondes. Ce n'est pas une
    coquetterie : une attaque posée à l'échantillon zéro n'a pas de passé, donc
    aucune variation spectrale à détecter, et rien ne peut la voir. Cent
    millisecondes tombent en revanche dans la fenêtre où la détection manquait
    ses frappes avant qu'on rembourre les enveloppes — c'est donc exactement là
    qu'il faut mettre la première.
    """
    import numpy as np

    temps = 60.0 / bpm
    duree = depart + mesures * 4 * temps + 1.0
    signal = np.zeros(int(duree * SR))

    attendus: dict[str, list[float]] = {"kick": [], "snare": [], "hihat": []}
    for mesure in range(mesures):
        base = depart + mesure * 4 * temps
        attendus["kick"] += [base, base + 2 * temps]
        attendus["snare"] += [base + temps, base + 3 * temps]
        attendus["hihat"] += [base + i * temps / 2 for i in range(8)]

    for nom, echantillon in (
        ("kick", _kick(np)), ("snare", _snare(np)), ("hihat", _hihat(np))
    ):
        for instant in attendus[nom]:
            debut = int(instant * SR)
            fin = min(debut + len(echantillon), len(signal))
            signal[debut:fin] += echantillon[: fin - debut]

    signal /= max(float(np.abs(signal).max()), 1e-9) * 1.1
    pcm = (signal * 32767).astype(np.int16)

    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    return path, attendus


def _tom(np, duree: float = 0.30):
    """Une note grave et propre : 150 Hz qui descend vers 110, sans timbre.

    L'extinction finale n'est pas un raffinement. Amorti à `exp(-t * 9)`, le tom
    vaut encore 7 % de son amplitude au bout de ses 300 ms — le couper là fait
    une discontinuité, donc un clic, que la détection repère très correctement
    comme une frappe. Le motif fabriquait ainsi deux frappes qu'il ne comptait
    pas parmi ses attendus. Les deux autres pièces sont assez amorties pour ne
    pas avoir le problème.
    """
    n = int(duree * SR)
    t = np.arange(n) / SR
    f = np.linspace(150.0, 110.0, n)
    son = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)

    fondu = max(1, int(0.020 * SR))
    son[-fondu:] *= np.linspace(1.0, 0.0, fondu) ** 2
    return son


def _batterie_disjointe(
    path: Path, *, bpm: float = 120.0, mesures: int = 12, depart: float = 0.1
) -> tuple[Path, dict[str, list[float]]]:
    """Même batterie, mais la charleston ne double jamais la caisse claire.

    Elle ne joue que les contretemps. Toute attaque du médium est donc soit une
    caisse claire seule, soit un tom seul, soit la fuite d'une grosse caisse —
    trois populations qu'on peut enfin mesurer séparément. Un tom toutes les
    quatre mesures, pour que la limite connue de la classification soit visible
    dans un test plutôt que seulement écrite dans une docstring.
    """
    import numpy as np

    temps = 60.0 / bpm
    duree = depart + mesures * 4 * temps + 1.5
    signal = np.zeros(int(duree * SR))

    attendus: dict[str, list[float]] = {"kick": [], "snare": [], "hihat": [], "tom": []}
    for mesure in range(mesures):
        base = depart + mesure * 4 * temps
        attendus["kick"] += [base, base + 2 * temps]
        attendus["snare"] += [base + temps, base + 3 * temps]
        attendus["hihat"] += [base + (i + 0.5) * temps for i in range(4)]
        if mesure % 4 == 3:
            attendus["tom"] += [base + 3.5 * temps]

    echantillons = {
        "kick": _kick(np), "snare": _snare(np),
        "hihat": _hihat(np), "tom": _tom(np),
    }
    for nom, instants in attendus.items():
        echantillon = echantillons[nom]
        for instant in instants:
            debut = int(instant * SR)
            fin = min(debut + len(echantillon), len(signal))
            signal[debut:fin] += echantillon[: fin - debut]

    signal /= max(float(np.abs(signal).max()), 1e-9) * 1.1
    pcm = (signal * 32767).astype(np.int16)

    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    return path, attendus


def _instants(hits: list, piece: str) -> list[float]:
    rang = DRUM_PIECES.index(piece)
    return [h[0] for h in hits if h[1] == rang]


def _f1(detectes: list[float], attendus: list[float]) -> float:
    """F1 sur l'appariement d'instants, à `TOLERANCE` près."""
    if not detectes or not attendus:
        return 0.0
    justes = sum(1 for a in attendus if any(abs(a - d) <= TOLERANCE for d in detectes))
    precision = justes / len(detectes)
    rappel = justes / len(attendus)
    if precision + rappel == 0:
        return 0.0
    return 2 * precision * rappel / (precision + rappel)


#: Les pièces que la transcription rend. Les autres restent dans `DRUM_PIECES`
#: — l'index fait partie du format stocké — mais rien ne les émet.
RENDUES = ("kick", "hihat")


class TestTranscribeDrums:
    def test_aucune_frappe_du_motif_n_est_perdue(self, temp_dir: Path) -> None:
        """Chaque instant écrit dans le motif se retrouve, quel que soit son nom.

        C'est la promesse minimale, et la seule qui compte pour l'oreille : ce
        que le batteur a joué s'entend au moment où il l'a joué.
        """
        piste, attendus = _batterie(temp_dir / "drums.wav")

        instants = [h[0] for h in transcribe_drums(piste)["hits"]]

        for piece, voulus in attendus.items():
            manquants = [
                a for a in voulus if not any(abs(a - t) <= TOLERANCE for t in instants)
            ]
            assert not manquants, f"{piece} : {len(manquants)} frappes perdues"

    def test_la_charleston_ressort_sous_son_nom(self, temp_dir: Path) -> None:
        piste, attendus = _batterie(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        assert _f1(_instants(hits, "hihat"), attendus["hihat"]) >= 0.95

    def test_le_bas_du_spectre_sort_en_grosse_caisse(self, temp_dir: Path) -> None:
        """Contrat assumé : ni caisse claire ni tom ne sont jamais rendus.

        Les deux pièces graves du motif — grosse caisse et caisse claire —
        sortent sous le même nom. Une caisse claire posée au mauvais endroit
        s'entend immédiatement ; une caisse claire absente s'oublie.
        """
        piste, attendus = _batterie(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        assert _instants(hits, "snare") == []
        graves = sorted(attendus["kick"] + attendus["snare"])
        assert _f1(_instants(hits, "kick"), graves) >= 0.95

    def test_ne_rend_aucune_piece_fantome(self, temp_dir: Path) -> None:
        """Un motif à trois pièces n'en rend pas cinq.

        C'est la vraie difficulté de l'exercice. Une caisse claire fait vibrer
        le grave, une grosse caisse fait vibrer le médium, et sans rejet chaque
        frappe ressortirait deux ou trois fois sous des noms différents.
        """
        piste, _ = _batterie(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        rendues = {DRUM_PIECES[h[1]] for h in hits}
        assert rendues <= set(RENDUES)
        assert _instants(hits, "crash") == []

    def test_place_les_frappes_a_la_dizaine_de_millisecondes(
        self, temp_dir: Path
    ) -> None:
        """Le placement est tout : c'est lui qui fait reconnaître un morceau."""
        piste, attendus = _batterie(temp_dir / "drums.wav")
        tous = sorted(itertools.chain.from_iterable(attendus.values()))

        hits = transcribe_drums(piste)["hits"]

        ecarts = [min(abs(h[0] - a) for a in tous) for h in hits]
        assert statistics.median(ecarts) < 0.015

    def test_les_velocites_tiennent_dans_la_plage_midi(self, temp_dir: Path) -> None:
        piste, _ = _batterie(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        assert hits
        assert all(1 <= h[2] <= 127 for h in hits)

    def test_les_frappes_sont_ordonnees(self, temp_dir: Path) -> None:
        """Le client programme au fil du temps : il ne doit pas avoir à trier."""
        piste, _ = _batterie(temp_dir / "drums.wav")

        instants = [h[0] for h in transcribe_drums(piste)["hits"]]

        assert instants == sorted(instants)

    def test_un_fichier_illisible_rend_un_resultat_vide(self, temp_dir: Path) -> None:
        faux = temp_dir / "pas-du-son.wav"
        faux.write_text("ceci n'est pas un fichier audio")

        resultat = transcribe_drums(faux)

        assert resultat["hits"] == []
        assert resultat["pieces"] == list(DRUM_PIECES)

    def test_un_fichier_absent_rend_un_resultat_vide(self, temp_dir: Path) -> None:
        assert transcribe_drums(temp_dir / "nulle-part.wav")["hits"] == []

    def test_le_silence_ne_produit_aucune_frappe(self, temp_dir: Path) -> None:
        chemin = temp_dir / "silence.wav"
        with wave.open(str(chemin), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(b"\x00\x00" * (SR * 5))

        assert transcribe_drums(chemin)["hits"] == []


class TestMotifDisjoint:
    """Le bas du spectre, compté sur un motif où chaque frappe est isolée.

    La charleston ne double aucune frappe grave : le nombre de grosses caisses
    rendues est donc **exactement** vérifiable, et c'est ce qui rend ce motif
    utile là où le premier ne l'est pas.
    """

    def test_une_frappe_grave_ne_ressort_qu_une_fois(self, temp_dir: Path) -> None:
        """Le compte doit tomber juste, ni en double ni en moins.

        Une frappe réveille l'enveloppe de plusieurs bandes à la fois : sans le
        regroupement en événements, chacune des vingt-quatre grosses caisses
        ressortirait aussi en frappe de médium et la batterie jouerait tout en
        double. C'est exactement ce qui se produisait sur un stem réel, où une
        même frappe sortait à la fois en grosse caisse et en caisse claire à
        vingt millisecondes d'écart.
        """
        piste, attendus = _batterie_disjointe(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        graves = attendus["kick"] + attendus["snare"] + attendus["tom"]
        assert len(_instants(hits, "kick")) == len(graves)

    def test_tout_le_bas_du_spectre_porte_le_meme_nom(self, temp_dir: Path) -> None:
        """Limite assumée, inscrite ici pour qu'elle ne se redécouvre pas.

        Caisse claire et tom sortent en grosse caisse. Cinq façons de les
        séparer ont été mesurées : toutes réussissent sur ce motif et échouent
        sur un stem séparé réel, chacune à sa manière — sur l'un les deux
        populations rendues sont spectralement identiques, sur l'autre le
        partitionnement n'en trouve qu'une, sur le troisième il en trouve deux
        dont la mauvaise. La voie qui lèverait la limite est une séparation du
        stem en sous-stems par pièce, pas un sixième critère spectral.
        """
        piste, attendus = _batterie_disjointe(temp_dir / "drums.wav")

        hits = transcribe_drums(piste)["hits"]

        assert _instants(hits, "snare") == []
        assert _instants(hits, "tom") == []
        assert attendus["tom"], "le motif doit bien contenir des toms"
        for instant in attendus["snare"] + attendus["tom"]:
            assert any(abs(instant - t) <= TOLERANCE for t in _instants(hits, "kick"))

    def test_le_placement_tient_sur_ce_motif_aussi(self, temp_dir: Path) -> None:
        piste, attendus = _batterie_disjointe(temp_dir / "drums.wav")
        tous = sorted(itertools.chain.from_iterable(attendus.values()))

        hits = transcribe_drums(piste)["hits"]

        ecarts = [min(abs(h[0] - a) for a in tous) for h in hits]
        assert statistics.median(ecarts) < 0.015


#: Notes de la ligne de basse de synthèse, en demi-tons MIDI.
#:
#: Mi grave (28), sol (31), la (33), do (36) : une ligne de basse ordinaire,
#: dans la tessiture où une basse vit vraiment. Deux la de suite à la fin, pour
#: que le motif contienne le seul cas que la hauteur ne sait pas découper — une
#: note répétée sur le même degré, qui n'existe que par son attaque.
LIGNE = (28, 31, 33, 33, 36, 33, 31, 28)


def _basse(
    path: Path, *, duree_note: float = 0.5, depart: float = 0.1, repetitions: int = 4
) -> tuple[Path, list[tuple[float, int]]]:
    """Écrit une ligne de basse pincée et rend `(instant, note)` pour chacune.

    Le timbre importe autant que la hauteur : une sinusoïde pure serait un cas
    que `pyin` traite trop bien pour prouver quoi que ce soit. Chaque note porte
    donc ses trois premières harmoniques et une attaque brève, ce qui est aussi
    ce qui la rend détectable comme repiquage.

    Un court silence sépare deux notes — comme sous les doigts d'un bassiste —
    sauf qu'il ne suffit pas à séparer deux notes de même hauteur : c'est bien
    l'attaque qui doit s'en charger.
    """
    import numpy as np

    total = depart + len(LIGNE) * repetitions * duree_note + 0.5
    signal = np.zeros(int(total * SR))

    attendues: list[tuple[float, int]] = []
    for rang, note in enumerate(itertools.islice(itertools.cycle(LIGNE),
                                                 len(LIGNE) * repetitions)):
        instant = depart + rang * duree_note
        attendues.append((instant, note))

        # 90 % de la case : le silence restant imite l'étouffement des doigts.
        n = int(duree_note * 0.9 * SR)
        t = np.arange(n) / SR
        f = 440.0 * 2 ** ((note - 69) / 12)
        onde = sum(
            np.sin(2 * np.pi * f * h * t) / h for h in (1, 2, 3)
        ) * np.exp(-t * 2.5)
        # Attaque de 5 ms : c'est elle qui fait le pic d'enveloppe, donc la
        # seule chance qu'a la détection de séparer deux notes de même hauteur.
        onde *= np.minimum(1.0, t / 0.005)

        # Extinction sur 20 ms, pour la même raison que `_tom` — et la leçon a
        # coûté aussi cher ici. Amortie à `exp(-t * 2,5)`, la note vaut encore
        # le tiers de son amplitude quand la case se termine : la couper là fait
        # une discontinuité, donc un clic large bande, que la détection
        # d'attaques repère très correctement. Le motif fabriquait ainsi une
        # attaque de plus par note, quarante millisecondes avant la suivante, et
        # le recalage y envoyait consciencieusement chaque début de note.
        fondu = max(1, int(0.020 * SR))
        onde[-fondu:] *= np.linspace(1.0, 0.0, fondu) ** 2

        debut = int(instant * SR)
        fin = min(debut + n, len(signal))
        signal[debut:fin] += onde[: fin - debut]

    signal /= max(float(np.abs(signal).max()), 1e-9) * 1.1
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes((signal * 32767).astype(np.int16).tobytes())
    return path, attendues


class TestTranscribeBass:
    """Ce que la transcription de basse doit tenir sur un motif connu.

    Comme pour la batterie, le synthétique prouve peu : il dit qu'aucune note
    n'est perdue, qu'aucune n'est inventée, que les hauteurs sont justes et
    qu'aucun chemin d'échec ne lève. Il **ne dit rien** de la tenue sur un stem
    séparé réel, où la basse traîne du piano et de la grosse caisse — cela ne se
    juge qu'à l'oreille, et les seuils ont été réglés sur sept vrais stems.
    """

    def test_chaque_note_est_rendue_a_sa_hauteur(self, temp_dir: Path) -> None:
        piste, attendues = _basse(temp_dir / "bass.wav")

        notes = transcribe_bass(piste)["notes"]

        for instant, hauteur in attendues:
            proches = [n for n in notes if abs(n[0] - instant) <= TOLERANCE]
            assert proches, f"note de {instant:.2f} s perdue"
            assert any(n[2] == hauteur for n in proches), (
                f"à {instant:.2f} s : attendu {hauteur}, "
                f"rendu {[n[2] for n in proches]}"
            )

    def test_deux_notes_repetees_ne_fusionnent_pas(self, temp_dir: Path) -> None:
        """Le seul cas que la hauteur ne peut pas découper.

        La ligne joue deux la de suite. Sans découpe sur l'attaque, elles ne
        feraient qu'une note deux fois trop longue — et c'est précisément pour
        cela que la détection d'attaques existe dans ce module.
        """
        piste, attendues = _basse(temp_dir / "bass.wav")
        repetees = [
            instant
            for (instant, note), (_, suivante) in itertools.pairwise(attendues)
            if note == suivante
        ]
        assert repetees, "le motif doit contenir une note répétée"

        notes = transcribe_bass(piste)["notes"]

        for instant in repetees:
            assert any(abs(n[0] - instant) <= TOLERANCE for n in notes), (
                f"la reprise de {instant:.2f} s a fusionné avec la précédente"
            )

    def test_n_invente_aucune_note(self, temp_dir: Path) -> None:
        piste, attendues = _basse(temp_dir / "bass.wav")

        notes = transcribe_bass(piste)["notes"]

        intruses = [
            n for n in notes
            if not any(abs(n[0] - instant) <= TOLERANCE for instant, _ in attendues)
        ]
        assert not intruses, f"{len(intruses)} notes inventées : {intruses[:5]}"

    def test_les_durees_sont_positives_et_bornees(self, temp_dir: Path) -> None:
        """Aucune note ne déborde de sa case, au recalage près.

        Deux mécanismes peuvent déplacer une frontière, et la borne les nomme
        tous les deux : le recalage sur l'attaque, qui vaut `_BASSE_CALAGE`, et
        l'arbitrage entre frontières serrées, qui ne peut la déplacer que d'une
        trame de plus sans quoi elle ne serait plus serrée. Au-delà, une note
        aurait avalé sa voisine — ce que ce motif, dont les cases font dix fois
        cette marge, montrerait immédiatement.
        """
        piste, _ = _basse(temp_dir / "bass.wav", duree_note=0.5)
        marge = _BASSE_CALAGE + _TRAME_BASSE

        for _, duree, _, _ in transcribe_bass(piste)["notes"]:
            assert 0 < duree <= 0.5 + marge

    def test_les_velocites_tiennent_dans_la_plage_midi(self, temp_dir: Path) -> None:
        piste, _ = _basse(temp_dir / "bass.wav")

        for note in transcribe_bass(piste)["notes"]:
            assert 1 <= note[3] <= 127

    def test_les_notes_sont_ordonnees(self, temp_dir: Path) -> None:
        piste, _ = _basse(temp_dir / "bass.wav")

        instants = [n[0] for n in transcribe_bass(piste)["notes"]]
        assert instants == sorted(instants)

    def test_deux_notes_ne_se_marchent_pas_dessus(self, temp_dir: Path) -> None:
        """Une note doit pratiquement finir avant que la suivante commence.

        Le motif joue des notes de 90 ms, soit plus vite que ce que la règle
        autorise. Ce qui doit en sortir n'est pas une suite de moignons mais des
        notes liées : c'est le défaut mesuré sur la bibliothèque — 30 % des
        notes collées à leur voisine, dont 81 % sur le même degré et à la même
        vélocité, c'est-à-dire des notes tenues coupées en deux.

        Seul un silence a le droit de rapprocher deux débuts, et ce motif en
        pose un entre chaque note : la borne est donc vérifiée sur la médiane,
        qui dit la tendance sans qu'un blanc isolé la fasse tomber.
        """
        piste, _ = _basse(temp_dir / "bass.wav", duree_note=0.090, repetitions=6)

        instants = [n[0] for n in transcribe_bass(piste)["notes"]]
        assert len(instants) >= 2, "le motif doit rendre plusieurs notes"

        ecarts = [b - a for a, b in itertools.pairwise(instants)]
        assert statistics.median(ecarts) >= _BASSE_ESPACEMENT_NOTES

    def test_une_note_tenue_ne_sort_pas_en_deux_morceaux(
        self, temp_dir: Path
    ) -> None:
        """Le cas que la règle existe pour corriger, dans sa forme la plus nue.

        Une seule note, longue, sans rien pour la découper. Toute frontière
        supplémentaire serait une invention — celle que l'enveloppe d'attaque
        fabriquait sur les stems réels.
        """
        piste, attendues = _basse(temp_dir / "bass.wav", duree_note=1.2,
                                  repetitions=1)

        notes = transcribe_bass(piste)["notes"]

        for instant, _ in attendues:
            voisines = [n for n in notes if instant <= n[0] < instant + 1.2]
            assert len(voisines) == 1, (
                f"la note de {instant:.2f} s est sortie en {len(voisines)} "
                f"morceaux : {voisines}"
            )

    def test_une_note_trop_breve_est_ecartee(self, temp_dir: Path) -> None:
        """Sous 60 ms, c'est presque toujours un artefact de séparation."""
        piste, _ = _basse(temp_dir / "bass.wav", duree_note=0.040, repetitions=8)

        notes = transcribe_bass(piste)["notes"]

        assert all(n[1] >= 0.060 for n in notes)

    def test_le_silence_ne_produit_aucune_note(self, temp_dir: Path) -> None:
        import numpy as np

        piste = temp_dir / "muet.wav"
        with wave.open(str(piste), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(np.zeros(SR * 3, dtype=np.int16).tobytes())

        assert transcribe_bass(piste)["notes"] == []

    def test_un_fichier_illisible_rend_un_resultat_vide(self, temp_dir: Path) -> None:
        piste = temp_dir / "casse.wav"
        piste.write_bytes(b"ceci n'est pas du son")

        assert transcribe_bass(piste) == {"notes": []}

    def test_un_fichier_absent_rend_un_resultat_vide(self, temp_dir: Path) -> None:
        assert transcribe_bass(temp_dir / "fantome.wav") == {"notes": []}


class TestTranscribeBassDispatch:
    """`methode` est un réglage utilisateur, pas une configuration globale —
    voir `services/transcription_service.transcrire_basse`."""

    def test_methode_crepe_notes_appelle_la_voie_crepe(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        piste = temp_dir / "basse.wav"
        piste.write_bytes(b"")
        appels = []
        monkeypatch.setattr(
            "asaph.transcriber_bass_crepe.transcribe_bass_crepe",
            lambda source: (appels.append(source) or {"notes": [[0.0, 0.5, 33, 100]]}),
        )

        resultat = transcribe_bass(piste, methode="crepe_notes")

        assert appels == [piste]
        assert resultat == {"notes": [[0.0, 0.5, 33, 100]]}

    def test_crepe_notes_sans_notes_se_replie_sur_pyin(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        piste = temp_dir / "fantome.wav"
        monkeypatch.setattr(
            "asaph.transcriber_bass_crepe.transcribe_bass_crepe",
            lambda source: {"notes": []},
        )

        assert transcribe_bass(piste, methode="crepe_notes") == {"notes": []}

    def test_une_methode_inconnue_se_comporte_comme_pyin(self, temp_dir: Path) -> None:
        piste = temp_dir / "fantome.wav"

        assert transcribe_bass(piste, methode="autre chose") == transcribe_bass(piste)


class TestGridConfidence:
    """Le score est un tri, pas un jugement — et il doit le dire quand il ne sait pas."""

    def test_sans_frappe_ni_grille_le_score_n_existe_pas(self) -> None:
        assert grid_confidence([], [0.0, 0.5, 1.0]) is None
        assert grid_confidence([0.1, 0.2], []) is None
        assert grid_confidence([0.1, 0.2], [0.0]) is None

    def test_des_frappes_sur_la_grille_donnent_un_score_plein(self) -> None:
        temps = [i * 0.5 for i in range(9)]
        doubles = [t + i * 0.125 for t in temps[:-1] for i in range(4)]

        assert grid_confidence(doubles, temps) == 1.0

    def test_des_frappes_entre_deux_doubles_croches_effondrent_le_score(self) -> None:
        temps = [i * 0.5 for i in range(9)]
        # 62,5 ms sépare deux doubles-croches à 120 BPM : la moitié tombe
        # exactement au plus loin qu'on puisse être de l'une comme de l'autre.
        entre = [t + 0.0625 for t in temps[:-1]]

        assert grid_confidence(entre, temps) == 0.0

    def test_un_leger_retard_reste_dans_la_tolerance(self) -> None:
        """La transcription ne quantifie pas : un batteur en retard reste juste."""
        temps = [i * 0.5 for i in range(9)]
        tardives = [t + 0.020 for t in temps[:-1]]

        assert grid_confidence(tardives, temps) == 1.0


class TestBassNotesFromChords:
    """Exploration Lot D : la fondamentale d'accord comme filet de sécurité,
    pas une ligne jouée — voir le docstring de `bass_notes_from_chords`."""

    def test_une_note_tenue_par_accord(self) -> None:
        chords = [[0.0, 2.0, "C"], [2.0, 4.0, "G"]]
        downbeats = [0.0, 1.0, 2.0, 3.0]

        notes = bass_notes_from_chords(chords, downbeats, fin=4.0)

        assert [n[0] for n in notes] == [0.0, 1.0, 2.0, 3.0]
        assert [n[1] for n in notes] == pytest.approx([1.0, 1.0, 1.0, 1.0])
        # C -> do, dans l'octave des échantillons (28-39) : 24+0=24 < 28 -> +12.
        assert notes[0][2] == 36
        assert notes[1][2] == 36
        # G -> sol : 24+7=31, déjà dans l'octave.
        assert notes[2][2] == 31
        assert notes[3][2] == 31

    def test_accord_mineur(self) -> None:
        notes = bass_notes_from_chords([[0.0, 1.0, "Am"]], [0.0], fin=1.0)

        # A -> la : 24+9=33.
        assert notes[0][2] == 33

    def test_sans_accords_liste_vide(self) -> None:
        assert bass_notes_from_chords([], [0.0, 1.0], fin=2.0) == []

    def test_sans_temps_forts_liste_vide(self) -> None:
        assert bass_notes_from_chords([[0.0, 1.0, "C"]], [], fin=1.0) == []

    def test_un_temps_fort_hors_grille_daccords_est_ignore(self) -> None:
        chords = [[0.0, 1.0, "C"]]
        # Le second temps fort tombe après la fin de la grille d'accords.
        notes = bass_notes_from_chords(chords, [0.0, 1.5], fin=2.0)

        assert len(notes) == 1
        assert notes[0][0] == 0.0

    def test_rien_ne_sonne_la_ou_le_bassiste_se_taisait(self) -> None:
        """Le cas qui a motivé `active` : le groupe joue en intro, pas la basse.

        `detect_chords` rend un accord d'un bout à l'autre du chant ; sans ce
        filtre, la fondamentale se poserait aussi sur l'intro.
        """
        chords = [[0.0, 4.0, "C"]]
        downbeats = [0.0, 1.0, 2.0, 3.0]

        notes = bass_notes_from_chords(
            chords, downbeats, fin=4.0, active=[[2.0, 4.0]],
        )

        assert [n[0] for n in notes] == [2.0, 3.0]

    def test_un_changement_daccord_en_cours_de_mesure_pose_une_note(self) -> None:
        """Mesuré sur trois chants : 29 à 91 % des accords détectés commencent
        ailleurs qu'en début de mesure. S'en tenir aux temps forts laissait la
        basse sur l'accord précédent jusqu'à la mesure suivante."""
        chords = [[0.0, 1.5, "C"], [1.5, 4.0, "G"]]
        downbeats = [0.0, 2.0]

        notes = bass_notes_from_chords(chords, downbeats, fin=4.0)

        assert [n[0] for n in notes] == [0.0, 1.5, 2.0]
        assert [n[1] for n in notes] == pytest.approx([1.5, 0.5, 2.0])
        assert [n[2] for n in notes] == [36, 31, 31]

    def test_un_accord_qui_change_sur_un_temps_fort_ne_double_pas_la_note(self) -> None:
        chords = [[0.0, 2.0, "C"], [2.0, 4.0, "G"]]
        downbeats = [0.0, 2.0]

        notes = bass_notes_from_chords(chords, downbeats, fin=4.0)

        assert [n[0] for n in notes] == [0.0, 2.0]

    def test_sans_mesure_dactivite_rien_nest_filtre(self) -> None:
        """Une liste vide dit « on ne sait pas », pas « il ne jouait nulle part » :
        mieux vaut une basse de trop qu'un chant muet."""
        chords = [[0.0, 4.0, "C"]]
        downbeats = [0.0, 1.0, 2.0, 3.0]

        notes = bass_notes_from_chords(chords, downbeats, fin=4.0, active=[])

        assert len(notes) == 4
