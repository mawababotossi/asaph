"""Transcription : d'un stem séparé vers des événements jouables.

Un stem est de l'audio, avec tout ce que cela interdit — on ne boucle pas une
section indéfiniment, on ne retire pas une cymbale, on ne transpose pas. Le
transcrire, c'est en tirer des **événements** (des frappes, des notes, des
accords) qu'Asaph rejoue avec ses propres sons.

Ce qu'on ne cherche pas : inventer de la musique. Les instants détectés sont
conservés tels quels — mêmes frappes, mêmes nuances, même respiration du tempo
que l'enregistrement d'origine. Seul le son change. C'est la différence entre un
remplacement de batterie et une boîte à rythmes, et c'est tout ce qui fait que
l'assemblée ne décroche pas.

**Aucune quantification.** La grille rythmique sert à *mesurer* la confiance,
jamais à déplacer une frappe : le micro-décalage est précisément ce qui fait
qu'on reconnaît le morceau.

Même règle que `audio_analyzer`, pour la même raison : `librosa` et `numpy`
n'arrivent qu'avec l'extra `asaph[separation]` et s'importent donc dans le corps
des fonctions, jamais au chargement du module. Un poste sans moteur doit pouvoir
importer celui-ci — ne serait-ce que pour `grid_confidence`, qui est du Python
pur et n'a besoin de rien.
"""

from __future__ import annotations

import bisect
import itertools
import logging
import math
from collections.abc import Sequence
from pathlib import Path

log = logging.getLogger(__name__)

#: Les pièces reconnues, dans l'ordre où le JSON les indexe.
#:
#: L'ordre fait partie du format : une frappe est stockée `[instant, index,
#: vélocité]`, et l'index désigne une position dans cette liste. Elle
#: s'allonge donc par la fin, jamais par le milieu.
#: `ride` a été ajouté en dernier, quand un kit a enfin porté des échantillons de
#: ride. **Rien ne l'émet encore** : le séparer d'une cymbale crash demanderait
#: un critère qui n'existe pas, et l'histoire de ce module donne peu d'espoir
#: qu'il vienne du stem de batterie sommé — c'est la même impasse que la caisse
#: claire, décrite dans `transcribe_drums`, et la même issue probable, les
#: sous-stems. Le nom vit ici pour que le kit ait une pièce à nommer et pour que
#: l'index soit réservé le jour où la détection existera.
DRUM_PIECES = ("kick", "snare", "hihat", "crash", "tom", "ride")


# --- Réglages de l'analyse ----------------------------------------------------
#
# Une batterie s'analyse plus fin qu'un tempo. `audio_analyzer` échantillonne à
# 22 050 Hz avec un saut de 512 (23 ms), ce qui suffit à placer un temps ; une
# frappe placée à 23 ms près s'entend traîner. Le saut descend donc à 128
# échantillons — 5,8 ms, sous le seuil où l'oreille distingue deux attaques.
#
# La fréquence d'échantillonnage, elle, reste à 22 050 Hz. Doubler pour aller
# chercher le haut du spectre des cymbales quadruplerait la mémoire du
# spectrogramme complexe intermédiaire, qui se compte déjà en centaines de
# mégaoctets sur un chant long. La bande 5–11 kHz porte assez de charleston et
# de cymbale pour les détecter ; ce qui manque au-dessus n'aurait fait
# qu'affiner un timbre qu'on ne rejoue pas.

_SR = 22050
_HOP = 128
_N_FFT = 1024
_N_MELS = 128

#: Bornes des bandes d'analyse, en hertz : (30–120), (120–400), (400–5000) et
#: (5000–11000).
_BORNES_HZ = (30.0, 120.0, 400.0, 5000.0, 11000.0)

#: Rangs des quatre bandes. Le corps (400–5000 Hz) ne déclenche aucune
#: détection — un stem de batterie y mélange le fût de la caisse claire, le
#: métal de la charleston et ce que la séparation y a laissé passer. Il sert
#: uniquement à reconnaître une attaque **métallique**, dont il porte le sommet.
_GRAVE, _MEDIUM, _CORPS, _AIGU = 0, 1, 2, 3

#: Bandes où l'on cherche des attaques.
_CANAUX = (_GRAVE, _MEDIUM, _AIGU)

#: Écart maximal entre deux attaques du bas du spectre pour qu'elles décrivent
#: la même frappe, en secondes.
#:
#: Une frappe réveille l'enveloppe de plusieurs bandes à la fois : on la repère
#: donc deux fois, dans le grave et dans le médium, à quelques millisecondes
#: d'écart. Sans ce regroupement chacune serait rendue séparément — et comme
#: elles sont jugées à des trames différentes, un arbitrage entre bandes pouvait
#: laisser passer les deux. Une frappe, un événement, un nom.
#:
#: Soixante millisecondes, et non les quarante du temps mort. C'est l'accord
#: avec la grille qui aurait dû trancher : il est **plat** de 40 à 100 ms
#: (48, 49, 50, 52 % sur un chant, 59, 58, 58, 59 % sur un autre), donc il ne
#: dit rien. Ce qui tranche est ailleurs : l'échantillon de grosse caisse qu'on
#: rejoue dure quatre cents millisecondes, et le relancer cinquante
#: millisecondes après le précédent ne s'entend pas comme deux frappes mais
#: comme un bégaiement. À quarante, neuf pour cent des frappes d'un stem réel
#: étaient dans ce cas ; à soixante, aucune. Le risque symétrique est nul aux
#: tempos rencontrés : une double-croche vaut 110 ms à 136 BPM.
_GROUPE_S = 0.060

#: Fenêtre d'observation après une attaque, en secondes. Assez pour que le corps
#: de la frappe soit là, assez court pour ne pas mordre sur la suivante à
#: 240 BPM en doubles-croches (62 ms).
_FENETRE_S = 0.030

#: Temps mort après une frappe détectée, en secondes. Un coup de caisse claire
#: dure plus longtemps que ça ; sans ce délai, sa décroissance ressort en
#: seconde frappe.
_TEMPS_MORT_S = 0.040

#: Hauteur minimale d'un pic, une fois l'enveloppe rapportée à son 99,5ᵉ
#: centile. Réglé bas : les frappes manquées ne se rattrapent pas, alors qu'une
#: frappe en trop se fait rejeter à la classification.
_DELTA = 0.06

#: Voisinage du maximum local, en trames (±3 → ±17 ms).
_VOISINAGE = 3

#: Voisinage de la moyenne locale, en trames (±20 → ±116 ms). C'est ce qui rend
#: le seuil adaptatif : un passage doux garde ses frappes.
_MOYENNE = 20

#: Hauteur minimale d'une frappe, par bande, rapportée à ce que cette bande
#: atteint de mieux sur le chant entier. Un rang par bande de `_BORNES_HZ` ;
#: celui du corps n'est jamais consulté, le corps ne déclenchant rien.
#:
#: C'est une condition de **validité**, et elle tranche avant toute attribution :
#: elle écarte les attaques nées du bruit de fond. L'enveloppe d'attaque se
#: calcule sur des décibels, or dans un passage presque muet les décibels
#: s'agitent énormément pour rien — un stem dont la batterie n'entre qu'à la
#: quatre-vingt-dixième seconde rendait quatre-vingts « grosses caisses » de
#: vélocité 1 avant même la première frappe.
#:
#: Une valeur par bande, parce qu'elles ne se ressemblent pas : le grave d'une
#: batterie est presque toujours quelque part dans sa dynamique, l'aigu y est
#: rarement. Une valeur commune trop haute efface la caisse claire, trop basse
#: laisse passer le bruit du grave.
#:
#: L'aigu garde le centième du lot A, mesuré et justifié : l'étalon d'une bande
#: aiguë est fixé par une cymbale, qui l'emporte de loin sur une charleston. À
#: cinq centièmes, un chant contenant une seule cymbale perdait un quart de ses
#: charlestons.
_PLANCHERS = (0.10, 0.02, 0.0, 0.01)

