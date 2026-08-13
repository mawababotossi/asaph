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

# TODO(licence): `madmom` (via `crepe_notes`) a ses modèles pré-entraînés sous
# CC BY-NC-SA — usage non commercial seulement. `docs/transcription.md`
# (~1114-1120, ~452-457) documentait une décision délibérée d'éviter `madmom`
# pour cette raison précise. Sa réintroduction ici pour la basse est une
# exception consciente et temporaire, à trancher avant toute sortie
# commerciale (branche `market-ready`) — ne pas la lever silencieusement.
#
# Capacité distincte de `SEPARATION_MODULES`, jamais fondue dedans : celle-ci
# est vérifiée globalement pour déléguer *toute* tâche, et y ajouter des
# modules optionnels ferait déléguer même ce qui n'a rien à voir avec la
# basse dès que l'extra `bass_crepe` manque.
CREPE_BASS_MODULES = ("crepe", "madmom", "tensorflow", "pretty_midi")

# Sous-stems de batterie (`drumsep`, Hybrid Demucs affiné, MIT — aucune
# réserve de licence, contrairement à la voie crepe ci-dessus). Strict
# sous-ensemble de `SEPARATION_MODULES`, mais déclaré à part pour la même
# raison que `CREPE_BASS_MODULES` : la capacité se vérifie là où l'on s'en
# sert, pas fondue dans le tout-ou-rien de la séparation.
DRUMSEP_MODULES = ("torch", "demucs", "librosa", "soundfile")

# Variable posée dans l'environnement du sous-processus moteur. Elle empêche un
# environnement dédié incomplet de se déléguer le travail à lui-même
# indéfiniment : voir `asaph.core.engine`.
ENGINE_CHILD_ENV = "ASAPH_ENGINE_CHILD"

# Posé dans l'environnement dédié une fois `pip install` terminé avec succès.
# Sans lui, la seule présence de `bin/python` — créée dès la première étape de
# `engine.install()`, bien avant que les paquets ne soient téléchargés —
# suffirait à faire croire le moteur prêt. Un import mettrait alors un job en
# file qu'aucun ouvrier ne peut jamais traiter.
ENGINE_READY_MARKER = ".ready"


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


def missing_crepe_bass_modules() -> list[str]:
    """Modules de la basse via `crepe_notes` absents de l'interpréteur courant."""
    return [m for m in CREPE_BASS_MODULES if not _importable(m)]


def has_crepe_bass_engine() -> bool:
    """Vrai si l'interpréteur courant peut transcrire la basse via `crepe_notes`.

    Ne vérifie que le process courant, contrairement à `has_separation_engine`
    qui regarde aussi l'environnement dédié : il n'existe qu'un seul marqueur
    `.ready`, posé pour l'extra `separation` dans son ensemble, qui ne dit pas
    si `bass_crepe` a été installé avec. Sans un second marqueur, mieux vaut
    sous-déclarer que sur-déclarer cette capacité optionnelle.
    """
    return not missing_crepe_bass_modules()


def missing_drumsep_modules() -> list[str]:
    """Modules des sous-stems de batterie absents de l'interpréteur courant."""
    return [m for m in DRUMSEP_MODULES if not _importable(m)]


def has_drumsep_engine() -> bool:
    """Vrai si l'interpréteur courant peut séparer la batterie en sous-stems.

    Même contrat que `has_crepe_bass_engine` : le process courant seulement,
    et sans rien dire des poids — eux se téléchargent et se vérifient au
    premier appel, voir `transcriber_drums_substems._poids`.
    """
    return not missing_drumsep_modules()


def engine_dir(settings: Settings | None = None) -> Path:
    """Répertoire de l'environnement dédié au moteur."""
    settings = settings or get_settings()
    return settings.data_dir / "engine"


def _engine_venv_interpreter(settings: Settings | None = None) -> Path | None:
    """Interpréteur de l'environnement dédié, s'il existe et est exécutable —
    sans égard à l'avancement de l'installation des paquets.

    Réservé à `engine.install()`, qui doit pouvoir constater que la commande
    `python -m venv` a bien produit un interpréteur juste après l'avoir
    lancée, avant même que `pip install` ne démarre. Tout autre appelant veut
    `engine_python()`.
    """
    root = engine_dir(settings)
    candidate = (
        root / "Scripts" / "python.exe"
        if sys.platform == "win32"
        else root / "bin" / "python"
    )
    return candidate if candidate.is_file() else None


def engine_python(settings: Settings | None = None) -> Path | None:
    """Interpréteur de l'environnement dédié, prêt à séparer.

    Exige, en plus de l'interpréteur lui-même, que l'installation ait été
    menée à son terme (voir `ENGINE_READY_MARKER`) : sa seule présence est
    posée dès `python -m venv`, bien avant que les paquets ne soient
    téléchargés.
    """
    settings = settings or get_settings()
    candidate = _engine_venv_interpreter(settings)
    if candidate is None:
        return None
    if not (engine_dir(settings) / ENGINE_READY_MARKER).is_file():
        return None
    return candidate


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
        "bass_crepe": has_crepe_bass_engine(),
    }
