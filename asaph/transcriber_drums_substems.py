"""Transcription de la batterie par sous-stems (`drumsep`).

Voie alternative à l'analyse par bandes de `transcriber.transcribe_drums`, et
la seule qui puisse rendre une caisse claire ou un tom. Le constat qui la
justifie est mesuré, pas supposé (voir la docstring de la voie par bandes) :
sur un stem de batterie sommé, la caisse claire n'est pas distinguable de la
grosse caisse par le spectre — cinq formulations successives ont échoué
*différemment* sur chaque stem réel, la signature d'une information absente et
non d'un mauvais réglage.

`drumsep` (Hybrid Demucs affiné, MIT) rend l'information présente : il découpe
le stem de batterie en quatre sous-stems — `bombo`, `redoblante`, `toms`,
`platillos` — et la mesure devient sans appel : 91 % de l'énergie du kick sous
120 Hz, 88 % de la caisse claire dans le médium, deux signaux réellement
distincts là où le stem sommé n'en donnait qu'un. La détection retombe alors
sur le cas qui fonctionne : des attaques dans un signal à une seule pièce, sans
arbitrage entre bandes ni classification — la pièce est connue par
construction.

## Ce que cette voie rend, et ce qu'elle ne rend toujours pas

Grosse caisse, caisse claire, tom et charleston. **Pas de cymbale** : le
critère de soutien qui la séparait à moitié de la charleston sur le stem sommé
cesse de fonctionner sur un sous-stem propre — soutien médian mesuré à 917 ms,
aucune famille, parce que dans un motif de charleston continu l'enveloppe n'a
jamais le temps de retomber. Tout le métal ressort donc en charleston, comme
sur la voie par bandes : une couleur en moins, pas une frappe en trop. Lever
cette limite demande un critère qui n'existe pas encore, et l'histoire de ce
projet dit de le mesurer avant de l'écrire.

## Où cette voie tourne

Là où `demucs` et ses poids sont disponibles — en pratique le notebook Colab,
qui a le GPU et produit le carnet du pack de stems. Elle coûte environ la
moitié de la durée du chant sur CPU (1,4 Go de crête mesurés), quelques
secondes sur GPU. Même règle que `transcriber.py` : les dépendances lourdes ne
s'importent que dans le corps des fonctions.

Les poids sont téléchargés au premier appel et vérifiés par empreinte — la
même empreinte que celle contrôlée depuis deux miroirs indépendants lors des
mesures. Des poids inattendus valent une absence de moteur, jamais une
transcription silencieusement différente.
"""

from __future__ import annotations

import hashlib
import logging
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from .transcriber import DRUM_PIECES

log = logging.getLogger(__name__)

#: Nom du modèle chez demucs : le fichier de poids s'appelle `<SIGNATURE>.th`.
SIGNATURE = "49469ca8"

#: Empreinte des poids, vérifiée depuis deux miroirs indépendants lors des
#: mesures qui ont établi cette voie. C'est elle qui fait foi, pas l'URL.
SHA256 = "aefaa8543c9b9c75e22f5f32b53ab86dfe416457849af1383ff1aef83401423f"

SOURCE = f"https://huggingface.co/vincewin/drumsep/resolve/main/{SIGNATURE}.th"

#: sous-stem drumsep -> pièce d'Asaph. `platillos` porte tout le métal ; voir
#: l'en-tête pour la cymbale.
SOUS_STEMS = {
    "bombo": "kick",
    "redoblante": "snare",
    "toms": "tom",
    "platillos": "hihat",
}

