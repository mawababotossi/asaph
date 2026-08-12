"""Tests des analyseurs de paroles et du rattachement aux sections.

Ces analyseurs lisent du texte écrit par des humains dans trois formats qu'ils
ne contrôlent pas. C'est exactement le genre de code où les cas tordus sont la
norme, et où ils se testent pour rien — aucune dépendance, aucune E/S.
"""

from __future__ import annotations

from asaph.models import SongSection
from asaph.services import lyrics_import
from asaph.services.lyrics_import import (
    analyser,
    analyser_chordpro,
    analyser_lrc,
    analyser_texte,
    classer,
    decoder,
    rattacher,
)


def section(identifiant: str, label: str, debut: float = 0.0) -> SongSection:
    return SongSection(id=identifiant, label=label, start=debut, end=debut + 30.0)


# =============================================================================
# Classement des étiquettes
# =============================================================================

class TestClasser:
    def test_reconnait_le_francais_et_l_anglais(self):
        assert classer("Couplet 2") == ("couplet", 2)
        assert classer("Verse 2") == ("couplet", 2)
        assert classer("Refrain") == ("refrain", None)
        assert classer("Chorus") == ("refrain", None)
        assert classer("Pont") == ("pont", None)

    def test_ignore_la_casse_les_accents_et_la_ponctuation(self):
        assert classer("[REFRAIN]") == ("refrain", None)
        assert classer("pré-refrain") == ("prerefrain", None)
        assert classer("Refrain :") == ("refrain", None)

    def test_ne_classe_pas_ce_qui_ne_nomme_aucune_partie(self):
        # La détection automatique de sections nomme ainsi ce qu'elle n'a pas
        # su reconnaître. Le classer inventerait une information.
        assert classer("Section C") is None
        assert classer("") is None
        assert classer("Amazing Grace") is None


# =============================================================================
# Texte brut
# =============================================================================

class TestAnalyserTexte:
    def test_un_paragraphe_donne_un_bloc(self):
        blocs = analyser_texte("Une ligne\nUne autre\n\nDeuxième bloc\nEt sa suite")
        assert len(blocs) == 2
        assert [ligne.text for ligne in blocs[0].lines] == ["Une ligne", "Une autre"]

    def test_lit_l_etiquette_en_tete_de_paragraphe(self):
        blocs = analyser_texte("[Refrain]\nTu es le Dieu qui relève\nCelui qui restaure")
        assert blocs[0].label == "Refrain"
        assert len(blocs[0].lines) == 2

    def test_ne_prend_pas_une_parole_pour_une_etiquette(self):
        # « Gloire » ne nomme aucune partie de chant : c'est du texte chanté, et
        # le confondre avec une étiquette effacerait la ligne.
        blocs = analyser_texte("Gloire\nÀ ton nom")
        assert [ligne.text for ligne in blocs[0].lines] == ["Gloire", "À ton nom"]

    def test_un_bloc_d_une_seule_ligne_garde_sa_ligne(self):
        blocs = analyser_texte("Refrain\n\nAutre chose\nEt sa suite")
        assert [ligne.text for ligne in blocs[0].lines] == ["Refrain"]

    def test_numerote_les_etiquettes_repetees(self):
        texte = (
            "Couplet\nUn\n\n"
            "Refrain\nDeux\n\n"
            "Couplet\nTrois\n"
        )
        blocs = analyser_texte(texte)
        assert [bloc.label for bloc in blocs] == ["Couplet 1", "Refrain", "Couplet 2"]

    def test_nomme_les_blocs_muets(self):
        blocs = analyser_texte("Un\nDeux\n\nTrois\nQuatre")
        assert [bloc.label for bloc in blocs] == ["Partie 1", "Partie 2"]

    def test_supporte_les_fins_de_ligne_windows(self):
        blocs = analyser_texte("Un\r\nDeux\r\n\r\nTrois\r\nQuatre")
        assert len(blocs) == 2

    def test_ignore_les_paragraphes_vides(self):
        assert analyser_texte("\n\n\n   \n\n") == []


