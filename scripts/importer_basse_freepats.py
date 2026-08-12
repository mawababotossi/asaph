#!/usr/bin/env python3
"""Fabrique une basse échantillonnée d'Asaph à partir d'une banque FreePats.

Une vraie basse électrique — une Yamaha RBX, échantillonnée par Andrea Biasior
et publiée par FreePats sous **CC0 1.0**, c'est-à-dire versée au domaine public.
Pas d'attribution obligatoire, pas de condition qui puisse changer d'avis six
mois après une mise en vente : de toutes les licences possibles, la seule qui ne
demande rien. Le crédit est tout de même affiché, parce que citer ses sources
est un usage même quand ce n'est pas une obligation.

    python scripts/importer_basse_freepats.py <dossier de la banque> <destination>

Écrit dans `<destination>` (ex. `asaph/web/public/basses/finger/` ou
`.../picked/`). Le dossier de la banque est celui qu'on obtient en
décompressant `FingerBassYR-SFZ+FLAC-*.7z` ou `PickedBassYR-SFZ+FLAC-*.7z`
depuis https://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html —
même instrument, même licence, deux articulations dans deux archives séparées.

## Ce que ce script décide

**Douze échantillons, un par nom de note.** C'est ce que la banque contient, et
c'est le bon compte : `Tone.Sampler` transpose l'échantillon voisin pour toute
note qu'on ne lui donne pas, et transposer d'un demi-ton au maximum ne s'entend
pas. La banque couvre nativement le mi 1 au ré# 2 (MIDI 28 à 39) ; au-delà, le
sampler prolonge. Mesuré sur sept stems réels, une basse vit entre 23 et 57 —
les extrêmes seront donc transposés de quelques demi-tons, ce qui est
exactement l'usage prévu d'un échantillonneur.

**Une seule nuance, et pas de normalisation.** La banque ne propose qu'une prise
par note. `BassEngine` applique `velocity / 127` en gain, et comme il n'y a pas
de couche à choisir, la dynamique n'est appliquée qu'une fois — le piège du kit
de batterie n'existe pas ici. Les niveaux relatifs entre notes sont donc laissés
tels que le bassiste les a joués.

**Les queues entières.** Une corde à vide sonne près de six secondes. En Opus à
96 kbit/s, les douze fichiers tiennent sous six cents kilo-octets sans qu'on
tronque quoi que ce soit — une note de basse coupée nette s'entend beaucoup plus
qu'une cymbale coupée.
"""

from __future__ import annotations

import argparse
import re
import subprocess
from pathlib import Path

#: Débit de l'encodage, en bits par seconde. Plus bas que le kit de batterie :
#: une basse n'a presque rien au-dessus de 2 kHz, là où une cymbale y vit.
DEBIT = 96_000


def lire_sfz(banque: Path) -> dict[int, Path]:
    """Rend, par note MIDI, l'échantillon qui la joue sans transposition.

    Le SFZ décrit ses régions de deux façons — `key=` pour une note unique,
    `lokey/hikey` plus `pitch_keycenter` pour une plage. Seul le centre nous
    intéresse : c'est la note à laquelle l'échantillon a été enregistré, donc la
    seule où `Tone.Sampler` le jouera tel quel.
    """
    fichiers = sorted(banque.glob("*.sfz"))
    if not fichiers:
        raise SystemExit(f"Aucun .sfz dans {banque}")
    texte = fichiers[0].read_text()

    par_note: dict[int, Path] = {}
    for corps in re.split(r"<region>", texte)[1:]:
        trouve = re.search(r"sample=(\S+)", corps)
        if not trouve:
            continue
        centre = re.search(r"pitch_keycenter=(\d+)", corps) or re.search(
            r"\bkey=(\d+)", corps
        )
        if not centre:
            continue
        par_note[int(centre.group(1))] = banque / trouve.group(1)
    return par_note


def encoder(source: Path, destination: Path) -> float:
    """FLAC -> Opus, sans toucher au niveau. Rend la durée, en secondes."""
    import soundfile as sf

    info = sf.info(str(source))
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(source),
         "-c:a", "libopus", "-b:a", str(DEBIT), str(destination)],
        check=True,
    )
    return float(info.duration)


NOMS = ("do", "do#", "ré", "ré#", "mi", "fa", "fa#", "sol", "sol#", "la",
        "la#", "si")


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("banque", type=Path, help="dossier décompressé de la banque")
    a.add_argument("destination", type=Path, help="dossier de sortie des .opus")
    args = a.parse_args()

    par_note = lire_sfz(args.banque)
    if not par_note:
        raise SystemExit("Aucune note trouvée dans le SFZ")

    args.destination.mkdir(parents=True, exist_ok=True)
    print(f"{'MIDI':>5s}  {'note':5s}{'durée':>8s}   fichier")

    couches = []
    for midi in sorted(par_note):
        nom = f"n{midi}.opus"
        duree = encoder(par_note[midi], args.destination / nom)
        couches.append((midi, nom))
        octave = midi // 12 - 1
        print(f"{midi:5d}  {NOMS[midi % 12] + str(octave):5s}{duree:7.2f}s   {nom}")

    poids = sum(f.stat().st_size for f in args.destination.glob("*.opus")) / 1024
    print(f"\n{len(couches)} échantillons, {poids:.0f} Kio, "
          f"MIDI {min(par_note)} à {max(par_note)}")
    print("Manifeste à recopier dans asaph/web/src/audio/basses.ts :")
    print("    notes: [")
    for midi, nom in couches:
        print(f"      {{ midi: {midi}, url: `${{RACINE}}/{nom}` }},")
    print("    ],")


if __name__ == "__main__":
    main()