#: Centile auquel se rapporte la vélocité, par pièce.
#:
#: Par pièce, et c'est ce qui compte : une charleston pèse vingt fois moins
#: qu'une grosse caisse. Rapportée au niveau du chant entier, elle ressortirait
#: à 6 sur 127 et l'on n'entendrait plus qu'un kick. Chaque pièce est donc
#: mesurée sur sa propre dynamique — ce qui est aussi ce que fait un batteur
#: quand il joue « fort » sur une cymbale.
_CENTILE_VELOCITE = 95

#: Tolérance de l'accord entre une frappe et la grille, en secondes.
_TOLERANCE_GRILLE = 0.030


def transcribe_drums(source: Path, *, methode: str = "bandes") -> dict:
    """Transcrit un stem de batterie en frappes datées — dispatcher.

    Délègue à `_transcribe_drums_bandes` (`methode="bandes"`, défaut) ou
    `transcribe_drums_substems` (`methode="sous_stems"`), sur le modèle exact
    de `transcribe_bass`. Toute valeur inconnue vaut `"bandes"` : un réglage
    mal orthographié ne doit jamais faire échouer une transcription.

    La voie par sous-stems est la seule qui rende une caisse claire ou un tom ;
    elle demande `demucs` et ses poids, donc en pratique le notebook Colab —
    voir `transcriber_drums_substems.py`. Quand elle ne rend rien (moteur
    absent, séparation échouée, stem muet), on retombe sur l'analyse par
    bandes : moins de pièces vaut mieux que pas de frappes du tout.
    """
    if methode == "sous_stems":
        from .transcriber_drums_substems import transcribe_drums_substems

        resultat = transcribe_drums_substems(source)
        if resultat["hits"]:
            return resultat
        log.warning(
            "Sous-stems indisponibles ou muets ; repli sur l'analyse par bandes."
        )
    return _transcribe_drums_bandes(source)


