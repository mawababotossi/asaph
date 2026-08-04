"""Sauvegardes de la base SQLite.

La base tient dans quelques dizaines de kilo-octets : un instantané à chaque
démarrage, avec rotation, coûte quasiment rien et couvre le cas qui fait mal —
une base perdue ou corrompue alors que les stems, eux, sont toujours là.

On utilise l'API `backup()` de sqlite3, qui produit un instantané cohérent même
lorsque la base est ouverte par ailleurs (le serveur, une autre connexion).
"""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime
from pathlib import Path

from ..config import Settings

log = logging.getLogger(__name__)

DEFAULT_KEEP = 30
_STEM = "asaph-"
_SUFFIX = ".db"


def _unique_path(backups_dir: Path, stamp: str) -> Path:
    """Chemin libre pour l'horodatage donné (deux démarrages dans la même seconde)."""
    candidate = backups_dir / f"{_STEM}{stamp}{_SUFFIX}"
    counter = 1
    while candidate.exists():
        candidate = backups_dir / f"{_STEM}{stamp}-{counter}{_SUFFIX}"
        counter += 1
    return candidate


def rotate_backups(backups_dir: Path, keep: int = DEFAULT_KEEP) -> list[Path]:
    """Supprime les sauvegardes les plus anciennes au-delà de `keep`.

    L'horodatage `%Y%m%d-%H%M%S` se trie lexicographiquement dans l'ordre
    chronologique, donc un tri sur le nom suffit.

    Returns:
        Les fichiers supprimés.
    """
    if keep < 0 or not backups_dir.is_dir():
        return []

    existing = sorted(
        p for p in backups_dir.glob(f"{_STEM}*{_SUFFIX}") if p.is_file()
    )
    removed: list[Path] = []
    for path in existing[: max(0, len(existing) - keep)]:
        try:
            path.unlink()
            removed.append(path)
        except OSError:
            log.exception("Impossible de supprimer la sauvegarde %s", path)
    return removed


def snapshot_db(settings: Settings, *, keep: int = DEFAULT_KEEP) -> Path | None:
    """Prend un instantané de la base et applique la rotation.

    Returns:
        Le chemin de la sauvegarde créée, ou None si la base n'existe pas encore.
    """
    if not settings.db_path.exists():
        return None

    backups_dir = settings.backups_dir
    backups_dir.mkdir(parents=True, exist_ok=True)
    # Heure locale (explicitement datée) : ces noms sont lus par un humain qui
    # cherche « la sauvegarde d'avant le culte de dimanche ».
    stamp = f"{datetime.now().astimezone():%Y%m%d-%H%M%S}"
    destination = _unique_path(backups_dir, stamp)

    source = sqlite3.connect(str(settings.db_path))
    try:
        target = sqlite3.connect(str(destination))
        try:
            source.backup(target)
        finally:
            target.close()
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        source.close()

    rotate_backups(backups_dir, keep)
    log.info("Sauvegarde de la base : %s", destination)
    return destination
