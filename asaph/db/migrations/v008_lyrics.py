"""Migration v008 — Les paroles d'un chant.

Le texte n'est pas rangé dans `sections`, et c'est le seul point de conception
qui se voit d'ici. Un refrain se chante trois fois ; s'il vivait dans la
section, il serait écrit trois fois, et corriger une faute de frappe n'en
corrigerait qu'une sur trois.

Une colonne à part porte donc des blocs, et ce sont les blocs qui désignent les
sections où ils se chantent. La conséquence qui compte : `sections/redetect`
régénère tous les identifiants de sections, et un rattachement rangé côté
section partirait avec eux. Ici, les liens deviennent orphelins et le texte
reste — on répare un rattachement, on ne resaisit pas un chant.
"""

from __future__ import annotations

import aiosqlite

VERSION = 8
DESCRIPTION = "Paroles, en blocs rattachés aux sections"


async def upgrade(db: aiosqlite.Connection) -> None:
    await db.executescript("""
        ALTER TABLE songs ADD COLUMN lyrics TEXT NOT NULL DEFAULT '[]';
    """)
