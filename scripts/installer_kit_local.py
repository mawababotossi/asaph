#!/usr/bin/env python3
"""Installe un kit de batterie **chez l'utilisateur**, hors du dépôt.

Les deux kits embarqués — le kit synthétisé et la batterie acoustique de Lars
Muldjord — voyagent avec le paquet parce que leur provenance le permet : l'un
n'a aucune licence tierce, l'autre n'en demande qu'une attribution. Un kit
prélevé sur un enregistrement du commerce n'est pas dans ce cas. Il est fait des
sons de cet enregistrement : celui qui possède le disque peut s'en servir chez
lui, le mettre dans le dépôt en ferait une redistribution.

Ce script est la réponse à cela, et il n'a rien d'un pis-aller. Il écrit dans
`data_dir/kits/<identifiant>/` — les données de l'utilisateur, à côté de ses
chants et de ses pads — un manifeste et des échantillons qu'`asaph/routes/kits.py`
sert au client. Le dépôt n'en voit jamais un octet, et le script **refuse**
d'écrire sous le dépôt si on l'y pousse.

    python scripts/installer_kit_local.py <dossier> \\
        --id waymaker --nom "Way Maker (prélevé)" \\
        --credit "Prélevé sur ma copie de Way Maker — usage privé"

Le dossier contient des fichiers `<pièce>-<nuance>.wav`, tels que les produit le
prélèvement par empilement médian (`preleve.py`). Les pièces reconnues sont
celles de la transcription : kick, snare, hihat, crash, tom.

## Ce que le script décide, et sur quoi

**L'ordre des nuances est mesuré, pas déduit du nom.** Une couche est plus forte
qu'une autre parce que son attaque l'est, et `doux`/`fort` n'est qu'une
convention d'écriture. Le niveau d'attaque est relevé sur les cinquante
premières millisecondes et c'est lui qui range les couches.

**Chaque échantillon est ramené à la même crête.** Exigence du moteur, pas
esthétique : `KitEngine.frapper` choisit la couche sur la vélocité *puis*
applique `velocity / 127` en gain. Des échantillons portant leur niveau naturel
verraient la dynamique appliquée deux fois.

**Les seuils sont répartis régulièrement.** Le prélèvement coupe ses frappes à
la médiane de leur énergie ; à deux couches, le seuil de la seconde est donc 64,
milieu de la plage de vélocité. La correspondance n'est pas exacte — l'énergie
mesurée sur le sous-stem et la vélocité de la transcription ne sont pas la même
grandeur — et ce seuil se retouche à l'oreille dans le manifeste, qui est du
JSON lisible.

**Le `trim` est repris des kits existants.** Il ne se calcule pas : après
normalisation à une crête commune, le niveau mesuré d'une attaque reflète le
facteur de crête de la pièce — à quel point elle est pointue — et non sa place
dans un mixage. C'est un jugement d'écoute, et ces valeurs-là en sont un.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

#: Pièces qu'Asaph sait déclencher, dans l'ordre d'affichage du manifeste.
PIECES = ("kick", "snare", "hihat", "crash", "tom")

#: Première note MIDI d'une pièce, et écart entre deux couches.
#:
#: Une octave, parce que `KitEngine` transpose les couches d'une pièce selon le
#: taux de lecture (±4,5 demi-tons) : en deçà, une frappe forte jouée à 130 %
#: franchirait la frontière et déclencherait la nuance douce.
MIDI_BASE, MIDI_PAS = 24, 12

#: Nombre maximal de couches : l'étendue MIDI divisée par l'écart minimal.
COUCHES_MAX = 8

DEBIT = 128_000

#: Crête commune, en dB sous le plein échelle. La même que les autres kits :
#: deux frappes simultanées doivent pouvoir s'additionner sans saturer.
RESERVE_DB = -6.0

#: Équilibre interne du kit, en dB. Jugement d'écoute repris des kits existants.
TRIM = {"kick": 0.0, "snare": -3.0, "hihat": -13.0, "crash": -9.0, "tom": -5.0}


def destination(kit_id: str) -> Path:
    """Où installer, d'après la configuration réelle d'Asaph.

    On passe par `get_settings` plutôt que de recalculer le chemin : le
    répertoire de données se déplace par variable d'environnement, et un script
    qui devinerait installerait le kit là où le serveur ne le cherche pas.
    """
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from asaph.config import get_settings

    return get_settings().kits_dir / kit_id


def niveau_attaque(chemin: Path) -> float:
    """RMS des cinquante premières millisecondes, en valeur linéaire.

    Cinquante millisecondes parce que c'est ce qu'on entend d'une frappe : une
    moyenne sur tout le fichier ferait passer une cymbale qui sonne huit
    secondes pour un instrument discret.
    """
    import numpy as np
    import soundfile as sf

    y, sr = sf.read(str(chemin))
    mono = np.asarray(y, dtype=float)
    if mono.ndim > 1:
        mono = mono.mean(axis=1)
    return float(np.sqrt(np.mean(mono[: int(0.050 * sr)] ** 2)))


def encoder(source: Path, cible: Path) -> None:
    """Normalise à `RESERVE_DB` puis encode en Opus."""
    import numpy as np
    import soundfile as sf

    y, sr = sf.read(str(source))
    y = np.asarray(y, dtype=float)
    crete = float(np.max(np.abs(y))) or 1.0
    y = y * (10 ** (RESERVE_DB / 20) / crete)

    with tempfile.TemporaryDirectory() as tmp:
        plat = Path(tmp) / "normalise.wav"
        sf.write(str(plat), y, sr, subtype="FLOAT")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(plat),
             "-c:a", "libopus", "-b:a", str(DEBIT), str(cible)],
            check=True,
        )


def seuils(nombre: int) -> list[int]:
    """Seuils de vélocité de `nombre` couches, régulièrement répartis.

    La première part toujours à 1 : sans elle, une frappe très douce ne
    trouverait aucune couche et la pièce serait muette là où elle devrait être
    discrète.
    """
    return [1] + [round(127 * i / nombre) for i in range(1, nombre)]


def rassembler(source: Path) -> dict[str, list[Path]]:
    """Groupe les `<pièce>-<nuance>.wav` par pièce, du plus doux au plus fort."""
    par_piece: dict[str, list[Path]] = {}
    for chemin in sorted(source.glob("*.wav")):
        piece = chemin.stem.split("-")[0]
        if piece in PIECES:
            par_piece.setdefault(piece, []).append(chemin)

    for piece, fichiers in par_piece.items():
        fichiers.sort(key=niveau_attaque)
        if len(fichiers) > COUCHES_MAX:
            print(f"  {piece} : {len(fichiers)} couches, on garde les "
                  f"{COUCHES_MAX} plus fortes")
            del fichiers[: len(fichiers) - COUCHES_MAX]
    return par_piece


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("source", type=Path, help="dossier des <pièce>-<nuance>.wav")
    a.add_argument("--id", required=True, help="identifiant du kit, sans espace")
    a.add_argument("--nom", required=True, help="nom affiché dans les réglages")
    a.add_argument("--credit", required=True,
                   help="d'où viennent ces sons, en une phrase — affiché tel quel")
    args = a.parse_args()

    if not args.id.isidentifier():
        raise SystemExit(f"Identifiant inutilisable : {args.id!r}")

    par_piece = rassembler(args.source)
    if not par_piece:
        raise SystemExit(f"Aucun échantillon de pièce connue dans {args.source}")

    cible = destination(args.id)
    depot = Path(__file__).resolve().parent.parent
    if depot in cible.resolve().parents or cible.resolve() == depot:
        raise SystemExit(
            f"Refus d'installer dans le dépôt ({cible}). Un kit local reste "
            "chez l'utilisateur — voir l'en-tête de ce script."
        )
    cible.mkdir(parents=True, exist_ok=True)

    manifeste: dict[str, object] = {
        "name": args.nom,
        "credit": args.credit,
        "trim": {p: TRIM[p] for p in par_piece if p in TRIM},
        "pieces": {},
    }

    print(f"\n{'pièce':8s}{'couches':>8s}   fichiers")
    for piece in PIECES:
        fichiers = par_piece.get(piece)
        if not fichiers:
            continue
        marches = seuils(len(fichiers))
        couches = []
        for rang, (source, seuil) in enumerate(zip(fichiers, marches, strict=True)):
            nom = f"{piece}-{rang}.opus"
            encoder(source, cible / nom)
            couches.append({"midi": MIDI_BASE + rang * MIDI_PAS,
                            "from": seuil, "file": nom})
        manifeste["pieces"][piece] = couches
        print(f"{piece:8s}{len(couches):8d}   " +
              ", ".join(f"{c['file']} ≥{c['from']}" for c in couches))

    (cible / "kit.json").write_text(
        json.dumps(manifeste, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    poids = sum(f.stat().st_size for f in cible.iterdir()) / 1024
    print(f"\nInstallé dans {cible} ({poids:.0f} Kio).")
    print("Redémarrer Asaph, ou recharger la page : le kit apparaît dans "
          "Réglages → Audio & pad.")


if __name__ == "__main__":
    main()
