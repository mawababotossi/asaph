"""Migration des données depuis l'ancien emplacement (dans le paquet).

Historiquement, `asaph/data/` vivait à l'intérieur du paquet Python — donc au
milieu du code versionné, dans un répertoire que git ne suit pas (`*.db`,
`*.wav` sont ignorés) mais qu'il nettoie. Un changement de branche ou un
`git clean` suffisait à effacer toute la bibliothèque de l'utilisateur.

Ce module déplace ces données une fois pour toutes vers `settings.data_dir`.
"""

from __future__ import annotations

import logging
import shutil
from pathlib import Path

from ..config import Settings

log = logging.getLogger(__name__)


def _has_content(path: Path) -> bool:
    """Vrai si le répertoire contient au moins un fichier.

    On compte les fichiers, pas les entrées : `ensure_dirs()` peut avoir créé
    une arborescence vide (stems/, previews/, backups/…) à la destination, et
    un squelette vide ne doit pas bloquer la migration à tout jamais.
    """
    return path.is_dir() and any(p.is_file() for p in path.rglob("*"))


def migrate_legacy_data_dir(settings: Settings) -> bool:
    """Déplace `base_dir/data` vers `data_dir` si nécessaire.

    Ne fait rien — et ne détruit jamais rien — si les deux emplacements
    contiennent des données : dans ce cas on alerte et on laisse l'arbitrage
    à l'utilisateur.

    Returns:
        True si des données ont effectivement été déplacées.
    """
    legacy = settings.legacy_data_dir
    target = settings.data_dir

    if not _has_content(legacy):
        return False

    if legacy.resolve() == target.resolve():
        return False  # configuration explicite sur l'ancien chemin, on respecte

    if _has_content(target):
        log.warning(
            "Données présentes aux deux emplacements : %s et %s. "
            "Aucune migration automatique — fusionnez-les manuellement.",
            legacy, target,
        )
        return False

    target.parent.mkdir(parents=True, exist_ok=True)

    if target.exists():
        # Cible déjà créée par ensure_dirs() : fusionner, sans imbriquer.
        _merge_into(legacy, target)
        legacy.rmdir()
    else:
        shutil.move(str(legacy), str(target))

    log.warning("Données migrées : %s -> %s", legacy, target)
    return True


def _merge_into(source: Path, target: Path) -> None:
    """Déplace le contenu de `source` dans `target`, répertoire par répertoire.

    `shutil.move(dir, existing_dir)` déplace *dans* la destination et produirait
    `target/stems/stems`. On descend donc dans les répertoires déjà présents à la
    destination — vides à ce stade, l'appelant l'a vérifié — au lieu de les écraser.
    """
    target.mkdir(parents=True, exist_ok=True)
    for entry in source.iterdir():
        destination = target / entry.name
        if entry.is_dir() and destination.is_dir():
            _merge_into(entry, destination)
            entry.rmdir()
        else:
            shutil.move(str(entry), str(destination))
