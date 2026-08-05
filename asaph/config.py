"""Configuration globale d'Asaph — typée via Pydantic Settings."""

from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings


def default_data_dir() -> Path:
    """Répertoire des données utilisateur, en dehors de l'arborescence du code.

    Le code est versionné et peut être effacé par git (changement de branche,
    ``git clean``, suppression d'un worktree) ; les données de l'utilisateur ne
    doivent jamais partager ce sort. On suit donc les conventions de chaque OS.

    Surchargeable par la variable d'environnement ``ASAPH_DATA_DIR``.
    """
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        root = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
        return root / "Asaph"

    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Asaph"

    xdg = os.environ.get("XDG_DATA_HOME")
    root = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return root / "asaph"


class Settings(BaseSettings):
    """Configuration centralisée, surchargeable par variables d'environnement."""

    model_config = {"env_prefix": "ASAPH_"}

    # -- Chemins ---------------------------------------------------------------
    # base_dir : le code (versionné). data_dir : les données (jamais versionnées).
    # Les deux sont indépendants, précisément pour qu'effacer l'un n'efface pas l'autre.
    base_dir: Path = Field(default_factory=lambda: Path(__file__).resolve().parent)
    data_dir: Path = Field(default_factory=default_data_dir)

    @property
    def stems_dir(self) -> Path:
        return self.data_dir / "stems"

    @property
    def previews_dir(self) -> Path:
        return self.data_dir / "previews"

    @property
    def incoming_dir(self) -> Path:
        """Fichiers reçus en attente de séparation.

        Ils vivaient dans `/tmp` : suffisant tant que le traitement suivait
        l'upload dans la même tâche, intenable dès lors qu'un job doit pouvoir
        être repris après un arrêt du serveur. Reprendre suppose que la source
        soit encore là — et `/tmp` est effacé au redémarrage de la machine,
        c'est-à-dire précisément quand la reprise a lieu.

        Le worker efface chaque fichier dès que son job est terminé ; ce
        répertoire est donc normalement vide.
        """
        return self.data_dir / "incoming"

    @property
    def pad_files_dir(self) -> Path:
        return self.data_dir / "pad_files"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "asaph.db"

    @property
    def web_dir(self) -> Path:
        return self.base_dir / "web"

    @property
    def web_dist_dir(self) -> Path:
        """Front compilé par Vite. C'est lui qui est servi en production."""
        return self.web_dir / "dist"

    @property
    def static_dir(self) -> Path | None:
        """Répertoire réellement servi par le serveur, ou None s'il n'y en a pas.

        Seul le build convient. On pourrait croire que servir `web/` à défaut
        rendrait service : c'est le contraire. L'`index.html` des sources
        référence `/src/main.tsx`, que seul Vite sait transformer — le
        navigateur afficherait une page blanche et une erreur de module, alors
        que le vrai problème est qu'on n'a pas compilé. Mieux vaut ne rien
        servir et le dire.
        """
        return self.web_dist_dir if (self.web_dist_dir / "index.html").is_file() else None

    @property
    def legacy_data_dir(self) -> Path:
        """Ancien emplacement des données, à l'intérieur du paquet.

        Conservé pour la migration automatique au démarrage.
        """
        return self.base_dir / "data"

    # -- Séparation de stems ---------------------------------------------------
    stem_model: str = "bs_roformer"
    bs_roformer_checkpoint: str = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
    stem_names: list[str] = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    stem_sample_rate: int = 44100
    stem_format: str = "wav"
    # Codec de diffusion produit à l'import. Le navigateur choisit ce qu'il
    # réclame ; celui-ci est simplement celui qu'on prépare d'avance.
    stem_codec: str = "opus"

    # -- Serveur ---------------------------------------------------------------
    host: str = "0.0.0.0"
    port: int = 8000

    # Ouverture automatique du navigateur au démarrage. Vrai par défaut : c'est
    # le comportement attendu d'un double-clic. À mettre à faux (ASAPH_OPEN_
    # BROWSER=0) pour un serveur lancé à distance ou en conteneur.
    open_browser: bool = True

    # Démarrage de l'ouvrier de séparation par le serveur. Vrai par défaut :
    # sans lui, un import resterait en file indéfiniment. À mettre à faux
    # (ASAPH_WORKER_AUTOSTART=0) pour piloter la file soi-même — les tests de
    # bout en bout le font, afin d'exécuter l'ouvrier dans leur propre
    # processus et de garder la main sur la séparation simulée.
    worker_autostart: bool = True

    def ensure_dirs(self) -> None:
        """Crée les répertoires de données si nécessaire.

        Appelé explicitement au démarrage de l'app, pas à l'import.
        """
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.stems_dir.mkdir(parents=True, exist_ok=True)
        self.previews_dir.mkdir(parents=True, exist_ok=True)
        self.incoming_dir.mkdir(parents=True, exist_ok=True)
        self.pad_files_dir.mkdir(parents=True, exist_ok=True)
        self.backups_dir.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Singleton thread-safe pour la configuration."""
    return Settings()


# --- Rétro-compatibilité (transition progressive) ----------------------------
# Ces constantes seront supprimées une fois toutes les références migrées.
_s = get_settings()
BASE_DIR = _s.base_dir
DATA_DIR = _s.data_dir
STEMS_DIR = _s.stems_dir
PREVIEWS_DIR = _s.previews_dir
DB_PATH = _s.db_path
WEB_DIR = _s.web_dir
STEM_MODEL = _s.stem_model
BS_ROFORMER_CHECKPOINT = _s.bs_roformer_checkpoint
STEM_NAMES = _s.stem_names
STEM_SAMPLE_RATE = _s.stem_sample_rate
STEM_FORMAT = _s.stem_format
HOST = _s.host
PORT = _s.port

# Note : la création des répertoires n'est volontairement PAS faite ici.
# data_dir pointe désormais vers le répertoire personnel de l'utilisateur ;
# un simple `import asaph.config` ne doit pas y écrire. C'est le lifespan du
# serveur qui appelle ensure_dirs() explicitement.
