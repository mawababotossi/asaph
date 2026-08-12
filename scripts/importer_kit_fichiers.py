#!/usr/bin/env python3
"""Fabrique un kit **embarqué** à partir d'échantillons isolés.

Les deux importateurs existants partent chacun d'une banque cohérente :
`generer_kit.py` synthétise tout, `importer_kit_muldjord.py` lit un SFZ où les
couches de vélocité sont déjà rangées. Celui-ci part de l'autre bout — une
poignée de fichiers glanés un par un, sans manifeste, sans convention de nom,
sans garantie d'être issus de la même batterie ni du même studio. C'est le cas
courant quand on assemble un kit à la main, et il demande un traitement que les
deux autres n'avaient pas à faire.

    python scripts/importer_kit_fichiers.py \\
        --id hybride --nom "Batterie hybride" --credit "…" \\
        kick=/chemin/kick.mp3 snare=/chemin/snare.mp3 \\
        hihat=/chemin/ferme.mp3 hihat=/chemin/ouverte.mp3

Un argument par **couche** : répéter une pièce ajoute une nuance. Les pièces
reconnues sont celles de la transcription.

## Trois traitements, et la mesure qui les impose

**Le repliement en mono répare la fausse stéréo.** Deux des fichiers pour
lesquels ce script a été écrit sont des stéréos dont le canal droit est
l'inverse exact du gauche — corrélation −1,000. Ils sonnent en stéréo et
**disparaissent** dès qu'on les somme : crête à −86 dBFS, c'est-à-dire rien. Une
sono mono, un haut-parleur de téléphone, un mixage sommé, et la pièce est
muette. Le script mesure donc la corrélation entre canaux et, quand elle est
franchement négative, garde **un seul canal** au lieu de sommer. Le kit sort en
mono : la tranche `drums` a déjà son panoramique, et une pièce qui ne peut pas
s'évanouir vaut mieux qu'une largeur stéréo dont on n'a pas l'usage.

**Le silence de tête est rogné.** Les dix fichiers d'origine portent 25 à 65 ms
de silence avant l'attaque — délai d'encodeur MP3 et marge de l'éditeur. Sans
rognage, chaque frappe arriverait en retard d'autant. L'ordre de grandeur se
juge en regardant ce que le reste du projet cherche à obtenir : le calage des
notes de basse sur les attaques est réglé à ±11 ms. Un kit qui traîne de 40 ms
détruirait la seule chose que la transcription apporte, à savoir l'instant.

**Les couches sont ordonnées par leur attaque mesurée, pas par l'ordre des
arguments.** Une couche est plus forte qu'une autre parce que son attaque
l'est ; se fier au nom du fichier ou à la place sur la ligne de commande, c'est
se fier à une convention que personne n'a garantie.

Le reste est repris d'`importer_kit_muldjord.py`, pour les mêmes raisons :
normalisation à une crête commune (exigence de `KitEngine`, qui applique
`velocity / 127` **après** avoir choisi la couche), Opus à 128 kbit/s, une
octave entre deux couches d'une même pièce.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

#: Pièces qu'Asaph sait déclencher, dans l'ordre d'affichage du manifeste.
PIECES = ("kick", "snare", "hihat", "crash", "tom", "ride")

#: Débit de l'encodage Opus, celui des stems et du kit Muldjord.
DEBIT = 128_000

#: Crête commune de tous les échantillons, en dBFS.
#:
#: Six décibels sous la saturation : `KitEngine` multiplie ensuite par la
#: vélocité, jamais au-dessus de 1, mais l'Opus d'un signal calé exactement à 0
#: dBFS peut dépasser la pleine échelle au décodage.
RESERVE_DB = -6.0

#: Note MIDI de la couche la plus douce, et écart entre deux couches.
#:
#: Douze demi-tons : `KitEngine` transpose selon le taux de lecture (±4,5
#: demi-tons), il faut plus que cela entre deux couches pour qu'une frappe jouée
#: à 130 % ne bascule pas sur la nuance voisine.
MIDI_BASE, MIDI_PAS = 24, 12

#: Seuil de détection du début du son, en fraction de la crête.
#:
#: −34 dBFS sous la crête. Plus bas, on attraperait le pré-écho du MP3 — du
#: bruit que l'encodeur place *avant* l'attaque — et le rognage ne servirait à
#: rien.
SEUIL_DEBUT = 0.02

#: Marge conservée avant l'attaque, en secondes.
MARGE_S = 0.003

#: Durée des blocs qui servent à lire l'enveloppe, en secondes.
BLOC_S = 0.010

#: Au-dessus de cet écart avec la fin du son qui la précède, la dernière bouffée
#: est un clic de troncature, pas de la musique.
#:
#: Le fichier de tom pour lequel cette règle a été écrite décroît normalement de
#: −18 à −30 dB sur une seconde, puis **remonte à −0,5 dB sur ses dix dernières
#: millisecondes** : vingt-sept décibels au-dessus de ce qui précède. Un fût
#: frappé ne fait pas cela. Les conséquences étaient doubles et toutes deux
#: silencieuses : la normalisation se calant sur cette crête, tout le tom se
#: retrouvait dix-huit décibels trop bas, et le clic se serait fait entendre à
#: la fin de chaque frappe.
ECART_CLIC_DB = 15.0

#: Nombre de blocs examinés en fin de fichier, et nombre de blocs qui servent de
#: référence juste avant. Cinquante millisecondes de queue : le clic du fichier
#: de tom tombe à dix-sept millisecondes de la fin, donc pas dans le tout
#: dernier bloc — ne regarder que celui-là ne l'avait pas vu.
BLOCS_QUEUE = 5
BLOCS_REFERENCE = 20

#: Fondu appliqué à la coupe, en secondes — sans lui, retirer un clic en crée un.
FONDU_S = 0.005

#: En deçà de cette corrélation entre canaux, on garde un canal au lieu de
#: sommer. Voir l'en-tête : sommer une stéréo en opposition de phase donne le
#: silence.
CORRELATION_MINIMALE = -0.5

#: Correction de niveau par pièce, en dB. Reprise des kits existants — c'est un
#: jugement d'écoute sur la place d'une pièce dans le mixage d'Asaph, et cette
#: place ne dépend guère du kit. `ride` n'y figurait pas : −10 le pose entre la
#: charleston et la cymbale, et reste à confirmer à l'oreille.
TRIM = {"kick": 0.0, "snare": -3.0, "hihat": -13.0, "crash": -9.0,
        "tom": -5.0, "ride": -10.0}

DESTINATION_RACINE = (
    Path(__file__).resolve().parent.parent / "asaph" / "web" / "public" / "kits"
)


def decoder(source: Path):
    """Décode n'importe quel fichier en flottants, taux d'origine conservé.

    Par ffmpeg plutôt que par `soundfile` : les sources sont des MP3 de
    provenances diverses, et un seul chemin de décodage pour tous vaut mieux que
    deux selon ce que libsndfile sait lire.
    """
    import numpy as np
    import soundfile as sf

    with tempfile.TemporaryDirectory() as tmp:
        plat = Path(tmp) / "decode.wav"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(source),
             "-c:a", "pcm_f32le", str(plat)],
            check=True,
        )
        y, sr = sf.read(str(plat), dtype="float32")
    return np.asarray(y, dtype=float), sr


def replier(y, np) -> tuple:
    """Ramène en mono, en réparant la fausse stéréo. Rend (signal, diagnostic)."""
    if y.ndim == 1:
        return y, "mono"
    if y.shape[1] == 1:
        return y[:, 0], "mono"

    gauche, droite = y[:, 0], y[:, 1]
    if gauche.std() == 0 or droite.std() == 0:
        return y.mean(axis=1), "somme"

    correlation = float(np.corrcoef(gauche, droite)[0, 1])
    if correlation < CORRELATION_MINIMALE:
        return gauche, f"canal gauche (corrélation {correlation:+.3f})"
    return y.mean(axis=1), f"somme (corrélation {correlation:+.3f})"


def rogner(y, sr, np) -> tuple:
    """Supprime le silence de tête. Rend (signal, millisecondes retirées)."""
    crete = float(np.max(np.abs(y)))
    if crete <= 0:
        return y, 0.0
    forts = np.flatnonzero(np.abs(y) >= SEUIL_DEBUT * crete)
    if forts.size == 0:
        return y, 0.0
    debut = max(0, int(forts[0]) - int(MARGE_S * sr))
    return y[debut:], debut / sr * 1000


def couper_le_clic(y, sr, np) -> tuple:
    """Retire une bouffée terminale isolée. Rend (signal, millisecondes retirées).

    Un instrument frappé décroît ; rien après l'attaque ne peut être plus fort
    que ce qui le précède immédiatement. On compare donc la crête du dernier
    bloc à la **médiane** des blocs qui le précèdent — une médiane parce qu'une
    cymbale bat et qu'une moyenne se laisserait tirer par ses propres crêtes.
    """
    bloc = max(1, int(BLOC_S * sr))
    nombre = len(y) // bloc
    if nombre < BLOCS_QUEUE + BLOCS_REFERENCE:
        return y, 0.0

    cretes = np.array([np.max(np.abs(y[i * bloc:(i + 1) * bloc])) for i in range(nombre)])
    queue = cretes[-BLOCS_QUEUE:]
    reference = float(np.median(cretes[-BLOCS_QUEUE - BLOCS_REFERENCE:-BLOCS_QUEUE]))
    if reference <= 0:
        return y, 0.0

    # Le premier bloc de la queue qui dépasse, et non le plus fort : la bouffée
    # peut s'étaler sur plusieurs blocs, et il faut couper à son début.
    limite = reference * 10 ** (ECART_CLIC_DB / 20)
    coupables = np.flatnonzero(queue > limite)
    if coupables.size == 0:
        return y, 0.0

    coupe = (nombre - BLOCS_QUEUE + int(coupables[0])) * bloc
    garde = y[:coupe].copy()
    fondu = min(int(FONDU_S * sr), len(garde))
    if fondu > 0:
        garde[-fondu:] *= np.linspace(1.0, 0.0, fondu) ** 2
    return garde, (len(y) - coupe) / sr * 1000


def preparer(source: Path, destination: Path) -> dict:
    """Décode, répare, rogne, normalise, encode. Rend ce qu'il faut journaliser."""
    import numpy as np
    import soundfile as sf

    y, sr = decoder(source)
    y, canaux = replier(y, np)
    y, retire = rogner(y, sr, np)
    y, clic = couper_le_clic(y, sr, np)

    attaque = float(np.sqrt(np.mean(y[: int(0.050 * sr)] ** 2)) + 1e-12)
    crete = float(np.max(np.abs(y))) or 1.0
    facteur = 10 ** (RESERVE_DB / 20) / crete

    with tempfile.TemporaryDirectory() as tmp:
        plat = Path(tmp) / "normalise.wav"
        sf.write(str(plat), y * facteur, sr, subtype="FLOAT")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(plat),
             "-c:a", "libopus", "-b:a", str(DEBIT), str(destination)],
            check=True,
        )

    return {
        "attaque": 20 * np.log10(attaque * facteur),
        "canaux": canaux,
        "rogne": retire,
        "clic": clic,
        "duree": len(y) / sr,
        "poids": destination.stat().st_size,
    }


