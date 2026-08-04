"""Ce que cette installation d'Asaph sait faire.

Asaph se distribue en deux morceaux volontairement séparés :

* le **lecteur** — bibliothèque, mixage, setlists, lecture des chants déjà
  séparés. Quelques dizaines de mégaoctets, aucune dépendance exotique ;
* le **moteur de séparation** — `torch`, `demucs`, `audio_separator`,
  `librosa`. Plusieurs gigaoctets, nécessaire au seul import d'un chant.

Embarquer le second dans le premier produirait un binaire de ~2,5 Go que
personne ne télécharge. Le moteur s'installe donc à la demande, soit dans le
même interpréteur (`pip install "asaph[separation]"`, cas du développement),
soit dans un environnement dédié sous le répertoire de données (cas du binaire,
qui ne peut rien installer dans lui-même).

Ce module se contente de **constater** laquelle de ces situations est vraie. Il
n'importe jamais les modules qu'il décrit : `find_spec` cherche sans exécuter,
ce qui permet d'interroger les capacités au démarrage sans coût.
"""

from __future__ import annotations

import shutil
import sys
from importlib.util import find_spec
from pathlib import Path

from ..config import Settings, get_settings

# Modules sans lesquels aucune séparation n'est possible. `soundfile` et
# `librosa` couvrent aussi l'analyse (BPM, tonalité, sections), indissociable
# de l'import d'un chant.
SEPARATION_MODULES = ("torch", "demucs", "audio_separator", "librosa", "soundfile")

# Variable posée dans l'environnement du sous-processus moteur. Elle empêche un
# environnement dédié incomplet de se déléguer le travail à lui-même
# indéfiniment : voir `asaph.core.engine`.
ENGINE_CHILD_ENV = "ASAPH_ENGINE_CHILD"


def _importable(module: str) -> bool:
    """Vrai si `module` peut être importé, sans l'importer.

    `find_spec` lève plutôt que de retourner None dans deux cas de figure
    (paquet parent introuvable, module déjà chargé mais sans spec) ; aucun ne
    doit faire tomber la description des capacités.
    """
    try:
        return find_spec(module) is not None
    except (ImportError, ValueError):
        return False


def missing_separation_modules() -> list[str]:
    """Modules de séparation absents de l'interpréteur courant."""
    return [m for m in SEPARATION_MODULES if not _importable(m)]


def has_inprocess_engine() -> bool:
    """Vrai si l'interpréteur courant peut séparer lui-même."""
    return not missing_separation_modules()


def engine_dir(settings: Settings | None = None) -> Path:
    """Répertoire de l'environnement dédié au moteur."""
    settings = settings or get_settings()
    return settings.data_dir / "engine"


def engine_python(settings: Settings | None = None) -> Path | None:
    """Interpréteur de l'environnement dédié, s'il existe et est exécutable."""
    root = engine_dir(settings)
    candidate = (
        root / "Scripts" / "python.exe"
        if sys.platform == "win32"
        else root / "bin" / "python"
    )
    return candidate if candidate.is_file() else None


def has_separation_engine(settings: Settings | None = None) -> bool:
    """Vrai si un moteur de séparation est utilisable, ici ou à côté."""
    return has_inprocess_engine() or engine_python(settings) is not None


def has_ffmpeg() -> bool:
    """Vrai si `ffmpeg` est joignable dans le PATH.

    Contrairement au moteur de séparation, ffmpeg n'est pas optionnel : sans
    lui, ni transcodage ni forme d'onde. On préfère le dire clairement au
    démarrage plutôt que de laisser échouer chaque requête.
    """
    return shutil.which("ffmpeg") is not None


def describe(settings: Settings | None = None) -> dict:
    """État des capacités, tel qu'exposé par l'API et lu par l'interface."""
    settings = settings or get_settings()
    installed_alongside = engine_python(settings) is not None
    return {
        "separation": has_separation_engine(settings),
        "separation_location": (
            "inprocess"
            if has_inprocess_engine()
            else "venv"
            if installed_alongside
            else None
        ),
        "missing_modules": missing_separation_modules(),
        "engine_dir": str(engine_dir(settings)),
        "ffmpeg": has_ffmpeg(),
    }
