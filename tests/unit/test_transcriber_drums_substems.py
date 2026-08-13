"""Tests de la transcription de batterie par sous-stems.

Ce que la voie par bandes ne peut pas prouver — qu'une caisse claire sort sous
son nom — devient prouvable ici, parce que la séparation a déjà eu lieu : la
détection reçoit un fichier par pièce, et le test écrit lui-même ce que chaque
fichier contient. La séparation `drumsep`, elle, ne se teste pas : c'est un
modèle, et sa tenue ne se juge qu'à l'oreille sur de vrais stems.

Ces tests portent donc sur `_transcrire_sous_stems` (la détection, pure), sur
les filtres anti-résidu — celui des toms, celui de la charleston, dont le
danger est de manger le motif qu'il doit nettoyer —, sur le dispatcher
`transcribe_drums` et sur la vérification d'empreinte des poids : tout ce qui
se casse sans s'entendre.
"""

from __future__ import annotations

import wave
from pathlib import Path

import pytest

from asaph.transcriber import DRUM_PIECES, transcribe_drums
from asaph.transcriber_drums_substems import (
    SHA256,
    SIGNATURE,
    _CONFIANCE_PLEINE,
    _PLANCHER,
    _confiance,
    _poids,
    _transcrire_sous_stems,
    transcribe_drums_substems,
)

from .test_transcriber import TOLERANCE, _f1, _hihat, _instants, _kick, _snare, _tom

pytestmark = pytest.mark.unit

SR = 22050