def _transcribe_drums_bandes(source: Path) -> dict:
    """Transcrit un stem de batterie en frappes datées, par bandes de fréquences.

    Retourne `{"pieces": [...], "hits": [[instant, index de pièce, vélocité]]}`,
    les instants en secondes depuis le début du chant et dans le temps du
    contenu — à vitesse 1. Le client divise par le taux de lecture, exactement
    comme `BeatGrid.withRate` le fait pour les temps.

    Ne lève jamais. Un chant sans transcription reste jouable : il garde son
    stem audio, ce qui est déjà tout ce qu'il avait.

    **Deux pièces sont rendues : grosse caisse et charleston.** Ni caisse
    claire, ni cymbale, ni tom, ni ride. `DRUM_PIECES` les garde toutes —
    l'index d'une pièce fait partie du format stocké et la liste ne se réordonne
    pas — mais rien ne les émet.

    Ce n'est pas une étape qui resterait à écrire, c'est un constat de mesure,
    et il a coûté cinq formulations successives : énergies brutes comparées
    entre bandes, parts d'un étalon par bande, regroupement en événements,
    éclat du spectre coupé au meilleur endroit, forme spectrale complète
    partitionnée puis lissée sur la mesure. Toutes séparent parfaitement un
    motif de synthèse — F1 de 1,00 — et **échouent différemment sur chaque stem
    réel** : sur l'un les deux populations rendues sont spectralement
    identiques et le tri se fait à pile ou face, sur l'autre le partitionnement
    ne trouve qu'une famille, sur le troisième il en trouve deux dont la plus
    peuplée à 82 % serait la caisse claire. Échouer autrement à chaque fois
    n'est pas le signe d'un mauvais réglage mais d'une information absente : la
    caisse claire d'un stem séparé n'est pas distinguable de la grosse caisse
    par le spectre, parce qu'elle sonne presque toujours pendant elle et que le
    bas du spectre écrase le reste.

    Une caisse claire posée au mauvais endroit s'entend immédiatement ; une
    caisse claire absente s'oublie. D'où ce choix : ne rendre que ce qui est
    mesurable. La voie qui lèverait la limite n'est pas un sixième critère mais
    un modèle qui séparerait le stem de batterie en sous-stems par pièce — on
    retomberait alors sur la détection d'attaques dans un signal à une seule
    pièce, qui, elle, fonctionne.

    **La cymbale tombe sous le même constat, et il a coûté une correction
    inutile.** Elle se distinguait de la charleston par la traîne : le temps que
    l'aigu met à retomber de dix décibels sous son sommet. Le contrôle qui
    aurait dû être fait dès le début l'a démolie — aux quarante instants où la
    bande aiguë est la plus forte de chaque chant, là où les vraies cymbales
    sont forcément, on rendait **0, 1 et 0 cymbales sur 40**. Le mécanisme est
    net : un seuil à un dixième du sommet *monte avec la frappe*, donc une
    frappe forte l'atteint tout de suite. Mesuré, la traîne rendue valait 17 ms
    sur les frappes les plus fortes et 67 à 151 ms sur les plus faibles — le
    critère mesurait la force, exactement à l'envers de son intention.

    Quatre reformulations ont suivi, toutes indépendantes de l'échelle : le
    niveau restant à 90–140 ms rapporté à l'attaque, le même sur une fenêtre
    tardive, le dégagement au-dessus de ce qui résonnait déjà, le corps grave à
    l'attaque. Aucune ne sépare, et le **signe s'inverse d'un chant à l'autre**
    (0,002 → 0,145 sur l'un, 0,028 → 0,020 sur l'autre) : c'est la signature
    d'un indicateur qui ne mesure pas la chose. La raison est physique et elle
    est suffisante — la charleston rejoue toutes les 120 à 220 ms, si bien que
    toute fenêtre assez longue pour voir traîner une cymbale contient déjà une à
    trois frappes suivantes. On ne mesure pas la traîne d'une cymbale, on
    mesure la charleston d'après.

    Une cymbale posée au mauvais endroit s'entend beaucoup : l'échantillon est
    long et fort. Tout le métal ressort donc en charleston, une couleur en
    moins et pas une frappe en trop. La voie qui lèverait la limite est la même
    que pour la caisse claire — des sous-stems par pièce.

    Les autres limites, mesurées sur stem réel :

    - Une **charleston frappée pendant qu'une cymbale résonne** se perd dans
      cette résonance : environ une sur cinq y passe. C'est la même bande de
      fréquences, et rien ne les y sépare.
    - Un stem qui ne contiendrait **aucune cymbale** rendrait des charlestons
      fantômes : le clic d'attaque d'une grosse caisse monte jusque dans le
      5–11 kHz, et faute de vraie charleston à quoi le comparer, il en devient
      une. Le cas ne se présente pas sur une vraie batterie ; il se présenterait
      sur un pack de stems dont seule la grosse caisse aurait été rangée ici.

    Le résultat reste juste dans le temps, et c'est ce qui compte : le placement
    fait reconnaître un morceau, pas le nombre de pièces du kit.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call("transcribe_drums", {"wav_path": str(source)})

    import librosa
    import numpy as np

    vide = {"pieces": list(DRUM_PIECES), "hits": []}

    log.info("Transcription de la batterie de %s...", source)
    try:
        y, sr = librosa.load(str(source), sr=_SR, mono=True)
        if y.size < sr // 2:
            log.warning("Stem de batterie trop court (%d échantillons)", y.size)
            return vide

        mel = librosa.feature.melspectrogram(
            y=y, sr=sr, n_fft=_N_FFT, hop_length=_HOP, n_mels=_N_MELS, fmax=sr / 2
        )
        centres = librosa.mel_frequencies(n_mels=_N_MELS, fmin=0.0, fmax=sr / 2)
        bornes = _bornes_mel(centres, np)

        enveloppes = np.atleast_2d(
            librosa.onset.onset_strength_multi(
                S=librosa.power_to_db(mel, ref=np.max), sr=sr, channels=bornes
            )
        )
        if enveloppes.shape[0] <= max(_CANAUX):
            log.warning("Bandes d'analyse indisponibles sur ce stem")
            return vide

        # Chaque enveloppe est rapportée à son propre 99,5ᵉ centile : sans cela
        # les trois bandes ne seraient pas comparables — le grave d'une batterie
        # porte dix fois l'énergie de l'aigu — et tout se déciderait sur le seul
        # niveau absolu.
        normees = {c: _normaliser(enveloppes[c], np) for c in _CANAUX}

        # Énergie moyenne de chaque bande, trame par trame — les quatre, le
        # corps compris. Sert à reconnaître le métal et à donner la vélocité ;
        # le spectrogramme mel ne sera plus relu ensuite.
        bandes = np.stack([
            mel[bornes[k]:bornes[k + 1]].mean(axis=0) for k in range(len(bornes) - 1)
        ])

        # Ce que chaque bande atteint de mieux sur le chant. Les planchers de
        # validité s'expriment en parts de ces étalons, jamais en énergies
        # brutes : d'un chant à l'autre les échelles n'ont rien de commun.
        etalons = [
            max(float(np.percentile(bandes[k], 99.9)), 1e-12) for k in range(4)
        ]

        fenetre = max(1, round(_FENETRE_S * sr / _HOP))
        attente = max(1, round(_TEMPS_MORT_S * sr / _HOP))
        voisinage = max(1, round(_GROUPE_S * sr / _HOP))

        brutes: list[tuple[int, int, float]] = []

        # Le bas du spectre : une frappe, un événement. Les attaques du grave et
        # du médium sont fondues avant d'être nommées, sans quoi la même frappe
        # ressortirait deux fois.
        for trame in _evenements(
            _pics(normees[_GRAVE], attente, librosa, np),
            _pics(normees[_MEDIUM], attente, librosa, np),
            voisinage,
        ):
            if not _est_une_frappe(trame, bandes, etalons, fenetre, np):
                continue
            niveau = float(np.sqrt(bandes[_GRAVE, trame:trame + fenetre].max()))
            brutes.append((trame, DRUM_PIECES.index("kick"), niveau))

        # Le métal, à part : une charleston peut sonner en même temps qu'une
        # grosse caisse, et rien ne l'oblige à disputer quoi que ce soit. Tout
        # le métal ressort en charleston — voir le docstring : la cymbale n'est
        # pas séparable de la charleston sur un stem mélangé.
        for trame in _pics(normees[_AIGU], attente, librosa, np):
            trame = int(trame)
            part = bandes[_AIGU, trame:trame + fenetre].mean() / etalons[_AIGU]
            if part < _PLANCHERS[_AIGU]:
                continue
            niveau = float(np.sqrt(bandes[_AIGU, trame:trame + fenetre].max()))
            brutes.append((trame, DRUM_PIECES.index("hihat"), niveau))

        if not brutes:
            log.info("Aucune frappe détectée dans %s", source.name)
            return vide

        hits = _assembler(brutes, sr, librosa, np)
        log.info("Batterie : %d frappes détectées", len(hits))
        return {"pieces": list(DRUM_PIECES), "hits": hits}

    except Exception:
        log.exception("Transcription de la batterie impossible pour %s", source)
        return vide


# --- Réglages de la basse -----------------------------------------------------
#
# La basse ne s'analyse pas comme la batterie, et pas seulement parce qu'elle a
# une hauteur : ce qu'on cherche n'est plus un instant mais un **intervalle**,
# avec un début, une fin et une note. Le détecteur d'attaques n'y suffit pas et
# n'y est même pas le premier outil — c'est la hauteur qui découpe, et l'attaque
# qui vient trancher les cas qu'elle ne voit pas.

#: Bornes de recherche de la fondamentale, en hertz.
#:
#: Une basse à cinq cordes descend au si 0 (30,9 Hz) ; en dessous il n'y a que du
#: ronflement et de la fuite de grosse caisse. En haut, 400 Hz laisse deux
#: octaves et demie au-dessus du mi grave — largement de quoi contenir une
#: basse qui monte, et assez bas pour qu'une bavure de guitare n'y entre pas.
_BASSE_FMIN, _BASSE_FMAX = 30.0, 400.0

#: Fenêtre d'analyse de `pyin`, en échantillons. Elle doit contenir au moins
#: deux périodes de `_BASSE_FMIN` : à 22 050 Hz et 30 Hz, cela fait 1 470, d'où
#: 2 048 comme première puissance de deux au-dessus.
_BASSE_FRAME = 2048

#: Saut d'analyse, en échantillons — 11,6 ms à 22 050 Hz.
#:
#: Quatre fois le saut de la batterie, et c'est délibéré : `pyin` coûte cent
#: fois une enveloppe d'attaque, et une note de basse ne se place pas au
#: millième de seconde comme une frappe. Mesuré sur sept chants réels, l'analyse
#: tourne à 0,27 fois le temps réel — une minute et demie pour un chant de six.
_BASSE_HOP = 256

#: Largeur du filtre médian sur la hauteur, en trames (5 → 58 ms).
#:
#: Un médian, jamais une moyenne : il absorbe un saut d'octave isolé sans
#: déplacer les frontières entre notes, là où une moyenne ferait glisser la
#: hauteur d'une note sur sa voisine. Mesuré sur stems réels, la hauteur est
#: déjà très stable à l'intérieur d'un segment voisé — écart-type médian de 0,06
#: à 0,45 demi-ton — donc cinq trames suffisent largement.
_BASSE_LISSAGE = 5

#: Durée en deçà de laquelle une note n'en est pas une, en secondes.
#:
#: Presque toujours un artefact de séparation. Le risque symétrique est faible :
#: une double-croche vaut 110 ms à 136 BPM.
_BASSE_DUREE_MIN = 0.060

#: Niveau minimal d'une note, rapporté à ce que le stem atteint de mieux.
#:
#: Même rôle que `_PLANCHERS` sur la batterie, et pour la même raison mesurée :
#: `pyin` déclare voisées des trames de quasi-silence — sur un stem acoustique,
#: 38 % des trames voisées sont à plus de 40 dB sous le sommet. Sans plancher,
#: un chant calme rend des notes de vélocité 1 qu'on ne jouerait jamais mais
#: qui faussent la référence de vélocité de toutes les autres.
_BASSE_PLANCHER = 0.02

#: Hauteur minimale d'une attaque qui coupe une note en deux.
#:
#: Ce seuil ne sert **qu'aux notes répétées à la même hauteur** : partout
#: ailleurs c'est le changement de hauteur qui découpe. Il est réglé haut, et
#: c'est un choix assumé — mesuré sur trois stems, descendre à 0,10 multiplie
#: par trois le nombre de notes rendues, ce qui n'est pas du jeu retrouvé mais
#: de l'ondulation d'enveloppe prise pour des repiquages. Le risque est
#: asymétrique, exactement comme sur la batterie : une note coupée en deux
#: s'entend comme un bégaiement, une répétition manquée s'entend comme une note
#: tenue — et une note tenue est ce que la basse fait la moitié du temps.
_BASSE_DELTA_ATTAQUE = 0.20

#: Espacement minimal entre deux attaques retenues, en secondes. Même valeur et
#: même raison que le regroupement des frappes : relancer un échantillon de
#: basse 50 ms après le précédent ne s'entend pas comme deux notes.
_BASSE_ESPACEMENT = 0.060

#: Espacement minimal entre deux **débuts de notes**, en secondes.
#:
#: Dit autrement, la règle qui fait tenir tout ce module : *une note doit
#: pratiquement avoir fini avant que la suivante commence*. Une frontière qui
#: arrive plus tôt n'ouvre pas de note, elle est absorbée, et les deux paliers
#: n'en font qu'un.
#:
#: C'est le correctif d'un défaut que la première version portait sans le voir :
#: sur les huit stems de la bibliothèque, **30 % des notes tombaient à moins de
#: 120 ms de la précédente**, et le mode de la distribution se trouvait juste
#: au-dessus du plancher de durée — la forme caractéristique d'une découpe qui
#: déborde. Ces paires-là ne sont pas deux notes : 81 % d'entre elles sont sur
#: **le même degré**, contiguës, et — le fait qui tranche — elles portent la
#: **même vélocité** (écart médian de 0 sur 127) pour des durées de 93 puis
#: 139 ms. Un vrai repiquage creuserait le niveau puis le relancerait ; ici il
#: ne bouge pas. C'est une note tenue coupée en deux, donc un bégaiement.
#:
#: **130 ms parce que la mesure y montre un genou**, pas parce que le chiffre
#: est rond. Sur quatre chants balayés de 0 à 250 ms, le nombre de notes trop
#: rapprochées s'effondre jusqu'à 130 (324 → 18, 445 → 40, 76 → 26, 613 → 73)
#: puis ne bouge plus, alors que le nombre de notes retirées, lui, continue de
#: monter. Au-delà de 130 ms la règle a fini de corriger le défaut et commence à
#: manger de la musique.
#:
#: **Le tempo n'entre pas dans ce seuil**, et le faire entrer a été essayé puis
#: retiré. L'idée se défendait : une double-croche est la durée musicalement
#: juste, et un plancher fixe ne peut pas convenir à tous les tempos. Mais la
#: mesure a démoli l'exemple qui la motivait. Le chant réputé lent — 71,8 BPM
#: affichés — porte une grille qui bat à **418 ms, soit 143,5 BPM** : sa
#: double-croche vaut donc 104 ms et non 209. Sur les trois chants de la
#: bibliothèque qui ont une grille, elle vaut 104 à 116 ms, toujours sous ce
#: plancher. La règle « le plus grand des deux » n'aurait rien changé nulle part,
#: pour le prix de rendre `grid_confidence` circulaire.
#:
#: Le vrai défaut que l'écoute signalait est ailleurs, et il est décrit dans
#: `docs/transcription.md` : sur ce chant précis, les notes de basse ne tombent
#: sur **aucune** subdivision de la grille au-delà du hasard.
_BASSE_ESPACEMENT_NOTES = 0.130

#: Ce à quoi le niveau doit être retombé pour qu'une note compte comme finie,
#: rapporté à son propre sommet.
#:
#: L'espacement seul ne suffit pas, et il faut dire pourquoi : *pratiquement
#: finir* est une affaire de niveau, pas de durée. Un bassiste qui joue deux
#: notes piquées à 90 ms d'intervalle joue bien deux notes — simplement, entre
#: les deux, le son est retombé. Une frontière rapprochée n'est donc absorbée
#: que si la note qui précède **sonne encore**.
#:
#: Le drapeau de voisement de `pyin` ne peut pas rendre ce service : sa fenêtre
#: dure 93 ms, si bien qu'un blanc de 50 ms ne lui apparaît pas toujours comme
#: du silence — mesuré sur le motif de synthèse, il n'en voit que quatorze sur
#: vingt et un. L'enveloppe, elle, les voit tous.
#:
#: **0,70 parce que c'est le plus petit seuil qui rende le motif connu exact.**
#: Sur le motif de synthèse, dont chaque note est suivie de 50 ms de blanc, le
#: creux mesuré ne dépasse jamais 0,69 du sommet ; à 0,70 les trente-deux notes
#: sortent à leur place, aucune perdue, aucune inventée, là où l'espacement
#: seul en déplaçait treize. Sur les stems réels, où ces frontières rapprochées
#: sont au contraire presque toutes fausses, le creux médian vaut 0,86 à 0,92 :
#: les deux populations se séparent, et 0,70 tombe entre elles.
_BASSE_EXTINCTION = 0.70

#: Sur quelle durée regarder le niveau juste avant une frontière, en secondes.
#:
#: C'est l'**approche** de la frontière qui compte, pas la note entière : ce
#: qu'on demande est « la note est-elle retombée *à cet instant* », et le début
#: d'une note est de toute façon bas, puisqu'elle y monte. Trente-cinq
#: millisecondes, soit trois trames — assez pour attraper le creux d'un blanc
#: bref, trop peu pour aller chercher celui de la note d'avant.
_BASSE_APPROCHE = 0.035

#: Distance maximale entre une frontière de palier et l'attaque sur laquelle la
#: recaler, en secondes.
#:
#: Quarante millisecondes couvrent tout le retard mesuré de `pyin` — seize en
#: médiane, trente-neuf au 90ᵉ centile sur un motif dont on connaît les instants
#: — et restent loin d'une double-croche, qui vaut 110 ms à 136 BPM : le
#: recalage ne peut donc pas attraper l'attaque de la note d'à côté.
_BASSE_CALAGE = 0.040


def transcribe_bass(source: Path, *, methode: str = "pyin") -> dict:
    """Transcrit un stem de basse en notes datées — dispatcher.

    Délègue à `_transcribe_bass_pyin` (`methode="pyin"`, défaut) ou
    `transcribe_bass_crepe` (`methode="crepe_notes"`). Chaque implémentation
    gère sa propre délégation vers le moteur ; ce dispatcher n'y touche pas
    lui-même.

    `methode` vient du réglage `bass_transcriber` (table `settings`, lu par
    `transcrire_basse` dans `services/transcription_service.py`) — un choix
    utilisateur, pas de configuration de déploiement. Toute valeur qui n'est
    pas `"crepe_notes"` vaut `"pyin"` : un réglage mal orthographié ne doit
    jamais faire échouer une transcription.

    TODO(licence): la voie `crepe_notes` dépend de `madmom` (CC BY-NC-SA) —
    voir `asaph/transcriber_bass_crepe.py` et `docs/transcription.md`.
    """
    if methode == "crepe_notes":
        from .transcriber_bass_crepe import transcribe_bass_crepe

        resultat = transcribe_bass_crepe(source)
        if resultat["notes"]:
            return resultat
        log.warning("crepe_notes indisponible ou sans notes ; repli sur pyin.")
    return _transcribe_bass_pyin(source)


def _transcribe_bass_pyin(source: Path) -> dict:
    """Transcrit un stem de basse en notes datées, via `pyin`.

    Retourne `{"notes": [[instant, durée, note MIDI, vélocité]]}`, instants et
    durées en secondes, dans le temps du contenu — à vitesse 1, comme la
    batterie. Ne lève jamais.

    ## Comment une note est découpée

    `librosa.pyin` rend une fondamentale et un drapeau de voisement par trame.
    Trois choses en font des notes :

    1. **La hauteur découpe.** Un filtre médian sur cinq trames, puis l'arrondi
       au demi-ton : chaque palier de hauteur est une note candidate. Sur les
       stems mesurés, ces paliers suffisent presque à eux seuls — 382 paliers
       voisés pour 388 notes finales sur un chant.
    2. **L'attaque tranche ce que la hauteur ne voit pas**, c'est-à-dire deux
       notes répétées sur le même degré. C'est son seul rôle, d'où un seuil
       volontairement sévère.
    3. **L'espacement recolle ce que la découpe a cassé.** Une note doit
       pratiquement avoir fini avant que la suivante commence : deux frontières
       plus proches que 130 ms n'en font qu'une, *sauf* si le niveau
       est retombé entre les deux, auquel cas la note s'est bien terminée et la
       suivante a le droit d'exister. C'est la règle qui empêche une note tenue
       de sortir en deux morceaux, et elle est arrivée après coup, quand la
       bibliothèque a montré 30 % de notes collées à leur voisine.
    4. **Le niveau et la durée valident.** En dessous du plancher, on est dans
       le bruit ; en dessous de 60 ms, dans l'artefact — ce qui ne concerne plus
       que les notes qu'un silence a fermées, l'espacement ayant absorbé les
       autres.

    ## Ce que la mesure a démenti

    L'accord avec la grille rythmique **ne peut pas arbitrer le seuil
    d'attaque**, et il faut le dire parce que c'est le juge qu'on emploierait
    spontanément. Il monte quand on découpe moins — 54 % → 71 % sur un chant en
    supprimant toute découpe — pour une raison mécanique et non musicale : moins
    de notes, c'est plus de notes commençant sur un changement de hauteur, et un
    changement de hauteur tombe sur un temps. La mesure récompense la
    sous-détection. Elle reste bonne pour ce qu'elle sait faire — dire si une
    transcription tient globalement la route — et c'est à ce titre seul que
    `grid_confidence` s'applique aux notes comme aux frappes.

    ## Limites connues

    - **Aucune polyphonie.** `pyin` rend une hauteur par trame. Un accord de
      basse, une double corde, une octave jouée : une seule note en sortira. Ce
      n'est pas gênant sur une basse, ce le serait sur une guitare — raison pour
      laquelle la guitare n'est pas transcrite.
    - **La qualité du stem plafonne tout.** Sur une captation dense, la basse
      hérite du bas du piano et rend des notes qui n'existent pas.
    - **Rien au-dessus de sept notes par seconde.** L'espacement minimal est un
      plafond de débit assumé : une vraie course de double-croches à 136 BPM
      (110 ms) en ressortira liée. C'est le prix payé pour ne pas bégayer sur
      les notes tenues, qui sont la moitié de ce que joue une basse.
    - **Il reste des bégaiements là où `pyin` perd le voisement.** Un blanc de
      quelques trames au milieu d'une note tenue rouvre une frontière que
      l'espacement n'a pas le droit d'absorber — mesuré, entre 18 et 73 par
      chant, contre dix fois plus avant la règle.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call("transcribe_bass", {"wav_path": str(source)})

    import librosa
    import numpy as np

    vide: dict = {"notes": []}

    log.info("Transcription de la basse de %s...", source)
    try:
        y, sr = librosa.load(str(source), sr=_SR, mono=True)
        if y.size < sr // 2:
            log.warning("Stem de basse trop court (%d échantillons)", y.size)
            return vide

        f0, voise, _ = librosa.pyin(
            y, fmin=_BASSE_FMIN, fmax=_BASSE_FMAX, sr=sr,
            frame_length=_BASSE_FRAME, hop_length=_BASSE_HOP,
        )
        if f0 is None or len(f0) == 0:
            return vide

        hauteurs = _hauteurs_lissees(f0, voise, librosa, np)
        rms = librosa.feature.rms(
            y=y, frame_length=_BASSE_FRAME, hop_length=_BASSE_HOP
        )[0][: len(hauteurs)]

        paliers = _paliers(
            hauteurs, rms, _attaques_basse(y, sr, librosa, np), sr, np
        )
        brutes = _valider(paliers, hauteurs, rms, np)
        if not brutes:
            log.info("Aucune note détectée dans %s", source.name)
            return vide

        notes = _assembler_notes(brutes, sr, np)
        log.info("Basse : %d notes détectées", len(notes))
        return {"notes": notes}

    except Exception:
        log.exception("Transcription de la basse impossible pour %s", source)
        return vide


