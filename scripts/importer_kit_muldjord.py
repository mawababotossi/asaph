#!/usr/bin/env python3
"""Fabrique le kit « Muldjord » d'Asaph à partir de la banque FreePats.

Pourquoi un second kit. `generer_kit.py` synthétise un kit sans provenance à
justifier, et c'était le bon premier geste : il rend Asaph distribuable sans
rien vérifier. Mais le son est celui d'une boîte à rythmes acoustique, et
c'est le prix qu'on avait accepté. Celui-ci est une **vraie batterie**, jouée
et enregistrée par Lars Muldjord en 2009, publiée sous licence Creative
Commons Attribution 4.0 : usage commercial autorisé, une seule obligation,
créditer — ce que `Kit.credit` porte déjà.

Ce que la source apporte et que le kit synthétisé n'a pas :

- **Quatorze couches de vélocité** sur la grosse caisse, la caisse claire et la
  charleston, là où le kit synthétisé en a deux. Un batteur nuancé cesse de
  sonner comme une machine, ce qui est exactement l'objet de la transcription.
- **Des variantes par couche.** La banque tire au sort entre plusieurs prises
  d'une même force. Asaph n'en garde qu'une par couche — son échantillonneur
  ne tire pas au sort — et prend celle dont le niveau est le plus proche de la
  médiane du groupe, donc la plus représentative plutôt que la plus extrême.

Deux plafonds, et ils viennent du moteur, pas d'un choix esthétique :

- **Huit couches par pièce.** `KitEngine` place les couches d'une pièce sur des
  notes MIDI d'un même échantillonneur et les transpose selon le taux de
  lecture (±4,5 demi-tons). Il faut donc une octave entre deux couches, ce qui
  laisse huit places dans l'étendue MIDI. Les quatorze couches de la source
  sont ramenées à huit par échantillonnage régulier de la plus douce à la plus
  forte.
- **De l'Opus, pas du WAV.** Huit couches de cinq pièces en WAV 16 bits stéréo
  pèsent vingt-trois mégaoctets, dont douze pour la seule cymbale qui sonne
  huit secondes et demie. En Opus à 128 kbit/s — le format des stems d'Asaph,
  donc le même chemin de décodage — l'ensemble tient sous deux mégaoctets sans
  qu'on tronque une seule queue.

    python scripts/importer_kit_muldjord.py <dossier de la banque>

Écrit dans `asaph/web/public/kits/muldjord/`. Le dossier de la banque est
celui qu'on obtient en décompressant `MuldjordKit-SFZ+FLAC-*.7z` depuis
https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
from pathlib import Path

DESTINATION = (
    Path(__file__).resolve().parent.parent
    / "asaph" / "web" / "public" / "kits" / "muldjord"
)

#: Pièce d'Asaph -> nom de la pièce dans la banque.
#:
#: La banque en offre dix-neuf ; Asaph en connaît cinq. Les choix qui ne vont
#: pas de soi : `KdrumL` plutôt que `KdrumR` et `Snare1` plutôt que `Snare2`
#: sont les fûts principaux du batteur — les seconds sont là pour les motifs à
#: deux grosses caisses, qu'Asaph ne transcrit pas ; `CrashR` plutôt que
#: `CrashL` parce qu'il a onze couches de vélocité contre six ; `Tom2` parce
#: qu'Asaph n'a qu'un tom générique et qu'un tom médium se fond mieux qu'un
#: aigu ou qu'un tom basse.
PIECES = {
    "kick": "KdrumL",
    "snare": "Snare1",
    "hihat": "HihatClosed",
    "crash": "CrashR",
    "tom": "Tom2",
}

#: Nombre de couches gardées par pièce. Huit, parce que `KitEngine` exige une
#: octave entre deux couches et que l'étendue MIDI n'en offre pas davantage.
COUCHES = 8

#: Première note MIDI, et écart entre deux couches.
MIDI_BASE, MIDI_PAS = 24, 12

#: Débit de l'encodage, en bits par seconde.
DEBIT = 128_000

#: Crête commune à tous les échantillons, en dB sous le plein échelle.
#:
#: La même marge que `generer_kit.py` : deux frappes simultanées — une grosse
#: caisse et une charleston sur le même temps — doivent pouvoir s'additionner
#: sans saturer le canal.
RESERVE_DB = -6.0


def lire_sfz(banque: Path) -> dict[str, list[tuple[int, list[Path]]]]:
    """Rend, par pièce, ses groupes de vélocité et leurs prises.

    Un `<group>` de la banque ouvre une plage de vélocité, les `<region>` qui
    suivent en sont les variantes. On ne garde de la plage que sa borne basse :
    c'est elle qui devient le seuil `from` de la couche d'Asaph.
    """
    fichiers = sorted(banque.glob("*.sfz"))
    if not fichiers:
        raise SystemExit(f"Aucun .sfz dans {banque}")
    texte = fichiers[0].read_text()

    par_piece: dict[str, list[tuple[int, list[Path]]]] = {}
    seuil = 0
    for genre, corps in re.findall(
        r"<(group|region)>(.*?)(?=<group>|<region>|\Z)", texte, re.DOTALL
    ):
        if genre == "group":
            trouve = re.search(r"lovel=(\d+)", corps)
            seuil = int(trouve.group(1)) if trouve else 0
            continue
        trouve = re.search(r"sample=(\S+)", corps)
        if not trouve:
            continue
        chemin = banque / trouve.group(1)
        nom = chemin.parent.name
        groupes = par_piece.setdefault(nom, [])
        if groupes and groupes[-1][0] == seuil:
            groupes[-1][1].append(chemin)
        else:
            groupes.append((seuil, [chemin]))
    return par_piece


def prise_representative(prises: list[Path]):
    """La variante dont le niveau est le plus proche de la médiane du groupe.

    Prendre la première serait arbitraire, prendre la plus forte fausserait la
    couche vers le haut : ces variantes existent justement parce qu'une même
    force donne des frappes légèrement différentes.
    """
    import numpy as np
    import soundfile as sf

    niveaux = []
    for p in prises:
        y, _ = sf.read(str(p))
        niveaux.append(float(np.sqrt(np.mean(np.asarray(y, dtype=float) ** 2))))
    return prises[int(np.argmin(np.abs(np.array(niveaux) - np.median(niveaux))))]


def choisir(groupes: list[tuple[int, list[Path]]]) -> list[tuple[int, Path]]:
    """Ramène les groupes de la banque à `COUCHES` couches, seuils compris.

    Échantillonnage régulier de la plus douce à la plus forte, la plus forte
    toujours retenue : c'est la couche qu'on entend sur les frappes marquées, et
    la perdre s'entendrait plus que perdre une nuance du milieu.
    """
    import numpy as np

    if len(groupes) <= COUCHES:
        rangs = range(len(groupes))
    else:
        rangs = np.unique(np.linspace(0, len(groupes) - 1, COUCHES).round().astype(int))
    return [(groupes[i][0], prise_representative(groupes[i][1])) for i in rangs]


def encoder(source: Path, destination: Path) -> float:
    """FLAC -> Opus, normalisé à `RESERVE_DB`. Rend le niveau d'attaque naturel.

    La normalisation n'est pas cosmétique, c'est une exigence du moteur :
    `KitEngine.frapper` choisit la couche sur la vélocité **puis** applique
    `velocity / 127` en gain. Des échantillons qui portent déjà leur niveau
    naturel verraient donc la dynamique appliquée deux fois — une frappe à 10
    prendrait la couche la plus douce, déjà dix décibels sous la plus forte, et
    se ferait encore diviser par douze. Chaque couche part donc de la même
    crête, et c'est la vélocité seule qui fait le volume.

    Ce qu'on perd ainsi — l'équilibre naturel entre pièces, une charleston ne
    frappant pas aussi fort qu'une grosse caisse — se rend par `Kit.trim`. D'où
    le niveau d'attaque rendu ici : mesuré sur les cinquante premières
    millisecondes, parce que c'est ce qu'on entend d'une frappe, là où une
    moyenne sur tout le fichier ferait passer une cymbale qui sonne huit
    secondes pour un instrument discret.
    """
    import numpy as np
    import soundfile as sf

    y, sr = sf.read(str(source))
    y = np.asarray(y, dtype=float)
    mono = y.mean(axis=1) if y.ndim > 1 else y

    attaque = float(np.sqrt(np.mean(mono[:int(0.050 * sr)] ** 2)) + 1e-12)
    crete = float(np.max(np.abs(y))) or 1.0
    y = y * (10 ** (RESERVE_DB / 20) / crete)
    niveau = 20 * np.log10(attaque * (10 ** (RESERVE_DB / 20) / crete))

    with tempfile.TemporaryDirectory() as tmp:
        plat = Path(tmp) / "normalise.wav"
        sf.write(str(plat), y, sr, subtype="FLOAT")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(plat),
             "-c:a", "libopus", "-b:a", str(DEBIT), str(destination)],
            check=True,
        )
    return niveau


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("banque", type=Path, help="dossier décompressé de MuldjordKit")
    args = a.parse_args()

    par_piece = lire_sfz(args.banque)
    manquantes = [n for n in PIECES.values() if n not in par_piece]
    if manquantes:
        raise SystemExit(f"Pièces absentes de la banque : {', '.join(manquantes)}")

    DESTINATION.mkdir(parents=True, exist_ok=True)
    total = 0
    couches_par_piece: dict[str, list[tuple[int, int, str]]] = {}
    attaques: dict[str, float] = {}

    for piece, source in PIECES.items():
        couches = choisir(par_piece[source])
        rendues = []
        for rang, (seuil, prise) in enumerate(couches):
            nom = f"{piece}-{rang}.opus"
            niveau = encoder(prise, DESTINATION / nom)
            if rang == len(couches) - 1:
                attaques[piece] = niveau
            poids = (DESTINATION / nom).stat().st_size
            total += poids
            rendues.append((MIDI_BASE + rang * MIDI_PAS, max(1, seuil), nom))
            print(f"{piece:6s} couche {rang} (vél. >= {max(1, seuil):3d})  "
                  f"{prise.name:24s} {poids / 1024:6.0f} Kio  attaque {niveau:6.1f} dB")
        couches_par_piece[piece] = rendues

    print(f"\nTotal : {total / 1024 / 1024:.2f} Mio dans {DESTINATION}")

    # Le `trim` ne se calcule pas ici, et il faut le dire plutôt que de rendre
    # un chiffre qui aurait l'air mesuré. Une fois les échantillons ramenés à
    # une crête commune, ce qui reste à mesurer est leur **facteur de crête** —
    # à quel point la frappe est pointue — et non la place de la pièce dans un
    # kit : une charleston est très pointue et ressortirait à trois décibels
    # sous la grosse caisse, là où elle doit sonner bien plus bas. Les niveaux
    # d'origine de la banque ne le disent pas davantage, chaque fût y ayant été
    # enregistré et calé séparément.
    #
    # Le `trim` du kit synthétisé est donc le point de départ : il porte un
    # jugement d'écoute sur la place qu'une charleston doit tenir sous une
    # grosse caisse *dans le mixage d'Asaph*, et cette place ne dépend guère du
    # kit. Il reste à ajuster à l'oreille.
    print("\nFacteur de crête de la couche la plus forte, par pièce — indicatif,")
    print("ce n'est pas un équilibre de mixage :")
    for piece, niveau in attaques.items():
        print(f"  {piece:6s} {niveau - attaques['kick']:+5.1f} dB")

    print("\nÀ recopier dans asaph/web/src/audio/kits.ts :\n")
    for piece, rendues in couches_par_piece.items():
        print(f"    {piece}: [")
        for midi, seuil, nom in rendues:
            print(f"      {{ midi: {midi}, from: {seuil}, url: `${{RACINE_MULDJORD}}/{nom}` }},")
        print("    ],")


if __name__ == "__main__":
    sys.exit(main())