# =============================================================================
# LRC
# =============================================================================

class TestAnalyserLrc:
    def test_lit_les_horodatages(self):
        blocs = analyser_lrc("[00:12.50]Première ligne\n[00:15.00]Deuxième ligne")
        assert len(blocs) == 1
        assert blocs[0].lines[0].at == 12.5
        assert blocs[0].lines[1].at == 15.0

    def test_coupe_un_bloc_sur_un_silence(self):
        contenu = "[00:00.00]Un\n[00:02.00]Deux\n[00:30.00]Trois"
        blocs = analyser_lrc(contenu)
        assert len(blocs) == 2
        assert [ligne.text for ligne in blocs[0].lines] == ["Un", "Deux"]

    def test_distingue_centiemes_et_millisecondes(self):
        # `[00:01.5]` vaut une seconde et demie, `[00:01.500]` aussi. Lire la
        # fraction sans regarder sa longueur décalerait d'un facteur dix.
        centiemes = analyser_lrc("[00:01.50]Un")
        millisecondes = analyser_lrc("[00:01.500]Un")
        assert centiemes[0].lines[0].at == 1.5
        assert millisecondes[0].lines[0].at == 1.5

    def test_ignore_les_balises_de_metadonnees(self):
        contenu = "[ti:Mon chant]\n[ar:Auteur]\n[00:01.00]La seule vraie ligne"
        blocs = analyser_lrc(contenu)
        assert len(blocs) == 1
        assert [ligne.text for ligne in blocs[0].lines] == ["La seule vraie ligne"]

    def test_repete_une_ligne_a_plusieurs_horodatages(self):
        blocs = analyser_lrc("[00:10.00][00:11.00]Refrain")
        assert len(blocs[0].lines) == 2

    def test_trie_des_horodatages_desordonnes(self):
        blocs = analyser_lrc("[00:03.00]Trois\n[00:01.00]Un\n[00:02.00]Deux")
        assert [ligne.text for ligne in blocs[0].lines] == ["Un", "Deux", "Trois"]

    def test_une_ligne_vide_horodatee_borne_sans_entrer_dans_le_texte(self):
        blocs = analyser_lrc("[00:00.00]Un\n[00:01.00]\n[00:20.00]Deux")
        assert len(blocs) == 2
        assert [ligne.text for ligne in blocs[0].lines] == ["Un"]

    def test_un_fichier_sans_horodatage_ne_donne_rien(self):
        assert analyser_lrc("Juste du texte\nsans horodatage") == []


# =============================================================================
# ChordPro
# =============================================================================

class TestAnalyserChordPro:
    def test_les_directives_ouvrent_et_ferment_les_blocs(self):
        contenu = (
            "{soc}\nTu es le Dieu qui relève\n{eoc}\n"
            "{sov}\nQuand je vois ta main\n{eov}\n"
        )
        blocs = analyser_chordpro(contenu)
        assert [bloc.label for bloc in blocs] == ["Refrain", "Couplet"]

    def test_extrait_les_accords_et_les_aligne(self):
        blocs = analyser_chordpro("[C]Amazing [G]grace")
        ligne = blocs[0].lines[0]
        assert ligne.text == "Amazing grace"
        assert ligne.chords is not None
        # L'accord de sol tombe sur la colonne du mot « grace ».
        assert ligne.chords.index("G") == ligne.text.index("grace")

    def test_une_ligne_sans_accord_n_en_invente_pas(self):
        blocs = analyser_chordpro("Sans le moindre accord")
        assert blocs[0].lines[0].chords is None

    def test_ne_prend_pas_une_etiquette_pour_un_accord(self):
        # `[Couplet 1]` n'est pas un accord : le traiter comme tel viderait la
        # ligne de son texte.
        blocs = analyser_chordpro("[Couplet 1]\nUne ligne\nUne autre")
        assert "Couplet 1" in blocs[0].lines[0].text

    def test_ignore_les_directives_d_entete(self):
        contenu = "{title: Mon chant}\n{artist: Auteur}\n{key: C}\nUne ligne\nUne autre"
        blocs = analyser_chordpro(contenu)
        assert len(blocs) == 1
        assert len(blocs[0].lines) == 2

    def test_un_commentaire_etiquette_le_bloc_suivant(self):
        contenu = "{comment: Pont}\nUne ligne du pont\nEt sa suite"
        blocs = analyser_chordpro(contenu)
        assert blocs[0].label == "Pont"

    def test_une_ligne_vide_ferme_le_bloc(self):
        blocs = analyser_chordpro("Un\nDeux\n\nTrois\nQuatre")
        assert len(blocs) == 2

    def test_accords_multiples_sur_le_meme_mot(self):
        blocs = analyser_chordpro("[C][G]Un seul mot")
        assert blocs[0].lines[0].text == "Un seul mot"
        assert "C" in (blocs[0].lines[0].chords or "")
        assert "G" in (blocs[0].lines[0].chords or "")