#: Les 12 noms de note, indexés par classe de hauteur (0 = do). Dupliqué de
#: `audio_analyzer._NOTE_NAMES` plutôt qu'importé : ce module ne dépend de
#: rien d'autre que Python pur en dehors du corps de ses fonctions, et douze
#: chaînes ne valent pas un couplage entre modules.
_NOMS_NOTES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


def bass_notes_from_chords(
    chords: Sequence[Sequence],
    downbeats: Sequence[float],
    fin: float,
    *,
    active: Sequence[Sequence[float]] = (),
) -> list:
    """Notes de basse plausibles à partir d'une grille d'accords — la
    fondamentale de l'accord actif, posée à chaque temps fort **et à chaque
    changement d'accord**, tenue jusqu'à la suivante. Même format de retour
    que `transcribe_bass` : liste de `[instant, durée, midi, vélocité]`.

    **Exploration (Lot D).** Ce n'est pas une ligne de basse rejouée : aucune
    vraie note jouée n'est mesurée ici, seulement la racine harmonique tenue.
    Pensé comme filet de sécurité pour les stems dont ni `pyin` ni
    `crepe_notes` ne peuvent rien tirer — voir `audio_analyzer.detect_chords`
    et `docs/transcription.md`.

    `chords` : la sortie de `detect_chords` (`[[début, fin, label], ...]`).
    `downbeats` : les temps forts de la grille rythmique. `fin` : durée totale
    du morceau, pour donner une fin à la dernière note.

    Les notes se posent sur l'union des temps forts et des débuts d'accord,
    pas sur les seuls temps forts : mesuré sur trois chants, 29 %, 34 % et
    91 % des accords détectés commencent ailleurs qu'en début de mesure, et
    s'en tenir aux temps forts revenait à jeter ce que la détection venait de
    trouver — la basse restait sur l'accord précédent une demi-mesure durant.
    Les deux sources tombent sur des temps de la même grille, donc l'union ne
    fabrique pas de notes trop courtes : au plus serré, un temps.

    Le prix en est connu et accepté : les attaques passent de 30,3 à 42,6 par
    minute sur *Grand Dieu*, le chant aux 91 %, et sa durée médiane de note de
    1,86 s à 1,37 s. Une piste existe si ça devait gêner — **lier les
    fondamentales répétées** plutôt que les refrapper ramènerait *Grand Dieu*
    à 14,1 attaques par minute, moitié moins qu'avant même ce changement, sans
    rien perdre de l'harmonie. Non essayée à l'oreille.

    `active` : les intervalles où le stem de basse joue vraiment
    (`detect_stem_activity`). Sans lui, la fondamentale se poserait sur
    **chaque** temps fort du chant, intro et ponts compris — là où le groupe
    joue mais où le bassiste, lui, se tait. Une liste vide ne filtre donc
    rien : elle veut dire « on ne sait pas où il jouait », pas « il ne jouait
    nulle part », et il vaut mieux une basse de trop qu'un chant muet.

    Ne lève jamais : une grille ou des accords absents rendent une liste vide.
    """
    if not chords or not downbeats:
        return []

    poses = itertools.chain(downbeats, (debut for debut, _, _ in chords))
    temps = sorted({round(t, 4) for t in poses if 0 <= t < fin}) + [fin]
    notes = []
    for debut, prochain in itertools.pairwise(temps):
        duree = prochain - debut
        if duree <= 0:
            continue
        label = _accord_actif(chords, debut)
        if label is None:
            continue
        if active and not _dans_un_intervalle(active, debut):
            continue
        notes.append([round(debut, 4), round(duree, 4), _fondamentale_midi(label), 80])
    return notes