#: Fenêtre de coïncidence entre une frappe et celle qui a pu la fabriquer, en
#: secondes.
#:
#: Le sous-stem de toms d'un chant sans fill sort à 61 % sous 120 Hz avec une
#: distribution rythmique plate : du résidu de grosse caisse, pas du jeu. Un
#: vrai fill de toms ne double pas la grosse caisse à l'échantillon près ; le
#: résidu, si. Un tom simultané d'un kick est donc écarté — au prix, assumé,
#: du tom réellement frappé pile avec la grosse caisse, qui de toute façon
#: s'entendrait à peine sous elle. La caisse claire bave dans le sous-stem de
#: toms exactement de la même façon, et se voit opposer le même veto.
#:
#: La même fenêtre sert au veto de charleston plus bas : c'est la précision à
#: laquelle la séparation recopie une attaque d'un sous-stem dans un autre, et
#: elle ne dépend pas de la pièce qui bave.
_TOM_COINCIDENCE_S = 0.030

#: Rapport de niveaux à partir duquel une caisse claire a pu fabriquer la
#: frappe de charleston qui tombe avec elle.
#:
#: Le sous-stem `platillos` reçoit lui aussi du résidu de caisse claire : chaque
#: backbeat y laisse une attaque. Mais ici le veto par simple coïncidence serait
#: un désastre — dans ce répertoire la charleston réelle tombe sur la caisse
#: claire en permanence (croches de charley, caisse claire sur 2 et 4, le motif
#: le plus courant qui soit), et l'écarter emporterait la moitié du charley de
#: chaque chant. Ce qui distingue le résidu du jeu n'est pas sa place, c'est sa
#: faiblesse : au moins deux fois plus faible que la caisse claire dont il
#: vient. Comparaison sur les niveaux bruts de `_frappes`, comparables d'un
#: sous-stem à l'autre — jamais sur les vélocités, normalisées par pièce.
#:
#: Seuil provisoire : il attend d'être jugé à l'oreille sur des chants réels.
_CHARLEY_VETO_RATIO = 2.0

#: Fraction de la médiane des niveaux de charleston du chant sous laquelle une
#: frappe cesse de ressembler au motif joué.
#:
#: C'est le garde-fou qui protège le motif : une frappe de charleston ordinaire
#: vaut à peu près ce que valent ses voisines, donc elle survit à ce seuil même
#: sous une caisse claire très forte. Seule une frappe deux fois plus faible que
#: la charleston habituelle du chant devient suspecte. Juger « faible » demande
#: d'avoir tout vu : le sous-stem `platillos` est donc détecté en dernier et
#: filtré après coup, pas au fil de l'eau.
#:
#: Seuil provisoire, lui aussi à valider à l'oreille.
_CHARLEY_FAIBLE = 0.5

#: Ordre de détection des sous-stems.
#:
#: Explicite parce qu'il porte une dépendance : les vetos se prononcent au fil
#: de l'eau, donc la grosse caisse et la caisse claire doivent être connues
#: avant les toms, et la caisse claire avant la charleston.
_ORDRE_DETECTION = ("bombo", "redoblante", "toms", "platillos")

# Réglages de détection, repris tels quels du prélèvement de kit
# (`asaph-prelevements/preleve.py`), où ils ont été mesurés sur les mêmes
# sous-stems. La seule différence est le plancher : un sous-stem propre n'a
# plus le bruit des autres pièces, mais garde ce que la séparation laisse
# passer — cinq centièmes de ce que le sous-stem atteint de mieux.
_ANA, _HOP = 22050, 128
_DELTA, _VOISINAGE, _MOYENNE = 0.06, 3, 20
_ATTENTE = max(1, round(0.040 * _ANA / _HOP))
_FENETRE = max(1, round(0.030 * _ANA / _HOP))
_PLANCHER = 0.05