# =============================================================================
# Aiguillage et décodage
# =============================================================================

class TestAnalyser:
    def test_choisit_par_extension(self):
        blocs = analyser("[00:01.00]Une ligne\n[00:02.00]Une autre", "chant.lrc")
        assert blocs[0].lines[0].at == 1.0

    def test_devine_le_lrc_sans_extension_utile(self):
        contenu = "[00:01.00]Un\n[00:02.00]Deux\n[00:03.00]Trois"
        blocs = analyser(contenu, "paroles")
        assert blocs[0].lines[0].at == 1.0

    def test_devine_le_chordpro_sans_extension_utile(self):
        blocs = analyser("{soc}\nUne ligne\n{eoc}", "paroles")
        assert blocs[0].label == "Refrain"

    def test_retombe_sur_le_texte_brut(self):
        blocs = analyser("Une ligne\nUne autre", "quoi.que.ce.soit")
        assert len(blocs) == 1

    def test_une_extension_inconnue_ne_fait_pas_echouer(self):
        assert analyser("Un\nDeux", "paroles.xyz") != []


class TestDecoder:
    def test_utf8(self):
        assert decoder("Élévation".encode()) == "Élévation"

    def test_retire_le_bom(self):
        assert decoder("Titre".encode("utf-8-sig")) == "Titre"

    def test_windows_1252(self):
        # Le cas réel : un fichier sorti d'un traitement de texte. Ne tenter que
        # l'UTF-8 ferait échouer l'import sur le premier « é ».
        assert decoder("Élévation".encode("cp1252")) == "Élévation"

    def test_ne_leve_jamais(self):
        assert isinstance(decoder(b"\xff\xfe\x00\x81"), str)


# =============================================================================
# Rattachement
# =============================================================================