def _dans_un_intervalle(intervalles: Sequence[Sequence[float]], instant: float) -> bool:
    """Vrai si `instant` tombe dans l'un des intervalles `[début, fin]`."""
    return any(debut <= instant < fin for debut, fin in intervalles)


def _accord_actif(chords: Sequence[Sequence], instant: float) -> str | None:
    """Le label de l'accord qui couvre `instant`, ou `None` hors grille."""
    for debut, fin, label in chords:
        if debut <= instant < fin:
            return label
    return None


def _fondamentale_midi(label: str) -> int:
    """Note MIDI de la fondamentale d'un accord, dans l'octave des
    échantillons de basse du projet (28-39, voir `asaph/web/src/audio/basses.ts`)."""
    nom = label.removesuffix("m")
    midi = 24 + _NOMS_NOTES.index(nom)
    return midi + 12 if midi < 28 else midi


def grid_confidence(
    instants: Sequence[float],
    beats: Sequence[float],
    *,
    tolerance: float = _TOLERANCE_GRILLE,
) -> float | None:
    """Part des événements qui tombent sur une double-croche de la grille.

    Python pur, sans `numpy` : la confiance se calcule dans le processus qui
    stocke la transcription, lequel n'a aucune raison d'avoir le moteur installé.

    C'est un indicateur **indirect**, et il faut le dire tel quel dans
    l'interface : il mesure autant la rigueur du batteur que la nôtre. Un
    enregistrement joué au clic donne un score élevé et une transcription
    fiable ; une captation libre donne un score bas sans que la transcription
    soit forcément mauvaise. Ce qu'il sait faire, c'est trier ce qu'on peut
    utiliser sans écouter de ce qu'il faut vérifier avant dimanche.

    Retourne `None` quand il n'y a rien à comparer — pas d'événement, ou pas de
    grille. Un score de zéro dirait « c'est faux » ; l'absence dit « on ne sait
    pas », et ce n'est pas la même chose à afficher.
    """
    if not instants or len(beats) < 2:
        return None

    croches: list[float] = []
    for debut, fin in itertools.pairwise(beats):
        pas = (fin - debut) / 4.0
        croches.extend(debut + i * pas for i in range(4))
    croches.append(beats[-1])

    dedans = 0
    for t in instants:
        rang = bisect.bisect_left(croches, t)
        voisins = croches[max(0, rang - 1):rang + 1]
        if any(abs(t - c) <= tolerance for c in voisins):
            dedans += 1
    return dedans / len(instants)


