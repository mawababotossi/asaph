"""Migration v010 — Le programme d'un culte.

Un programme est une suite d'étapes : tel chant, telle section, et le drapeau
qui dit si elle boucle. La suite est rangée en JSON sur la ligne du programme,
comme `sections` et `lyrics` le sont sur celle du chant. Une table d'étapes
apporterait un ordre à maintenir à la main (`position`) et des jointures, pour
une liste qu'on lit et réécrit toujours en entier — la réordonner *est* le geste
d'édition le plus courant.

Aucune clé étrangère vers `songs` : un programme survit délibérément à la
disparition de ce qu'il désigne. Une étape orpheline se signale en préparation
et se saute en lecture ; l'effacer en cascade ferait disparaître du déroulé une
ligne que personne n'a retirée, au pire moment pour s'en apercevoir.

L'unicité du programme actif n'est pas déclarée en contrainte SQL : SQLite ne
sait pas exprimer « au plus une ligne à vrai » sans index partiel sur une
valeur, et le repository l'assure dans la même transaction que l'activation.
"""

from __future__ import annotations

import aiosqlite

VERSION = 10
DESCRIPTION = "Programmes : le déroulé d'un culte, en étapes"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS programmes (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL DEFAULT '',
            steps       TEXT NOT NULL DEFAULT '[]',
            is_active   INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT NOT NULL
        );
    """)