def _ecrire(path: Path, signal) -> Path:
    import numpy as np

    crete = max(float(np.abs(signal).max()), 1e-9) * 1.1
    pcm = (signal / crete * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    return path


def _piste_dosee(
    path: Path, echantillon, frappes: list[tuple[float, float]], duree: float
) -> Path:
    """Un sous-stem où chaque frappe a sa force : `(instant, gain)`.

    Le gain compte autant que l'instant pour les filtres de résidu : ce qui
    sépare un fantôme d'une vraie frappe n'est pas sa place, c'est sa faiblesse.
    """
    import numpy as np

    signal = np.zeros(int(duree * SR))
    for instant, gain in frappes:
        debut = int(instant * SR)
        fin = min(debut + len(echantillon), len(signal))
        signal[debut:fin] += echantillon[: fin - debut] * gain
    return _ecrire(path, signal)


def _piste(path: Path, echantillon, instants: list[float], duree: float) -> Path:
    """Un sous-stem synthétique : le même échantillon posé aux instants voulus."""
    return _piste_dosee(path, echantillon, [(i, 1.0) for i in instants], duree)


#: Gain d'une frappe de charleston fantôme dans les motifs de test.
#:
#: Mesuré sur ces sous-stems synthétiques : le niveau rendu par la détection
#: suit le gain, donc 0,35 tombe franchement sous la moitié de la médiane
#: (`_CHARLEY_FAIBLE`) tout en restant au-dessus du plancher de validité, qui
#: écarte purement et simplement tout ce qui descend sous 0,3.
_GAIN_FANTOME = 0.35


def _backbeat(
    temp_dir: Path, faibles: tuple[tuple[int, int], ...] = ()
) -> tuple[dict[str, Path], dict[str, list[float]]]:
    """Croches de charley et caisse claire sur 2 et 4, huit mesures à 120 BPM.

    Le motif le plus courant du répertoire, et celui que le veto de charleston
    doit traverser sans rien emporter : une croche sur deux y tombe pile sur la
    caisse claire. `faibles` donne les croches — `(mesure, rang de croche)` — à
    jouer à `_GAIN_FANTOME`, c'est-à-dire le résidu que la séparation fabrique ;
    leurs instants ressortent sous la clé `faibles` pour que le test les vise
    sans refaire l'arithmétique du motif.
    """
    import numpy as np

    temps, mesures = 0.5, 8
    duree = 0.1 + mesures * 4 * temps + 1.0
    charley: list[tuple[float, float]] = []
    attendus: dict[str, list[float]] = {"hihat": [], "snare": [], "faibles": []}
    for mesure in range(mesures):
        base = 0.1 + mesure * 4 * temps
        for croche in range(8):
            instant = base + croche * temps / 2
            faible = (mesure, croche) in faibles
            charley.append((instant, _GAIN_FANTOME if faible else 1.0))
            attendus["hihat"].append(instant)
            if faible:
                attendus["faibles"].append(instant)
        attendus["snare"] += [base + temps, base + 3 * temps]

    chemins = {
        "redoblante": _piste(
            temp_dir / "redoblante.wav", _snare(np), attendus["snare"], duree
        ),
        "platillos": _piste_dosee(
            temp_dir / "platillos.wav", _hihat(np), charley, duree
        ),
    }
    return chemins, attendus


@pytest.fixture()
def sous_stems(temp_dir: Path) -> tuple[dict[str, Path], dict[str, list[float]]]:
    """Quatre sous-stems propres : un motif rock de huit mesures à 120 BPM.

    Chaque pièce vit seule dans son fichier — c'est la définition d'un
    sous-stem, et ce que la détection est en droit d'attendre de `drumsep`.
    """
    import numpy as np

    temps = 0.5
    attendus: dict[str, list[float]] = {"kick": [], "snare": [], "hihat": [], "tom": []}
    for mesure in range(8):
        base = 0.1 + mesure * 4 * temps
        attendus["kick"] += [base, base + 2 * temps]
        attendus["snare"] += [base + temps, base + 3 * temps]
        attendus["hihat"] += [base + i * temps / 2 for i in range(8)]
    # Un fill de toms sur la dernière mesure, à l'écart des grosses caisses
    # (posées à `base` et `base + 1 s`) : le filtre anti-résidu ne doit pas
    # avoir à trancher ici, il a son propre test.
    derniere = 0.1 + 7 * 4 * temps
    attendus["tom"] += [derniere + 0.3, derniere + 0.8, derniere + 1.3]

    duree = 0.1 + 8 * 4 * temps + 1.0
    chemins = {
        "bombo": _piste(temp_dir / "bombo.wav", _kick(np), attendus["kick"], duree),
        "redoblante": _piste(temp_dir / "redoblante.wav", _snare(np), attendus["snare"], duree),
        "platillos": _piste(temp_dir / "platillos.wav", _hihat(np), attendus["hihat"], duree),
        "toms": _piste(temp_dir / "toms.wav", _tom(np), attendus["tom"], duree),
    }
    return chemins, attendus


class TestTranscrireSousStems:
    def test_chaque_piece_sort_sous_son_nom(self, sous_stems) -> None:
        chemins, attendus = sous_stems

        resultat = _transcrire_sous_stems(chemins)

        hits = resultat["hits"]
        for piece in ("kick", "snare", "hihat", "tom"):
            assert _f1(_instants(hits, piece), attendus[piece]) >= 0.9, piece

    def test_la_caisse_claire_nest_plus_muette(self, sous_stems) -> None:
        # C'est toute la raison d'être de cette voie : la voie par bandes ne
        # rend jamais de caisse claire — constat mesuré, pas lacune — et ce
        # test tomberait si une régression réintroduisait ce silence ici.
        chemins, attendus = sous_stems

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert len(_instants(hits, "snare")) >= len(attendus["snare"]) * 0.9

    def test_un_tom_simultane_dun_kick_est_du_residu(self, temp_dir: Path) -> None:
        # Mesuré sur un vrai chant : le sous-stem de toms d'un morceau sans
        # fill est du résidu de grosse caisse — 61 % de son énergie sous
        # 120 Hz, distribution rythmique plate. Un « tom » à l'instant exact
        # d'un kick n'est donc pas rendu ; un tom entre les kicks l'est.
        import numpy as np

        kicks = [0.1, 0.6, 1.1, 1.6, 2.1, 2.6, 3.1, 3.6]
        vrais_toms = [0.85, 1.35]
        chemins = {
            "bombo": _piste(temp_dir / "bombo.wav", _kick(np), kicks, 5.0),
            "toms": _piste(
                temp_dir / "toms.wav", _tom(np), sorted(kicks + vrais_toms), 5.0
            ),
        }

        hits = _transcrire_sous_stems(chemins)["hits"]

        toms = _instants(hits, "tom")
        assert _f1(toms, vrais_toms) == 1.0
        assert all(
            not any(abs(t - k) <= TOLERANCE for k in kicks) for t in toms
        )

    def test_un_tom_simultane_dune_caisse_claire_est_du_residu(
        self, temp_dir: Path
    ) -> None:
        # La caisse claire bave dans le sous-stem de toms comme la grosse
        # caisse : même phénomène, même veto. Ici sans aucun kick, pour que
        # seule la caisse claire puisse expliquer ce qui est écarté.
        import numpy as np

        caisses = [0.1, 0.6, 1.1, 1.6, 2.1, 2.6, 3.1, 3.6]
        vrais_toms = [0.85, 1.35]
        chemins = {
            "redoblante": _piste(
                temp_dir / "redoblante.wav", _snare(np), caisses, 5.0
            ),
            "toms": _piste(
                temp_dir / "toms.wav", _tom(np), sorted(caisses + vrais_toms), 5.0
            ),
        }

        toms = _instants(_transcrire_sous_stems(chemins)["hits"], "tom")

        assert all(
            not any(abs(t - c) <= TOLERANCE for c in caisses) for t in toms
        )

    def test_un_tom_entre_deux_caisses_claires_est_du_jeu(
        self, temp_dir: Path
    ) -> None:
        # Le revers du test précédent, et la raison pour laquelle le veto se
        # limite à la coïncidence : un fill joué entre les backbeats reste.
        import numpy as np

        caisses = [0.1, 0.6, 1.1, 1.6, 2.1, 2.6, 3.1, 3.6]
        vrais_toms = [0.85, 1.35]
        chemins = {
            "redoblante": _piste(
                temp_dir / "redoblante.wav", _snare(np), caisses, 5.0
            ),
            "toms": _piste(
                temp_dir / "toms.wav", _tom(np), sorted(caisses + vrais_toms), 5.0
            ),
        }

        toms = _instants(_transcrire_sous_stems(chemins)["hits"], "tom")

        assert _f1(toms, vrais_toms) == 1.0

    def test_un_backbeat_ordinaire_ne_perd_aucune_charleston(
        self, temp_dir: Path
    ) -> None:
        # Le test qui garde le veto de charleston honnête. Croches de charley,
        # caisse claire sur 2 et 4 : une croche sur deux tombe exactement sur
        # un backbeat plus fort qu'elle, donc deux des trois conditions du veto
        # sont réunies en permanence. Seule la troisième — être faible pour un
        # charley de ce chant — empêche d'emporter la moitié du motif.
        chemins, attendus = _backbeat(temp_dir)

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert _f1(_instants(hits, "hihat"), attendus["hihat"]) == 1.0

    def test_une_charleston_faible_sous_une_caisse_claire_est_du_residu(
        self, temp_dir: Path
    ) -> None:
        # Le sous-stem `platillos` reçoit du résidu de caisse claire : chaque
        # backbeat y laisse une attaque bien plus faible que le charley joué.
        # Deuxième croche de la mesure 4 : pile sur le backbeat du temps 2.
        chemins, attendus = _backbeat(temp_dir, faibles=((3, 2),))
        (fantome,) = attendus["faibles"]

        charleys = _instants(_transcrire_sous_stems(chemins)["hits"], "hihat")

        assert not any(abs(t - fantome) <= TOLERANCE for t in charleys)
        assert _f1(
            charleys, [i for i in attendus["hihat"] if i != fantome]
        ) == 1.0

    def test_une_charleston_faible_isolee_reste_du_jeu(self, temp_dir: Path) -> None:
        # Même faiblesse, mais sur un contretemps : rien ne l'explique comme un
        # résidu, et un vrai ghost de charley s'entend. Sans la première
        # condition, le veto mangerait la nuance du jeu.
        # Deuxième croche de la mesure 6 : un contretemps, aucune caisse claire.
        chemins, attendus = _backbeat(temp_dir, faibles=((5, 1),))
        (ghost,) = attendus["faibles"]

        charleys = _instants(_transcrire_sous_stems(chemins)["hits"], "hihat")

        assert any(abs(t - ghost) <= TOLERANCE for t in charleys)

    def test_le_metal_ressort_en_charleston_sans_cymbale(self, sous_stems) -> None:
        # Le critère de soutien qui séparait crash et charleston meurt sur un
        # sous-stem propre (soutien médian 917 ms, aucune famille) : tout le
        # métal sort donc en charleston, jusqu'à ce qu'un critère soit mesuré.
        chemins, _ = sous_stems

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert _instants(hits, "crash") == []
        assert _instants(hits, "ride") == []

    def test_les_velocites_tiennent_dans_la_plage_midi(self, sous_stems) -> None:
        chemins, _ = sous_stems

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert hits
        assert all(1 <= h[2] <= 127 for h in hits)

    def test_les_frappes_sont_ordonnees(self, sous_stems) -> None:
        chemins, _ = sous_stems

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert hits == sorted(hits, key=lambda h: h[0])

    def test_le_format_est_celui_du_json_stocke(self, sous_stems) -> None:
        # Quatre éléments, pas trois : cette voie est la seule à savoir dire
        # de quelles frappes elle doute, et la confiance voyage dans le hit.
        chemins, _ = sous_stems

        resultat = _transcrire_sous_stems(chemins)

        assert resultat["pieces"] == list(DRUM_PIECES)
        assert all(len(h) == 4 for h in resultat["hits"])

    def test_les_confiances_tiennent_dans_leur_domaine(self, sous_stems) -> None:
        # Le domaine [0, 1] et l'arrondi à 2 décimales sont le contrat du JSON
        # stocké : le frontend les affiche tels quels, sans re-normaliser.
        chemins, _ = sous_stems

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert hits
        assert all(0.0 <= h[3] <= 1.0 for h in hits)
        assert all(h[3] == round(h[3], 2) for h in hits)

    def test_un_sous_stem_absent_ne_coute_que_sa_piece(self, sous_stems) -> None:
        chemins, attendus = sous_stems
        del chemins["redoblante"]

        hits = _transcrire_sous_stems(chemins)["hits"]

        assert _instants(hits, "snare") == []
        assert _f1(_instants(hits, "kick"), attendus["kick"]) >= 0.9

    def test_des_sous_stems_muets_rendent_des_frappes_vides(
        self, temp_dir: Path
    ) -> None:
        import numpy as np

        chemins = {
            nom: _ecrire(temp_dir / f"{nom}.wav", np.zeros(SR * 3))
            for nom in ("bombo", "redoblante", "platillos", "toms")
        }

        resultat = _transcrire_sous_stems(chemins)

        assert resultat == {"pieces": list(DRUM_PIECES), "hits": []}


class TestConfiance:
    """La confiance d'une frappe est sa position entre le plancher et
    `_CONFIANCE_PLEINE`, linéaire et bornée.

    Le signal du doute existait déjà : la part d'énergie qui décide de retenir
    la frappe. Une frappe qui passe le plancher de justesse est exactement
    celle dont on doute ; ces tests figent la conversion, pour que régler le
    seuil — il est provisoire — reste un acte sur une constante, pas sur une
    formule.
    """

    def test_au_plancher_le_doute_est_entier(self) -> None:
        # La frappe qui passe tout juste est celle qu'on serait le moins
        # surpris de voir contester à l'oreille.
        assert _confiance(_PLANCHER) == 0.0

    def test_a_la_part_pleine_le_doute_est_leve(self) -> None:
        assert _confiance(_CONFIANCE_PLEINE) == 1.0

    def test_au_dela_de_la_part_pleine_rien_ne_deborde(self) -> None:
        # Une frappe écrasante n'est pas « plus que sûre » : le domaine est
        # [0, 1], et le frontend le prend au mot.
        assert _confiance(0.9) == 1.0

    def test_entre_les_deux_la_confiance_est_lineaire(self) -> None:
        milieu = (_PLANCHER + _CONFIANCE_PLEINE) / 2
        assert _confiance(milieu) == 0.5
        assert _confiance(0.08) == 0.2

    def test_arrondie_au_grain_du_json(self) -> None:
        # Deux décimales : le grain du JSON stocké, pas celui de la mesure —
        # (0,0777 - 0,05) / 0,15 vaut 0,1846..., et c'est 0,18 qui se stocke.
        assert _confiance(0.0777) == 0.18


class TestDispatcher:
    def test_methode_sous_stems_appelle_la_voie_drumsep(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        appels: list[Path] = []

        def fausse_voie(source: Path) -> dict:
            appels.append(source)
            return {"pieces": list(DRUM_PIECES), "hits": [[0.5, 0, 100]]}

        monkeypatch.setattr(
            "asaph.transcriber_drums_substems.transcribe_drums_substems",
            fausse_voie,
        )
        chemin = temp_dir / "drums.wav"

        resultat = transcribe_drums(chemin, methode="sous_stems")

        assert appels == [chemin]
        assert resultat["hits"] == [[0.5, 0, 100]]

    def test_sous_stems_sans_frappes_se_replie_sur_les_bandes(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Moins de pièces vaut mieux que pas de frappes du tout : un poste sans
        # demucs, ou une séparation échouée, doit rendre ce que la voie par
        # bandes sait rendre — jamais un silence.
        monkeypatch.setattr(
            "asaph.transcriber_drums_substems.transcribe_drums_substems",
            lambda source: {"pieces": list(DRUM_PIECES), "hits": []},
        )
        repli: list[Path] = []
        monkeypatch.setattr(
            "asaph.transcriber._transcribe_drums_bandes",
            lambda source: repli.append(source)
            or {"pieces": list(DRUM_PIECES), "hits": [[1.0, 0, 90]]},
        )
        chemin = temp_dir / "drums.wav"

        resultat = transcribe_drums(chemin, methode="sous_stems")

        assert repli == [chemin]
        assert resultat["hits"] == [[1.0, 0, 90]]

    def test_une_methode_inconnue_se_comporte_comme_les_bandes(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            "asaph.transcriber._transcribe_drums_bandes",
            lambda source: {"pieces": list(DRUM_PIECES), "hits": [[2.0, 0, 80]]},
        )

        resultat = transcribe_drums(temp_dir / "drums.wav", methode="nimporte")

        assert resultat["hits"] == [[2.0, 0, 80]]


class TestPoids:
    def test_une_empreinte_inattendue_est_refusee_et_le_fichier_efface(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Des poids différents rendraient une transcription silencieusement
        # différente — le genre de défaut qu'on attribuerait ensuite au réglage
        # de la détection. L'empreinte fait foi, pas l'URL.
        monkeypatch.setenv("ASAPH_DRUMSEP_DIR", str(temp_dir))
        faux = temp_dir / f"{SIGNATURE}.th"
        faux.write_bytes(b"pas les bons poids")

        with pytest.raises(ValueError, match="Empreinte"):
            _poids()

        assert not faux.exists()

    def test_des_poids_conformes_sont_acceptes_sans_reseau(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import hashlib

        contenu = b"poids de test"
        monkeypatch.setattr(
            "asaph.transcriber_drums_substems.SHA256",
            hashlib.sha256(contenu).hexdigest(),
        )
        monkeypatch.setenv("ASAPH_DRUMSEP_DIR", str(temp_dir))
        (temp_dir / f"{SIGNATURE}.th").write_bytes(contenu)

        assert _poids() == temp_dir / f"{SIGNATURE}.th"

    def test_lempreinte_attendue_est_celle_des_mesures(self) -> None:
        # La valeur vient de `asaph-prelevements/preleve.py`, vérifiée depuis
        # deux miroirs indépendants. La retaper ici la fige : la changer doit
        # être un acte délibéré, pas une faute de frappe.
        assert SHA256 == (
            "aefaa8543c9b9c75e22f5f32b53ab86dfe416457849af1383ff1aef83401423f"
        )


class TestVoieComplete:
    def test_sans_demucs_la_voie_rend_des_frappes_vides(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Ne lève jamais : le dispatcher doit pouvoir se replier sur les
        # bandes, et un import ne doit jamais échouer pour une transcription.
        monkeypatch.setattr(
            "asaph.core.capabilities.missing_drumsep_modules",
            lambda: ["demucs"],
        )

        resultat = transcribe_drums_substems(temp_dir / "drums.wav")

        assert resultat == {"pieces": list(DRUM_PIECES), "hits": []}

    def test_une_separation_qui_echoue_rend_des_frappes_vides(
        self, temp_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            "asaph.core.capabilities.missing_drumsep_modules", lambda: []
        )
        monkeypatch.setattr(
            "asaph.transcriber_drums_substems._separer",
            lambda source, travail: (_ for _ in ()).throw(RuntimeError("boum")),
        )

        resultat = transcribe_drums_substems(temp_dir / "drums.wav")

        assert resultat == {"pieces": list(DRUM_PIECES), "hits": []}
