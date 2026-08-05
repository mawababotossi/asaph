"""Tests du classement des pistes d'un pack vers les six stems d'Asaph.

Le classement n'a rien d'exact — il lit des noms de fichiers écrits par des
ingénieurs du son qui ne se sont jamais concertés. Ce qui est testé ici, ce
sont les décisions qui font mal quand elles se trompent : « Bass Gtr » rangé
dans les guitares, « Lead Vox » rangé dans les guitares solo, ou un click qui
finit dans le mix de la sono.
"""

from __future__ import annotations

import pytest

from asaph.core.stem_mapping import (
    CANONICAL_STEMS,
    EXCLUDED,
    classify,
    group,
    normalize,
)

pytestmark = pytest.mark.unit


class TestNormalize:
    def test_retire_le_numero_de_piste(self):
        assert normalize("07 Bass DI.wav") == "bass di"
        assert normalize("03_Kick In.wav") == "kick in"
        assert normalize("12. Piano.wav") == "piano"

    def test_ramene_en_minuscules_et_separe_les_mots(self):
        assert normalize("Elec-Gtr_L.WAV") == "elec gtr l"

    def test_nom_reduit_au_seul_numero_de_piste(self):
        """Un nom qui n'est qu'un numéro ne dit rien : il ne reste rien à classer."""
        assert normalize("07_.wav") == ""
        assert classify("42.wav") == "other"

    def test_le_numero_nest_retire_que_sil_est_suivi_dun_separateur(self):
        """Sans cette garde, « 2Track » perdrait son « 2 » et ne serait plus un mix."""
        assert normalize("2Track.wav") == "2track"
        assert normalize("01 Kick.wav") == "kick"


class TestClassify:
    @pytest.mark.parametrize(
        "filename,attendu",
        [
            # Voix — y compris les abréviations d'usage.
            ("14 Lead Vox.wav", "vocals"),
            ("BGV 1.wav", "vocals"),
            ("Choir.wav", "vocals"),
            # Batterie, micro par micro.
            ("03 Kick In.wav", "drums"),
            ("Snare Top.wav", "drums"),
            ("OH L.wav", "drums"),
            ("Perc.wav", "drums"),
            # Basse.
            ("07 Bass DI.wav", "bass"),
            ("Sub.wav", "bass"),
            # Guitares.
            ("Acoustic Gtr.wav", "guitar"),
            ("Elec Gtr L.wav", "guitar"),
            # Claviers et cordes, tous rangés avec le piano.
            ("Keys Pad.wav", "piano"),
            ("Organ.wav", "piano"),
            ("Strings.wav", "piano"),
        ],
    )
    def test_cas_courants_dun_pack(self, filename: str, attendu: str):
        assert classify(filename) == attendu

    @pytest.mark.parametrize(
        "filename,attendu",
        [
            # Le mot le plus spécifique gagne, quel que soit l'ordre des mots.
            ("Bass Gtr.wav", "bass"),
            ("Lead Gtr.wav", "guitar"),
            ("Lead Vox.wav", "vocals"),
            ("Bass Synth.wav", "bass"),
        ],
    )
    def test_les_noms_ambigus_tranchent_vers_le_plus_specifique(
        self, filename: str, attendu: str
    ):
        assert classify(filename) == attendu

    @pytest.mark.parametrize(
        "filename", ["01 Click.wav", "Metronome.wav", "02 Guide.wav", "Cue.wav"]
    )
    def test_les_pistes_de_guidage_sont_marquees(self, filename: str):
        assert classify(filename) == EXCLUDED

    @pytest.mark.parametrize(
        "filename",
        [
            # Relevés sur de vrais packs : `mix.mp3` chez Wainwright,
            # `MixDown316` sur le multipiste de « Carol of the Bells ».
            "mix.mp3",
            "MixDown316.mp3",
            "Full Mix.wav",
            "Rough Mix.wav",
            "Master.wav",
            "2Track.wav",
            "Stereo Mix.wav",
        ],
    )
    def test_le_mixage_de_reference_est_ecarte(self, filename: str):
        """Le bug trouvé sur un vrai pack, épinglé.

        Un mix complet rangé dans `other` serait sommé par-dessus les stems :
        chaque instrument compterait double, et couper un fader ne ferait plus
        rien. Le symptôme ne désigne jamais la cause — d'où ce test.
        """
        assert classify(filename) == EXCLUDED

    def test_mix_ne_mord_pas_sur_les_instruments(self):
        """« mix » est court, donc testé en mot entier : pas de faux positif."""
        assert classify("Mixolydian Pad.wav") == "piano"
        assert classify("Remix Gtr.wav") == "guitar"

    def test_un_nom_inconnu_tombe_dans_other_sans_lever(self):
        assert classify("Mystery Track 3.wav") == "other"
        assert classify("xyzzy.wav") == "other"

    def test_ne_rend_jamais_autre_chose_quun_bac_connu(self):
        for nom in ["", "42.wav", "???.wav", "Click.wav", "Kick.wav"]:
            assert classify(nom) in (*CANONICAL_STEMS, EXCLUDED)


