"""Configuration globale d'Asaph — typée via Pydantic Settings."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Configuration centralisée, surchargeable par variables d'environnement."""

    model_config = {"env_prefix": "ASAPH_"}

    # -- Chemins ---------------------------------------------------------------
    base_dir: Path = Field(default_factory=lambda: Path(__file__).resolve().parent)

    @property
    def data_dir(self) -> Path:
        return self.base_dir / "data"

    @property
    def stems_dir(self) -> Path:
        return self.data_dir / "stems"

    @property
    def previews_dir(self) -> Path:
        return self.data_dir / "previews"

    @property
    def pad_files_dir(self) -> Path:
        return self.data_dir / "pad_files"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "asaph.db"

    @property
    def web_dir(self) -> Path:
        return self.base_dir / "web"

    # -- Séparation de stems ---------------------------------------------------
    stem_model: str = "bs_roformer"
    bs_roformer_checkpoint: str = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
    stem_names: list[str] = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    stem_sample_rate: int = 44100
    stem_format: str = "wav"

    # -- Serveur ---------------------------------------------------------------
    host: str = "0.0.0.0"
    port: int = 8000

    def ensure_dirs(self) -> None:
        """Crée les répertoires de données si nécessaire.

        Appelé explicitement au démarrage de l'app, pas à l'import.
        """
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.stems_dir.mkdir(parents=True, exist_ok=True)
        self.previews_dir.mkdir(parents=True, exist_ok=True)
        self.pad_files_dir.mkdir(parents=True, exist_ok=True)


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

# Création des répertoires au démarrage (rétro-compatible)
_s.ensure_dirs()
