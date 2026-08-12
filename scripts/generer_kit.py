#!/usr/bin/env python3
"""Fabrique le kit de batterie embarqué d'Asaph.

Pourquoi générer plutôt que collecter. Le plan demandait un kit CC0, licence
vérifiée avant de choisir les échantillons. Un kit *synthétisé par ce script*
règle la question à la racine : il n'y a pas de provenance à vérifier, pas de
condition d'attribution à respecter, pas de doute six mois plus tard sur ce
qu'on a le droit de vendre. Le son est celui d'une boîte à rythmes acoustique
plutôt que d'une vraie batterie, et c'est le prix assumé.

Ce que ça ne compromet pas : le jeu. Asaph rejoue les instants et les nuances
de l'enregistrement d'origine — c'est là que se trouve la reconnaissance d'un
morceau, bien plus que dans le timbre de la caisse claire. Remplacer ces
fichiers par un kit enregistré est un simple échange de fichiers : le manifeste
`asaph/web/src/audio/kits.ts` est le seul endroit à toucher.

Deux couches de vélocité par pièce. Une frappe forte n'est pas une frappe douce
montée en volume : elle est plus brillante et sonne plus longtemps. Sans cette
deuxième couche, un morceau nuancé s'entend comme une machine, ce qui est très
exactement ce qu'on cherche à éviter.

    python scripts/generer_kit.py

Écrit dans `asaph/web/public/kits/asaph/`. Déterministe : deux exécutions
produisent des fichiers identiques, donc relancer le script ne salit pas le
dépôt.
"""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

SR = 44100

DESTINATION = (
    Path(__file__).resolve().parent.parent / "asaph" / "web" / "public" / "kits" / "asaph"
)

#: Marge sous le plein échelle, en dB. Deux frappes simultanées — une grosse
#: caisse et une charleston sur le même temps — doivent pouvoir s'additionner
#: sans saturer le canal.
RESERVE_DB = -6.0


# ---------------------------------------------------------------------------
# Briques
# ---------------------------------------------------------------------------


def _temps(duree: float) -> np.ndarray:
    return np.arange(int(duree * SR)) / SR


def _bruit(duree: float, graine: int) -> np.ndarray:
    """Bruit blanc reproductible. La graine fait partie du son : elle le fige."""
    return np.random.default_rng(graine).standard_normal(int(duree * SR))


def _teinter(
    signal: np.ndarray, *, passe_haut: float = 0.0, passe_bas: float = 0.0, pente: int = 2
) -> np.ndarray:
    """Filtre à phase nulle, appliqué dans le domaine des fréquences.

    Sans récursion ni scipy : sur des sons d'une poignée de milliers
    d'échantillons, une multiplication spectrale est plus courte à écrire et
    plus facile à lire qu'un filtre récursif.

    La phase nulle a un défaut connu — elle étale l'énergie *avant* l'attaque —
    et c'est pour cela que l'enveloppe s'applique toujours après le filtrage :
    elle écrase la pré-oscillation là où elle s'entendrait, juste avant le coup.
    """
    spectre = np.fft.rfft(signal)
    f = np.fft.rfftfreq(signal.size, 1 / SR)
    gain = np.ones_like(f)

    if passe_haut > 0:
        rapport = np.maximum(f, 1e-9) / passe_haut
        gain *= rapport**pente / (1 + rapport**pente)
    if passe_bas > 0:
        gain *= 1 / (1 + (f / passe_bas) ** pente)

    return np.fft.irfft(spectre * gain, n=signal.size)


def _decroissance(duree: float, tau: float, *, courbure: float = 1.0) -> np.ndarray:
    """Enveloppe percussive : attaque instantanée, extinction exponentielle."""
    t = _temps(duree)
    return np.exp(-((t / tau) ** courbure))


