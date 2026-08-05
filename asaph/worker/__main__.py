"""Point d'entrée : `python -m asaph.worker`.

Lancé par le serveur au démarrage, ou à la main pour déboguer. Dans les deux
cas le processus reste au premier plan et s'arrête sur SIGINT ou SIGTERM — un
ouvrier ne se démonise pas lui-même : c'est à celui qui le lance de savoir
comment le tuer.
"""

from __future__ import annotations

import asyncio
import logging
import signal
import sys

from ..config import get_settings
from ..db.connection import get_db
from ..db.migrator import run_migrations
from .runner import run

log = logging.getLogger(__name__)


async def _main() -> int:
    settings = get_settings()
    settings.ensure_dirs()

    # Le serveur a normalement migré avant de nous lancer. On le refait quand
    # même : rien ne garantit qu'un ouvrier démarré à la main tombe sur une
    # base à jour, et une migration déjà appliquée ne coûte qu'une lecture.
    async with get_db() as db:
        await run_migrations(db)

    boucle = asyncio.get_running_loop()
    tache = asyncio.create_task(run())

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            boucle.add_signal_handler(sig, tache.cancel)
        except NotImplementedError:
            # Windows n'expose pas add_signal_handler : le processus y sera
            # arrêté par `terminate()`, ce qui suffit.
            pass

    try:
        await tache
    except asyncio.CancelledError:
        pass
    return 0


def main() -> int:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s [asaph.worker] %(message)s"
    )
    try:
        return asyncio.run(_main())
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