class TestRattacher:
    def test_par_famille_et_numero(self):
        blocs = analyser_texte("Couplet 1\nUn\nDeux\n\nCouplet 2\nTrois\nQuatre")
        sections = [section("s1", "Couplet 1"), section("s2", "Couplet 2", 30)]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s1"]
        assert blocs[1].section_ids == ["s2"]
        assert not blocs[0].suppose

    def test_un_refrain_sans_numero_prend_toutes_ses_sections(self):
        # C'est tout l'intérêt du modèle : le refrain ne s'écrit qu'une fois.
        blocs = analyser_texte("Refrain\nTu es le Dieu qui relève\nCelui qui restaure")
        sections = [
            section("s1", "Refrain", 0),
            section("s2", "Couplet 1", 30),
            section("s3", "Refrain", 60),
        ]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s1", "s3"]

    def test_un_bloc_numerote_ne_vise_que_sa_section(self):
        blocs = analyser_texte("Couplet 2\nUn\nDeux")
        sections = [section("s1", "Couplet 1"), section("s2", "Couplet 2", 30)]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s2"]

    def test_le_premier_couplet_trouve_une_section_non_numerotee(self):
        # Cas réel, rencontré sur « Way Maker » : la détection nomme la première
        # section « Verse » tout court, et le texte l'appelle « Verse 1 ». Sans
        # rattrapage par rang, le premier couplet de tous les chants restait
        # orphelin.
        blocs = analyser_texte("Verse 1\nUn\nDeux\n\nVerse 2\nTrois\nQuatre")
        sections = [section("s0", "Verse"), section("s1", "Verse 2", 30)]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s0"]
        assert blocs[1].section_ids == ["s1"]
        assert not blocs[0].suppose

    def test_le_rattrapage_par_rang_ne_vole_pas_une_section_deja_prise(self):
        blocs = analyser_texte("Couplet 2\nUn\nDeux\n\nCouplet 1\nTrois\nQuatre")
        sections = [section("s0", "Couplet 2")]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s0"]
        assert blocs[1].section_ids == []

    def test_un_desaccord_de_numero_est_signale(self):
        # La section porte un numéro, et ce n'est pas celui du bloc : le rang dit
        # oui, l'étiquette dit non. On rattache, et on le signale.
        blocs = analyser_texte("Couplet 1\nUn\nDeux")
        rattacher(blocs, [section("s0", "Couplet 3")])
        assert blocs[0].section_ids == ["s0"]
        assert blocs[0].suppose

    def test_repli_par_ordre_quand_aucune_etiquette_ne_parle(self):
        # Cas courant : la détection automatique nomme « Section A », « B »…
        blocs = analyser_texte("Un\nDeux\n\nTrois\nQuatre")
        sections = [section("s1", "Section A"), section("s2", "Section B", 30)]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s1"]
        assert blocs[1].section_ids == ["s2"]
        assert all(bloc.suppose for bloc in blocs)

    def test_le_repli_par_ordre_ne_se_declenche_pas_partiellement(self):
        # Si une seule correspondance a été trouvée, deviner le reste par
        # position produirait des rattachements faux au milieu de vrais.
        blocs = analyser_texte("Refrain\nUn\nDeux\n\nAutre chose\nEncore")
        sections = [section("s1", "Refrain"), section("s2", "Section B", 30)]
        rattacher(blocs, sections)
        assert blocs[0].section_ids == ["s1"]
        assert blocs[1].section_ids == []

    def test_plus_de_blocs_que_de_sections(self):
        blocs = analyser_texte("Un\nDeux\n\nTrois\nQuatre\n\nCinq\nSix")
        rattacher(blocs, [section("s1", "Section A")])
        assert blocs[0].section_ids == ["s1"]
        assert blocs[2].section_ids == []

    def test_sans_section_le_texte_survit_sans_rattachement(self):
        blocs = analyser_texte("Refrain\nUn\nDeux")
        rattacher(blocs, [])
        assert blocs[0].section_ids == []
        assert blocs[0].lines  # le texte est intact

    def test_efface_un_rattachement_devenu_faux(self):
        # Redétecter les sections régénère leurs identifiants ; un lien vers une
        # section disparue vaut moins que pas de lien du tout.
        blocs = analyser_texte("Refrain\nUn\nDeux")
        blocs[0].section_ids = ["section-morte"]
        rattacher(blocs, [section("s9", "Refrain")])
        assert blocs[0].section_ids == ["s9"]


# =============================================================================
# Garde-fous
# =============================================================================

def test_le_plafond_de_taille_est_declare():
    # La route s'appuie dessus ; une valeur absente ou nulle ouvrirait la porte
    # à un fichier arbitraire dans un champ de texte.
    assert lyrics_import.MAX_TAILLE_OCTETS > 0


def test_les_extensions_acceptees_couvrent_les_trois_formats():
    assert {".txt", ".lrc", ".cho"} <= lyrics_import.EXTENSIONS_ACCEPTEES