class TestGroup:
    def _pack(self) -> list[str]:
        return [
            "01 Click.wav", "02 Guide.wav", "03 Kick In.wav", "04 Snare Top.wav",
            "05 OH L.wav", "07 Bass DI.wav", "08 Acoustic Gtr.wav",
            "09 Elec Gtr L.wav", "11 Keys Pad.wav", "14 Lead Vox.wav",
            "15 BGV 1.wav",
        ]

    def test_regroupe_les_pistes_multiples_dans_un_seul_bac(self):
        bacs = group(self._pack())
        assert bacs["drums"] == ["03 Kick In.wav", "04 Snare Top.wav", "05 OH L.wav"]
        assert bacs["vocals"] == ["14 Lead Vox.wav", "15 BGV 1.wav"]
        assert bacs["bass"] == ["07 Bass DI.wav"]

    def test_ecarte_le_click_par_defaut(self):
        bacs = group(self._pack())
        toutes = [f for pistes in bacs.values() for f in pistes]
        assert "01 Click.wav" not in toutes
        assert "02 Guide.wav" not in toutes

    def test_drop_extras_faux_range_le_click_dans_other(self):
        bacs = group(self._pack(), drop_extras=False)
        assert "01 Click.wav" in bacs["other"]

    def test_les_bacs_vides_sont_absents(self):
        """Un chant sans piano n'a pas de stem de silence qui pèse comme les autres."""
        bacs = group(["Kick.wav", "Bass.wav"])
        assert set(bacs) == {"drums", "bass"}

    def test_ordre_canonique_stable(self):
        """Le mixeur doit présenter les pistes dans le même ordre à chaque import."""
        bacs = group(["Lead Vox.wav", "Kick.wav", "Bass.wav", "Gtr.wav"])
        assert list(bacs) == ["vocals", "drums", "bass", "guitar"]

    def test_un_pack_entierement_de_guidage_ne_rend_rien(self):
        assert group(["Click.wav", "Guide.wav"]) == {}

    def test_un_pack_reel_avec_mix_de_reference(self):
        """Le pack « Day Of The Headless Dead » (CC-BY), tel qu'il est distribué.

        Six fichiers dont un mix complet. Ce dernier ne doit apparaître dans
        aucun bac, sans quoi la somme compterait tout deux fois.
        """
        bacs = group([
            "bass.mp3", "drums.mp3", "gate keys.mp3",
            "keys.mp3", "mix.mp3", "vocal.mp3",
        ])
        assert set(bacs) == {"vocals", "drums", "bass", "piano"}
        assert bacs["piano"] == ["gate keys.mp3", "keys.mp3"]
        assert "mix.mp3" not in [f for pistes in bacs.values() for f in pistes]

    def test_un_pack_aux_noms_non_significatifs(self):
        """Export brut de DAW : rien n'est identifiable, tout va dans `other`.

        Comportement assumé plutôt que subi — répartir ces pistes au hasard sur
        les six bacs donnerait des étiquettes fausses, et les fonctions qui
        s'appuient dessus (« ambiance douce ») agiraient n'importe comment.
        """
        bacs = group(["MixDown316.mp3", "Track2.mp3", "Track3.mp3", "Track4.mp3"])
        assert set(bacs) == {"other"}
        assert len(bacs["other"]) == 3  # le MixDown est écarté