# --- Découpage du spectre -----------------------------------------------------


def _bornes_mel(centres, np) -> list[int]:
    """Traduit `_BORNES_HZ` en rangs de bandes mel, strictement croissants.

    Le banc mel est presque linéaire sous 1 kHz : la bande grave n'y occupe
    qu'une poignée de rangs. Le `max(precedent + 1, ...)` garantit qu'aucune
    bande ne soit vide, faute de quoi une moyenne sur zéro rang donnerait `nan`
    et contaminerait tout le reste.
    """
    bornes: list[int] = []
    for hz in _BORNES_HZ:
        rang = int(np.searchsorted(centres, hz))
        rang = min(rang, len(centres))
        if bornes:
            rang = max(rang, bornes[-1] + 1)
        bornes.append(rang)
    return bornes


def _normaliser(enveloppe, np):
    """Rapporte une enveloppe à son 99,5ᵉ centile, jamais à son maximum.

    Le maximum d'une enveloppe d'attaque est un accident : un seul coup de
    cymbale sur tout le morceau écraserait les cinq cents autres frappes sous
    le seuil de détection.
    """
    reference = float(np.percentile(enveloppe, 99.5))
    if reference <= 0:
        return np.zeros_like(enveloppe)
    return enveloppe / reference


def _pics(enveloppe, attente: int, librosa, np):
    """Maxima locaux d'une enveloppe, espacés d'au moins `attente` trames.

    Le rembourrage de silence aux deux bouts n'est pas cosmétique. La détection
    compare chaque trame à la moyenne des `_MOYENNE` qui l'entourent ; faute de
    passé, les 116 premières millisecondes du morceau ne sont jamais examinées.
    Or un chant qui démarre sur une grosse caisse au premier temps la place très
    exactement là, et cette frappe-là est celle qu'on remarque si elle manque.
    """
    if enveloppe.size < 2:
        return np.array([], dtype=int)
    marge = _MOYENNE + _VOISINAGE
    rembourree = np.pad(enveloppe, marge)
    pics = librosa.util.peak_pick(
        rembourree,
        pre_max=_VOISINAGE, post_max=_VOISINAGE,
        pre_avg=_MOYENNE, post_avg=_MOYENNE,
        delta=_DELTA, wait=attente,
    )
    pics = np.asarray(pics, dtype=int) - marge
    return pics[(pics >= 0) & (pics < enveloppe.size)]


# --- Classification -----------------------------------------------------------


def _evenements(graves, mediums, voisinage: int) -> list[int]:
    """Fond les attaques du grave et du médium en une liste d'instants uniques.

    Deux attaques séparées de moins de `voisinage` trames décrivent la même
    frappe vue par deux bandes. On garde la plus précoce : c'est celle qui porte
    l'instant réel de l'impact, les bandes hautes s'allumant toujours un peu
    après.
    """
    evenements: list[int] = []
    for trame in sorted({int(t) for t in graves} | {int(t) for t in mediums}):
        if not evenements or trame - evenements[-1] > voisinage:
            evenements.append(trame)
    return evenements