def seuils(nombre: int) -> list[int]:
    """Seuils de vélocité de `nombre` couches, répartis régulièrement.

    La plus douce part de 1 — sans quoi une frappe très discrète ne trouverait
    aucune couche et la pièce serait muette là où elle doit être discrète.
    """
    return [1] + [round(127 * i / nombre) for i in range(1, nombre)]


def paire(argument: str) -> tuple[str, Path]:
    """Analyse un argument `pièce=chemin`."""
    if "=" not in argument:
        raise argparse.ArgumentTypeError(f"« {argument} » n'est pas « pièce=chemin »")
    piece, _, chemin = argument.partition("=")
    if piece not in PIECES:
        raise argparse.ArgumentTypeError(
            f"Pièce inconnue « {piece} ». Connues : {', '.join(PIECES)}"
        )
    fichier = Path(chemin).expanduser()
    if not fichier.is_file():
        raise argparse.ArgumentTypeError(f"Fichier introuvable : {fichier}")
    return piece, fichier


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--id", required=True, help="identifiant du kit, sans espace")
    a.add_argument("--nom", required=True, help="nom affiché dans les réglages")
    a.add_argument("--credit", required=True, help="provenance, affichée telle quelle")
    a.add_argument("echantillons", nargs="+", type=paire, metavar="PIÈCE=FICHIER")
    args = a.parse_args()

    import numpy as np  # noqa: F401  (importé ici pour un message d'erreur clair)

    par_piece: dict[str, list[Path]] = {}
    for piece, fichier in args.echantillons:
        par_piece.setdefault(piece, []).append(fichier)

    destination = DESTINATION_RACINE / args.id
    destination.mkdir(parents=True, exist_ok=True)

    manifeste: dict[str, list[dict]] = {}
    total = 0

    for piece in PIECES:
        fichiers = par_piece.get(piece)
        if not fichiers:
            continue

        # Encoder d'abord, ordonner ensuite : le niveau d'attaque ne se connaît
        # qu'une fois le silence de tête retiré.
        prepares = []
        for index, fichier in enumerate(fichiers):
            provisoire = destination / f".{piece}-{index}.opus"
            info = preparer(fichier, provisoire)
            prepares.append((info, provisoire, fichier))

        prepares.sort(key=lambda p: p[0]["attaque"])
        couches = []
        for rang, ((info, provisoire, origine), seuil) in enumerate(
            zip(prepares, seuils(len(prepares)), strict=True)
        ):
            nom = f"{piece}-{rang}.opus"
            provisoire.rename(destination / nom)
            total += info["poids"]
            couches.append({"midi": MIDI_BASE + rang * MIDI_PAS, "from": seuil,
                            "file": nom})
            print(f"{piece:6s} couche {rang} (vél. ≥ {seuil:3d})  "
                  f"{origine.name[:44]:44s} {info['poids'] / 1024:5.0f} Kio  "
                  f"attaque {info['attaque']:6.1f} dB  "
                  f"rogné {info['rogne']:4.1f} ms  {info['canaux']}"
                  + (f"  clic final retiré ({info['clic']:.0f} ms)"
                     if info["clic"] else ""))
        manifeste[piece] = couches

    absentes = [p for p in PIECES if p not in manifeste]
    if absentes:
        print(f"\nPièces sans échantillon, donc muettes : {', '.join(absentes)}")

    print(f"\nTotal : {total / 1024:.0f} Kio dans {destination}")
    print("\nÀ reporter dans asaph/web/src/audio/kits.ts :\n")
    print(json.dumps({"id": args.id, "name": args.nom, "credit": args.credit,
                      "pieces": manifeste,
                      "trim": {p: TRIM[p] for p in manifeste}},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.exit(main())
