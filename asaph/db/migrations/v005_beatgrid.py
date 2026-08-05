"""Migration v005 — Grille rythmique.

Ajoute la colonne beatgrid (JSON) à la table songs.

Nullable, et sans valeur par défaut utile : une grille absente n'est pas une
grille vide. Les chants importés avant ce lot n'en ont aucune, et le client
doit pouvoir le distinguer d'un chant dont la détection a échoué — dans les
deux cas la quantification retombe sur le saut immédiat, mais seul le premier
cas justifie de proposer une détection.
"""

from __future__ import annotations

import aiosqlite

VERSION = 5
DESCRIPTION = "Grille rythmique (temps, temps forts, métrique)"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        ALTER TABLE songs ADD COLUMN beatgrid TEXT;
    """)