def _est_une_frappe(trame: int, bandes, etalons: list[float], fenetre: int, np) -> bool:
    """Décide si un événement du bas du spectre est une frappe à rendre.

    Deux rejets, et deux seulement :

    1. **Le bruit de fond.** L'enveloppe d'attaque se calcule sur des décibels,
       or dans un passage presque muet les décibels s'agitent énormément pour
       rien. Aucune des deux bandes basses n'atteignant son plancher, il n'y a
       pas de frappe — un stem dont la batterie n'entre qu'à la quatre-vingt-
       dixième seconde rendait quatre-vingts « grosses caisses » de vélocité 1
       avant la première.
    2. **Le métal.** Une cymbale fait vibrer tout le spectre et déclenche aussi
       les détecteurs du bas. Mais son énergie **culmine** au-dessus de 400 Hz,
       ce qu'aucune grosse caisse ne fait. La comparaison porte sur les énergies
       brutes des quatre bandes, sans normalisation d'aucune sorte : c'est une
       question de forme, et la forme n'a pas besoin d'échelle commune. La bande
       aiguë rend déjà cette frappe de son côté.
    """
    energies = [float(bandes[k, trame:trame + fenetre].mean()) for k in range(4)]

    sous_le_bruit = all(
        energies[k] / etalons[k] < _PLANCHERS[k] for k in (_GRAVE, _MEDIUM)
    )
    if sous_le_bruit:
        return False

    return int(np.argmax(energies)) < _CORPS


# --- Découpage de la basse en notes -------------------------------------------


def _hauteurs_lissees(f0, voise, librosa, np):
    """Hauteurs en demi-tons MIDI, lissées, `nan` là où rien ne sonne.

    Le lissage porte sur la hauteur **avant** l'arrondi : arrondir puis lisser
    reviendrait à voter entre deux demi-tons voisins, et une note posée pile
    entre les deux — un enregistrement légèrement désaccordé — se mettrait à
    papillonner d'un palier à l'autre au gré du bruit.
    """
    from scipy.ndimage import median_filter

    midi = librosa.hz_to_midi(np.where(np.isfinite(f0), f0, np.nan))
    midi = np.where(np.asarray(voise, dtype=bool) & np.isfinite(midi), midi, np.nan)
    lisse = median_filter(
        np.nan_to_num(midi, nan=0.0), size=_BASSE_LISSAGE, mode="nearest"
    )
    return np.where(np.isnan(midi), np.nan, lisse)


def _attaques_basse(y, sr: int, librosa, np) -> set[int]:
    """Trames où la basse est franchement repiquée.

    L'enveloppe est rapportée à son propre 99,5ᵉ centile, comme celles de la
    batterie et pour la même raison : d'un chant à l'autre les échelles n'ont
    rien de commun, et un seuil absolu ne voudrait rien dire.

    `fmax` coupe l'enveloppe à 500 Hz. Au-dessus, ce qu'on entendrait serait la
    fuite des autres instruments dans le stem, dont les attaques n'ont aucune
    raison de coïncider avec celles du bassiste.

    `n_fft` vaut 1 024 et non les 2 048 de `pyin`, et cela se mesure. Une
    fenêtre est **centrée** : à 2 048 échantillons elle dure 93 ms, si bien
    qu'elle voit une attaque quarante-six millisecondes avant qu'elle ait lieu
    et que l'enveloppe monte trop tôt. Sur un motif dont on connaît les instants,
    cela plaçait les attaques trente millisecondes en avance, et en dédoublait
    la moitié — un pic à l'entrée de la note dans la fenêtre, un autre quand
    elle l'emplit. À 1 024 la pré-écoute tombe à vingt-trois millisecondes.
    """
    force = librosa.onset.onset_strength(
        y=y, sr=sr, hop_length=_BASSE_HOP, n_fft=1024, fmax=500
    )
    reference = float(np.percentile(force, 99.5))
    if reference <= 0:
        return set()

    marge = _MOYENNE + _VOISINAGE
    pics = librosa.util.peak_pick(
        np.pad(force / reference, marge),
        pre_max=_VOISINAGE, post_max=_VOISINAGE,
        pre_avg=_MOYENNE, post_avg=_MOYENNE,
        delta=_BASSE_DELTA_ATTAQUE,
        wait=max(1, round(_BASSE_ESPACEMENT * sr / _BASSE_HOP)),
    )
    return {int(p) - marge for p in pics}


def _est_eteinte(rms, debut: int, frontiere: int, approche: int, np) -> bool:
    """La note ouverte en `debut` a-t-elle fini de sonner en `frontiere` ?

    Le creux des dernières trames avant la frontière, rapporté au sommet atteint
    **avant** ces dernières trames. Deux notes piquées laissent le niveau
    retomber entre elles ; une note tenue coupée en deux par une fausse attaque,
    non.

    Le sommet exclut l'approche, et c'est tout le sel : *finir* suppose d'avoir
    culminé. Mesuré sur le sommet complet, le test se laissait berner par une
    enveloppe qui **monte** — sur le flanc d'une vraie attaque, le creux est
    évidemment sous le sommet, et un moignon posé là se faisait déclarer éteint.
    Il en restait quarante-deux par chant, tous de la même forme : sept trames à
    vélocité 14 juste avant la vraie note.

    Une frontière trop proche du début pour laisser voir un sommet n'est donc
    jamais une extinction : rien n'y a encore sonné.
    """
    if frontiere - approche <= debut:
        return False
    creux = float(np.min(rms[frontiere - approche:frontiere + 1]))
    sommet = float(np.max(rms[debut:frontiere - approche]))
    return sommet > 0 and creux / sommet < _BASSE_EXTINCTION


def _montee(rms, frontiere: int, approche: int, np) -> float:
    """De combien le niveau monte en franchissant cette frontière.

    Ce qui reste quand l'extinction a dit non : de deux frontières serrées, on
    ne peut pas déduire de leur seule forme laquelle est la vraie attaque, parce
    que les deux cas à départager ont exactement la même — un bas niveau qui
    monte. Un moignon posé au pied d'une attaque et un blanc suivi d'une attaque
    se ressemblent trait pour trait ; ce qui les distingue est **où se trouve la
    montée**, et elle se mesure.

    Écart de niveau et non rapport : à la sortie d'un silence un rapport
    exploserait, et c'est justement le cas où l'on veut comparer sereinement
    deux frontières voisines du même chant.
    """
    avant = rms[max(0, frontiere - approche):frontiere]
    apres = rms[frontiere:frontiere + approche]
    if avant.size == 0 or apres.size == 0:
        return 0.0
    return float(np.max(apres)) - float(np.min(avant))