#: Part d'énergie à partir de laquelle une frappe ne fait plus douter.
#:
#: Le doute existe déjà dans la détection : `part`, l'énergie de la fenêtre
#: rapportée à l'étalon du sous-stem, comparée au plancher. Une frappe qui
#: passe `_PLANCHER` de justesse est exactement celle dont on doute ; une
#: frappe qui le dépasse largement est sûre. La confiance est la position
#: entre ces deux repères, linéaire et bornée à [0, 1]. Quatre fois le
#: plancher : au-delà, le résidu de séparation n'atteint jamais ce niveau
#: sur les sous-stems mesurés, donc douter encore n'apprendrait rien.
#:
#: Seuil PROVISOIRE, posé sur ce raisonnement et pas sur une mesure — même
#: doctrine que `_CHARLEY_VETO_RATIO` : il attend d'être jugé sur des chants
#: réels, en regardant quelles frappes douteuses l'oreille confirme.
_CONFIANCE_PLEINE = 0.20


def _confiance(part: float) -> float:
    """Confiance d'une frappe depuis sa part d'énergie, dans [0, 1].

    Le calcul se fait sur la part, indépendamment de la pièce : l'étalon est
    propre à chaque sous-stem, donc la part est déjà relative à la pièce.
    Arrondie à 2 décimales — c'est le grain du JSON stocké, pas celui de la
    mesure.
    """
    return round(
        min(max((part - _PLANCHER) / (_CONFIANCE_PLEINE - _PLANCHER), 0.0), 1.0), 2
    )