def _adoucir_les_bords(signal: np.ndarray) -> np.ndarray:
    """Deux millisecondes de fondu à chaque extrémité.

    À l'attaque, cela évite le clic du premier échantillon non nul ; à la fin,
    celui d'une queue coupée au-dessus de zéro. Deux millisecondes ne s'entendent
    pas comme un fondu, mais suppriment les deux discontinuités.
    """
    n = min(int(0.002 * SR), signal.size // 2)
    if n < 2:
        return signal
    sortie = signal.copy()
    rampe = np.linspace(0.0, 1.0, n)
    sortie[:n] *= rampe
    sortie[-n:] *= rampe[::-1]
    return sortie


def _glissando(duree: float, depart: float, arrivee: float) -> np.ndarray:
    """Sinusoïde dont la hauteur descend — le corps d'une grosse caisse ou d'un tom."""
    n = int(duree * SR)
    f = np.linspace(depart, arrivee, n)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


# ---------------------------------------------------------------------------
# Les cinq pièces, en deux nuances
# ---------------------------------------------------------------------------


def grosse_caisse(fort: bool) -> np.ndarray:
    duree = 0.45 if fort else 0.38
    corps = _glissando(duree, 115.0 if fort else 100.0, 44.0)
    corps *= _decroissance(duree, 0.075 if fort else 0.065)

    # Le battant sur la peau : c'est lui qui traverse une sono d'église, bien
    # plus que le grave, et c'est lui qui change entre une frappe douce et une
    # frappe appuyée.
    clic = _teinter(_bruit(duree, 11), passe_haut=1800, passe_bas=5000, pente=3)
    clic *= _decroissance(duree, 0.006 if fort else 0.004)

    return corps + clic * (0.28 if fort else 0.12)


def caisse_claire(fort: bool) -> np.ndarray:
    duree = 0.30 if fort else 0.22
    t = _temps(duree)

    # Le timbre — les spires métalliques sous la peau. Large et brillant.
    timbre = _teinter(
        _bruit(duree, 22),
        passe_haut=900 if fort else 1300,
        passe_bas=7000 if fort else 5500,
        pente=2,
    )
    timbre *= _decroissance(duree, 0.055 if fort else 0.035, courbure=0.85)

    # Le corps : deux modes de la peau, qui donnent la note de la caisse.
    peau = np.sin(2 * np.pi * 185 * t) + 0.6 * np.sin(2 * np.pi * 330 * t)
    peau *= _decroissance(duree, 0.030)

    return timbre * (0.85 if fort else 0.70) + peau * 0.45


def charleston(fort: bool) -> np.ndarray:
    """Charleston fermée. L'ouverte serait une sixième pièce, que rien ne détecte."""
    duree = 0.09 if fort else 0.06
    metal = _teinter(
        _bruit(duree, 33),
        passe_haut=6500 if fort else 7500,
        passe_bas=13000,
        pente=3,
    )
    metal *= _decroissance(duree, 0.016 if fort else 0.009, courbure=0.8)
    return metal


def cymbale(fort: bool) -> np.ndarray:
    """Cymbale crash : longue, et c'est sa longueur qui la distingue à l'analyse."""
    duree = 2.4 if fort else 1.7
    t = _temps(duree)

    metal = _teinter(_bruit(duree, 44), passe_haut=2600, passe_bas=11000, pente=2)
    # Deux temps d'extinction superposés : l'éclat part vite, le corps traîne.
    metal *= 0.55 * _decroissance(duree, 0.06) + 0.45 * _decroissance(
        duree, 0.85 if fort else 0.55, courbure=0.75
    )

    # Un très léger battement : sans lui la queue sonne comme du souffle de
    # cassette plutôt que comme du métal qui vibre.
    metal *= 1 + 0.08 * np.sin(2 * np.pi * 7.3 * t)

    return metal * (1.0 if fort else 0.8)


def tom(fort: bool) -> np.ndarray:
    duree = 0.55 if fort else 0.45
    corps = _glissando(duree, 210.0 if fort else 190.0, 125.0)
    corps *= _decroissance(duree, 0.14 if fort else 0.11)

    frappe = _teinter(_bruit(duree, 55), passe_haut=1200, passe_bas=4000, pente=2)
    frappe *= _decroissance(duree, 0.005)

    return corps + frappe * (0.18 if fort else 0.10)


PIECES = {
    "kick": grosse_caisse,
    "snare": caisse_claire,
    "hihat": charleston,
    "crash": cymbale,
    "tom": tom,
}


# ---------------------------------------------------------------------------
# Écriture
# ---------------------------------------------------------------------------


def _ecrire(chemin: Path, signal: np.ndarray) -> int:
    """Normalise à la réserve prévue et écrit un WAV mono 16 bits."""
    signal = _adoucir_les_bords(signal)
    crete = float(np.abs(signal).max())
    if crete > 0:
        signal = signal / crete * (10 ** (RESERVE_DB / 20))

    pcm = np.clip(signal * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(str(chemin), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    return chemin.stat().st_size


PROVENANCE = """\
# Kit de batterie « Asaph »

Ces dix fichiers ne viennent d'aucune banque de sons. Ils sont **synthétisés**
par `scripts/generer_kit.py`, dans ce dépôt, à partir de bruit et de sinusoïdes.

Conséquence, et c'est la raison du choix : aucune licence tierce ne s'y
applique. Rien à créditer, rien à vérifier avant une distribution commerciale,
aucune condition qui puisse changer d'avis. Ils appartiennent au projet.

Le son est celui d'une batterie synthétique. Ce qu'Asaph rejoue fidèlement,
c'est le **jeu** du batteur d'origine — les instants et les nuances relevés sur
l'enregistrement — pas son timbre.

Pour y substituer un kit enregistré : déposer les fichiers ici et corriger le
manifeste `asaph/web/src/audio/kits.ts`. Rien d'autre dans le code ne connaît
ces noms.
"""


def main() -> None:
    DESTINATION.mkdir(parents=True, exist_ok=True)
    total = 0

    for nom, fabriquer in PIECES.items():
        for nuance, fort in (("doux", False), ("fort", True)):
            chemin = DESTINATION / f"{nom}-{nuance}.wav"
            octets = _ecrire(chemin, fabriquer(fort))
            total += octets
            print(f"  {chemin.name:<16} {octets / 1024:6.0f} ko")

    (DESTINATION / "PROVENANCE.md").write_text(PROVENANCE, encoding="utf-8")
    print(f"\n{len(PIECES) * 2} échantillons, {total / 1024:.0f} ko au total.")
    print(f"→ {DESTINATION}")


if __name__ == "__main__":
    main()