def _paliers(hauteurs, rms, attaques: set[int], sr: int, np) -> list[tuple[int, int]]:
    """Découpe les hauteurs en intervalles `[début, fin[` assez longs.

    Une frontière tombe à chaque changement de demi-ton, et à chaque attaque
    tombant dans une zone qui sonne. Le silence porte le rang `-1`, ce qui
    interrompt naturellement un palier — une basse qui s'arrête puis reprend la
    même note joue bien deux notes.

    **La hauteur dit quelle note, l'attaque dit quand.** Les deux ne se valent
    pas sur ce point et il ne faut pas les mélanger : `pyin` ne fixe une hauteur
    qu'une fois la corde installée, si bien qu'une frontière de palier arrive en
    retard — mesuré sur un motif dont on connaît les instants, seize
    millisecondes en médiane et jusqu'à quarante. Chaque frontière est donc
    recalée sur l'attaque voisine quand il y en a une. Sans cela toute la
    transcription jouerait légèrement derrière le stem, ce qui est exactement le
    défaut qu'elle existe pour éviter.

    **Une note doit pratiquement finir avant la suivante.** Deux frontières plus
    proches que `_BASSE_ESPACEMENT_NOTES` n'en font qu'une, et celle qui reste
    est celle où le niveau **monte le plus**.

    Garder systématiquement la première ne marche pas, et il a fallu une écoute
    pour le voir : il restait une quarantaine de moignons par chant, sept trames
    à vélocité 14 posées au pied d'une vraie attaque, qui gagnaient l'arbitrage
    en étant simplement arrivés avant. Garder systématiquement la seconde ne
    marche pas non plus — sur une note tenue coupée par une fausse attaque, cela
    ferait jouer la basse cent millisecondes derrière le stem, exactement le
    défaut que tout ce module existe pour éviter.

    Les deux cas ont la même forme et aucune règle de position ne les sépare ; ce
    qui les sépare est **où se trouve la vraie attaque**, et `_montee` la mesure.
    La frontière retenue est donc toujours un instant que la détection a jugé
    être une attaque, jamais un instant inventé.

    Une frontière rapprochée survit tout de même si la note d'avant s'est
    **éteinte** — c'est `_est_eteinte` qui en juge, sur l'enveloppe. Sans cette
    exception une note tenue traverserait un blanc, deux notes piquées n'en
    feraient qu'une, et la première note d'un chant commencerait à zéro au lieu
    de son attaque : mesuré sur le motif de synthèse, treize notes sur
    trente-deux partaient trop tôt.

    La fusion vaut mieux que le rejet, et pas seulement pour les notes qu'elle
    soude : la hauteur et le niveau sont mesurés **après**, sur l'intervalle
    entier. La médiane de hauteur porte donc sur toute la note plutôt que sur son
    attaque bruitée, et la vélocité prend le sommet des deux moitiés.

    Les intervalles trop courts qui restent sont jetés, pas recollés : recoller
    ferait glisser la note voisine sur un instant qui n'est pas le sien. Il n'en
    reste que là où une extinction a rouvert une frontière — partout ailleurs
    l'espacement les a déjà absorbés.
    """
    # En trames et non en secondes arrondies : à 11,6 ms la trame, arrondir
    # 60 ms donne cinq trames, soit 58 — un plancher annoncé qu'on passerait
    # dessous. Le plafond, lui, est exact.
    trames_min = math.ceil(_BASSE_DUREE_MIN * sr / _BASSE_HOP)
    ecart_min = math.ceil(_BASSE_ESPACEMENT_NOTES * sr / _BASSE_HOP)
    approche = max(1, round(_BASSE_APPROCHE * sr / _BASSE_HOP))
    tolerance = max(1, round(_BASSE_CALAGE * sr / _BASSE_HOP))
    arrondies = np.where(np.isnan(hauteurs), -1, np.round(hauteurs)).astype(int)
    n = len(arrondies)

    coupes = [0]
    for i in range(1, n):
        if arrondies[i] != arrondies[i - 1] or (i in attaques and arrondies[i] >= 0):
            coupes.append(i)
    coupes.append(n)

    ordonnees = sorted(attaques)
    calees: list[int] = []
    for coupe in coupes:
        rang = bisect.bisect_left(ordonnees, coupe)
        voisines = ordonnees[max(0, rang - 1):rang + 1]
        proche = min(voisines, key=lambda a: abs(a - coupe), default=None)
        calee = proche if proche is not None and abs(proche - coupe) <= tolerance \
            else coupe
        # Le recalage peut ramener deux frontières au même endroit : la note
        # entre les deux disparaît, ce qui est le bon comportement — c'était
        # une hésitation de `pyin` entre deux trames, pas une note.
        if not calees or calee > calees[-1]:
            calees.append(calee)

    espacees = calees[:1]
    for frontiere in calees[1:]:
        debut = espacees[-1]
        if frontiere - debut >= ecart_min or _est_eteinte(
            rms, debut, frontiere, approche, np
        ):
            espacees.append(frontiere)
        elif _montee(rms, frontiere, approche, np) > _montee(
            rms, debut, approche, np
        ):
            espacees[-1] = frontiere

    intervalles: list[tuple[int, int]] = []
    for debut, fin in itertools.pairwise(espacees):
        if fin - debut < trames_min:
            continue
        # Ce qui sonne sur la moitié de l'intervalle est une note ; le reste est
        # un silence entre deux notes, ou la queue de la précédente.
        if float(np.mean(arrondies[debut:fin] >= 0)) < 0.5:
            continue
        intervalles.append((debut, fin))
    return intervalles


def _valider(intervalles, hauteurs, rms, np) -> list[tuple[int, int, int, float]]:
    """Écarte ce qui n'atteint pas le plancher, et fixe la hauteur de chaque note.

    La hauteur est la **médiane** du palier, pas sa première trame : l'attaque
    d'une corde pincée est bruitée, et `pyin` y hésite souvent d'un demi-ton sur
    les deux ou trois premières trames.
    """
    etalon = max(float(np.percentile(rms, 99.9)), 1e-12)

    retenues = []
    for debut, fin in intervalles:
        niveau = float(np.max(rms[debut:fin])) if fin <= len(rms) else 0.0
        if niveau / etalon < _BASSE_PLANCHER:
            continue
        hauteur = float(np.nanmedian(hauteurs[debut:fin]))
        if not np.isfinite(hauteur):
            continue
        retenues.append((debut, fin, round(hauteur), niveau))
    return retenues


def _assembler_notes(brutes, sr: int, np) -> list[list]:
    """Met les notes au format du JSON, vélocité comprise.

    La vélocité se rapporte au 95ᵉ centile du chant, comme pour la batterie : un
    morceau doux ne doit pas sortir toutes ses notes à 40. Une seule référence
    ici, là où la batterie en a une par pièce — il n'y a qu'un instrument.
    """
    reference = float(np.percentile([niveau for *_, niveau in brutes],
                                    _CENTILE_VELOCITE)) or 1.0

    notes: list[list] = []
    for debut, fin, hauteur, niveau in brutes:
        instant = debut * _BASSE_HOP / sr
        duree = (fin - debut) * _BASSE_HOP / sr
        velocite = round(127 * niveau / reference)
        notes.append([
            round(instant, 4), round(duree, 4), hauteur,
            max(1, min(127, velocite)),
        ])
    return notes


# --- Assemblage ---------------------------------------------------------------


def _assembler(brutes: list[tuple], sr: int, librosa, np) -> list[list]:
    """Ordonne les frappes, leur donne une vélocité, les met au format du JSON.

    La vélocité se décide ici et pas à la détection : elle demande de connaître
    la dynamique de chaque pièce sur le chant entier, donc d'avoir tout vu.

    Deux voies passent par ici avec deux formes de frappe : la voie par bandes
    donne `(trame, pièce, niveau)`, la voie par sous-stems y ajoute une
    confiance qu'elle seule sait mesurer. Le dépaquetage tolère les deux, et
    ce qui entre en plus ressort en plus — le hit fait alors quatre éléments.
    Jamais de mélange dans un même appel : chaque voie fabrique toutes ses
    frappes de la même forme, donc `sorted` ne compare que des longueurs
    égales.
    """
    references: dict[int, float] = {}
    for piece in {p for _, p, *_ in brutes}:
        niveaux = [n for _, p, n, *_ in brutes if p == piece]
        references[piece] = float(np.percentile(niveaux, _CENTILE_VELOCITE)) or 1.0

    hits: list[list] = []
    for trame, piece, niveau, *reste in sorted(brutes):
        instant = float(librosa.frames_to_time(trame, sr=sr, hop_length=_HOP))
        velocite = round(127 * niveau / references[piece])
        hits.append([round(instant, 4), piece, max(1, min(127, velocite)), *reste])
    return hits