def transcribe_drums_substems(source: Path) -> dict:
    """Transcrit un stem de batterie via ses sous-stems `drumsep`.

    Retourne `{"pieces": [...], "hits": [[instant, index de pièce, vélocité,
    confiance]]}` — le contrat de `transcriber.transcribe_drums`, plus une
    confiance dans [0, 1] que la voie par bandes ne sait pas donner (voir
    `_CONFIANCE_PLEINE`). Ne lève jamais : moteur absent, poids introuvables
    ou séparation échouée rendent des frappes vides, et le dispatcher retombe
    alors sur l'analyse par bandes.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call("transcribe_drums_substems", {"wav_path": str(source)})

    from .core import capabilities

    vide = {"pieces": list(DRUM_PIECES), "hits": []}

    manquants = capabilities.missing_drumsep_modules()
    if manquants:
        log.warning("drumsep indisponible (modules manquants : %s)", manquants)
        return vide

    log.info("Transcription de la batterie (sous-stems) de %s...", source)
    try:
        with tempfile.TemporaryDirectory(prefix="asaph-drumsep-") as travail:
            sous_stems = _separer(source, Path(travail))
            return _transcrire_sous_stems(sous_stems)
    except Exception:
        log.exception("Transcription par sous-stems impossible pour %s", source)
        return vide


def _dossier_poids() -> Path:
    """Où les poids vivent entre deux appels.

    `ASAPH_DRUMSEP_DIR` d'abord — c'est ce qui permet à un test, ou à un poste
    sans réseau, de pointer des poids déjà là — puis le cache utilisateur.
    """
    env = os.environ.get("ASAPH_DRUMSEP_DIR")
    if env:
        return Path(env)
    return Path.home() / ".cache" / "asaph" / "drumsep"


def _poids() -> Path:
    """Télécharge les poids au premier appel, et vérifie leur empreinte.

    Lève si l'empreinte ne correspond pas : des poids différents rendraient une
    transcription différente sans que rien le signale, et c'est exactement le
    genre de défaut qu'on attribuerait ensuite à autre chose.
    """
    dossier = _dossier_poids()
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{SIGNATURE}.th"

    if not chemin.exists():
        log.info("Téléchargement des poids drumsep (%s)...", SOURCE)
        from urllib.request import urlopen

        with urlopen(SOURCE) as reponse:
            chemin.write_bytes(reponse.read())

    empreinte = hashlib.sha256(chemin.read_bytes()).hexdigest()
    if empreinte != SHA256:
        chemin.unlink()
        raise ValueError(f"Empreinte inattendue pour les poids drumsep : {empreinte}")
    return chemin


def _separer(source: Path, travail: Path) -> dict[str, Path]:
    """Découpe le stem de batterie en quatre sous-stems WAV.

    `demucs` en sous-processus plutôt qu'en bibliothèque : c'est l'usage que le
    projet drumsep documente, et un modèle qui plante n'emporte pas le
    processus qui transcrit.
    """
    _poids()

    # demucs veut un WAV ; un stem Opus (redétection tardive) se décode ici.
    entree = source
    if source.suffix.lower() != ".wav":
        import librosa
        import soundfile as sf

        y, sr = librosa.load(str(source), sr=44100, mono=False)
        entree = travail / f"{source.stem}.wav"
        sf.write(str(entree), y.T if y.ndim > 1 else y, sr)

    import torch

    device = "cuda" if torch.cuda.is_available() else "cpu"
    commande = [
        sys.executable, "-m", "demucs",
        "--repo", str(_dossier_poids()),
        "-n", SIGNATURE,
        "-o", str(travail),
        "--device", device,
    ]
    # Par segments courts sur CPU : 1,4 Go de crête mesurés sans cela, ce que
    # la machine de référence (7 Go, voir la mémoire du projet) ne veut pas
    # payer d'un coup. Sur GPU le défaut convient.
    if device == "cpu":
        commande += ["-j", "1", "--segment", "10"]
    subprocess.run(commande + [str(entree)], check=True, capture_output=True)

    dossier = travail / SIGNATURE / entree.stem
    chemins = {nom: dossier / f"{nom}.wav" for nom in SOUS_STEMS}
    absents = [nom for nom, chemin in chemins.items() if not chemin.exists()]
    if absents:
        raise FileNotFoundError(f"Sous-stems manquants après séparation : {absents}")
    return chemins


def _transcrire_sous_stems(sous_stems: dict[str, Path]) -> dict:
    """Détecte les frappes de chaque sous-stem et assemble la transcription.

    Séparée de la séparation elle-même pour être testable sans `demucs` : la
    détection se juge sur des sous-stems synthétiques dont on connaît la bonne
    réponse, la séparation ne se juge qu'à l'oreille.
    """
    import librosa
    import numpy as np

    from .transcriber import _assembler

    vide = {"pieces": list(DRUM_PIECES), "hits": []}

    brutes: list[tuple[int, int, float, float]] = []
    trames_kick: list[int] = []
    # La caisse claire garde son niveau : le veto de charleston compare des
    # forces, pas seulement des instants.
    frappes_snare: list[tuple[int, float]] = []
    # La charleston garde aussi sa part : son veto se prononce plus tard, et
    # la confiance des retenues se calcule à ce moment-là.
    charlestons: list[tuple[int, float, float]] = []
    vetos_tom = 0

    ordre = [nom for nom in _ORDRE_DETECTION if nom in sous_stems]
    coincidence = max(1, round(_TOM_COINCIDENCE_S * _ANA / _HOP))

    for nom in ordre:
        piece = SOUS_STEMS[nom]
        chemin = sous_stems[nom]
        if not chemin.exists():
            continue

        y, _ = librosa.load(str(chemin), sr=_ANA, mono=True)
        if y.size < _ANA // 2:
            continue

        index = DRUM_PIECES.index(piece)
        for trame, niveau, part in _frappes(y, librosa, np):
            if piece == "kick":
                trames_kick.append(trame)
            elif piece == "snare":
                frappes_snare.append((trame, niveau))
            elif piece == "tom" and (
                any(abs(trame - t) <= coincidence for t in trames_kick)
                or any(abs(trame - t) <= coincidence for t, _ in frappes_snare)
            ):
                vetos_tom += 1
                continue
            elif piece == "hihat":
                charlestons.append((trame, niveau, part))
                continue
            brutes.append((trame, index, niveau, _confiance(part)))

    retenues = _charlestons_retenues(charlestons, frappes_snare, coincidence, np)
    brutes += retenues
    vetos_charley = len(charlestons) - len(retenues)

    if not brutes:
        log.info("Aucune frappe détectée dans les sous-stems")
        return vide

    hits = _assembler(brutes, _ANA, librosa, np)
    comptes = {piece: sum(1 for h in hits if h[1] == DRUM_PIECES.index(piece))
               for piece in set(SOUS_STEMS.values())}
    log.info(
        "Batterie (sous-stems) : %d frappes — %s "
        "(résidus écartés : %d toms, %d charlestons)",
        len(hits), comptes, vetos_tom, vetos_charley,
    )
    return {"pieces": list(DRUM_PIECES), "hits": hits}


def _charlestons_retenues(
    charlestons: list[tuple[int, float, float]],
    frappes_snare: list[tuple[int, float]],
    coincidence: int,
    np,
) -> list[tuple[int, int, float, float]]:
    """Écarte les charlestons qui sont du résidu de caisse claire.

    Le veto ne peut pas se prononcer au fil de l'eau : « faible » se mesure
    contre la médiane des charlestons du chant, qui n'existe qu'une fois le
    sous-stem entier détecté. D'où ce second passage, et l'ordre de détection
    qui met `platillos` en dernier.

    Le veto se juge sur les NIVEAUX BRUTS, comparables d'un sous-stem à
    l'autre — jamais sur la part, qui ne sert ici qu'à donner sa confiance à
    la frappe retenue.
    """
    if not charlestons:
        return []

    index = DRUM_PIECES.index("hihat")
    plancher = _CHARLEY_FAIBLE * float(np.median([n for _, n, _ in charlestons]))

    # Les trois conditions ensemble, jamais la coïncidence seule : sur ce
    # répertoire, le charley double la caisse claire à chaque temps 2 et 4.
    return [
        (trame, index, niveau, _confiance(part))
        for trame, niveau, part in charlestons
        if niveau >= plancher
        or not any(
            abs(trame - t) <= coincidence and force >= _CHARLEY_VETO_RATIO * niveau
            for t, force in frappes_snare
        )
    ]


def _frappes(y, librosa, np) -> list[tuple[int, float, float]]:
    """Attaques d'un sous-stem : (trame, niveau, part), niveau prêt pour
    `_assembler`.

    C'est la détection du prélèvement de kit, à l'identique : enveloppe
    d'attaque sur le spectrogramme mel, pics à seuil adaptatif, plancher de
    validité rapporté à ce que le sous-stem atteint de mieux. Une seule pièce
    par fichier — tout ce que la voie par bandes devait arbitrer a déjà été
    tranché par la séparation.

    La part sort avec la frappe parce qu'elle porte le doute : c'est d'elle
    que `_confiance` se calcule, une fois la frappe retenue.
    """
    mel = librosa.feature.melspectrogram(
        y=y, sr=_ANA, n_fft=1024, hop_length=_HOP, n_mels=128, fmax=_ANA / 2
    )
    energie = mel.mean(axis=0)
    force = librosa.onset.onset_strength(
        S=librosa.power_to_db(mel, ref=np.max), sr=_ANA
    )
    reference = float(np.percentile(force, 99.5)) or 1.0

    marge = _MOYENNE + _VOISINAGE
    pics = librosa.util.peak_pick(
        np.pad(force / reference, marge),
        pre_max=_VOISINAGE, post_max=_VOISINAGE,
        pre_avg=_MOYENNE, post_avg=_MOYENNE,
        delta=_DELTA, wait=_ATTENTE,
    )
    pics = np.asarray(pics, dtype=int) - marge
    pics = pics[(pics >= 0) & (pics < force.size)]

    etalon = max(float(np.percentile(energie, 99.9)), 1e-12)
    retenues: list[tuple[int, float, float]] = []
    for trame in pics:
        trame = int(trame)
        part = float(energie[trame:trame + _FENETRE].mean()) / etalon
        if part < _PLANCHER:
            continue
        niveau = float(np.sqrt(energie[trame:trame + _FENETRE].max()))
        retenues.append((trame, niveau, part))
    return retenues
