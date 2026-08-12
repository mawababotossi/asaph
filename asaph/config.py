"""Configuration globale d'Asaph — typée via Pydantic Settings."""

from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings


def default_data_dir() -> Path:
    """Répertoire des données utilisateur, en dehors de l'arborescence du code.

    Le code est versionné et peut être effacé par git (changement de branche,
    ``git clean``, suppression d'un worktree) ; les données de l'utilisateur ne
    doivent jamais partager ce sort. On suit donc les conventions de chaque OS.

    Surchargeable par la variable d'environnement ``ASAPH_DATA_DIR``.

    Sous Linux, on n'utilise volontairement PAS ``XDG_DATA_HOME`` : les
    environnements confinés (snap, Flatpak) la réécrivent vers leur bac à sable
    — un terminal ouvert depuis VS Code en snap donne
    ``~/snap/code/254/.local/share``. La bibliothèque changerait alors
    d'emplacement selon la façon de lancer Asaph, et l'utilisateur y verrait
    ses chants disparaître. ``$HOME`` reste correct dans ces environnements ;
    on s'y ancre, et ``ASAPH_DATA_DIR`` reste la porte de sortie explicite.
    """
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        root = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
        return root / "Asaph"

    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Asaph"

    return Path.home() / ".local" / "share" / "asaph"


def total_ram_gb() -> float | None:
    """RAM physique de la machine, en gigaoctets, ou None si indéterminable.

    Volontairement sans dépendance : `psutil` ne vaut pas d'être tiré pour une
    seule lecture. `os.sysconf` couvre Linux et macOS ; ailleurs on renvoie
    None, et l'appelant retombe sur un défaut prudent.
    """
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024**3
    except (ValueError, OSError, AttributeError):
        return None


def default_stem_segment() -> float:
    """Taille de tranche demucs adaptée à la RAM de la machine, en secondes.

    La séparation est de loin la tâche la plus gourmande d'Asaph, et son pic
    mémoire est à peu près proportionnel à cette valeur : c'est le seul levier
    qui compte vraiment. Le défaut de demucs (7,8 s pour htdemucs) suppose une
    station de travail ; sur un portable à 8 Go il fait grimper le RSS à 4-5 Go
    et le noyau se met à tuer des process au hasard — y compris ceux de
    l'utilisateur, sans rapport avec Asaph.

    On préfère donc partir de la machine plutôt que d'une constante. Une
    séparation plus lente est un désagrément ; une séance de travail perdue
    parce que le navigateur a été tué en est un autre, bien pire.

    Le plafond n'est pas un choix de confort : htdemucs est un transformer et
    refuse toute tranche plus longue que celle de son entraînement (7,8 s).
    Monter au-delà ne ralentirait pas la séparation, il la ferait échouer.
    """
    ram = total_ram_gb()
    if ram is None:
        return 5.0
    if ram < 6:
        return 3.0
    if ram < 12:
        return 5.0
    return 7.0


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
    def kits_dir(self) -> Path:
        """Kits de batterie installés localement, un sous-répertoire par kit.

        Hors du dépôt, et c'est le point : un kit prélevé sur un enregistrement
        du commerce appartient à celui qui possède l'enregistrement, pas au
        logiciel. Il vit donc dans les données de l'utilisateur, comme ses
        chants — jamais dans le paquet distribué.
        """
        return self.data_dir / "kits"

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

    # Budget mémoire de la séparation. Voir `default_stem_segment` pour le
    # raisonnement ; `ASAPH_STEM_SEGMENT` permet de le forcer.
    stem_segment: float = Field(default_factory=default_stem_segment)
    # Chaque thread BLAS/torch alloue son propre espace de travail : moins de
    # threads, c'est un pic mémoire plus bas et une machine qui reste utilisable
    # pendant la séparation. On laisse un cœur libre, jamais plus de 4 — au-delà
    # le gain de vitesse est marginal et le coût mémoire, lui, ne l'est pas.
    # `0` rend la main aux réglages par défaut de torch.
    stem_threads: int = Field(default_factory=lambda: max(1, min(4, (os.cpu_count() or 2) - 1)))
    # Codec de diffusion produit à l'import. Le navigateur choisit ce qu'il
    # réclame ; celui-ci est simplement celui qu'on prépare d'avance.
    stem_codec: str = "opus"

    # Gouverne uniquement si `engine.install()` embarque l'extra optionnel
    # `bass_crepe` (`crepe`, `madmom`, `tensorflow`, `pretty_midi`) — voir
    # `capabilities.CREPE_BASS_MODULES`. Ce n'est **pas** ce qui choisit la
    # méthode utilisée à la transcription : ce choix-là est un réglage
    # utilisateur (`settings.bass_transcriber` en base, lu par
    # `transcrire_basse` dans `services/transcription_service.py`), pas une
    # configuration de déploiement. Sans cet extra installé, choisir
    # `crepe_notes` dans les réglages n'a aucun effet : la transcription se
    # replie silencieusement sur `pyin`.
    # TODO(licence): `crepe_notes` dépend de `madmom`, CC BY-NC-SA — voir
    # `docs/transcription.md` (~1114-1120, ~452-457) et
    # `asaph/transcriber_bass_crepe.py`. Défaut à `"pyin"` pour ne pas
    # imposer cette dépendance par défaut.
    bass_transcriber: Literal["pyin", "crepe_notes"] = "pyin"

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


# Les constantes de rétro-compatibilité (`BASE_DIR`, `STEM_NAMES`, `PORT`…) ont
# été supprimées au Lot 9. Elles figeaient la configuration à l'import du module,
# ce qui rendait `ASAPH_DATA_DIR` sans effet sur tout code les lisant : passer par
# `get_settings()` est le seul accès qui reflète l'environnement réel.

# Note : la création des répertoires n'est volontairement PAS faite ici.
# data_dir pointe désormais vers le répertoire personnel de l'utilisateur ;
# un simple `import asaph.config` ne doit pas y écrire. C'est le lifespan du
# serveur qui appelle ensure_dirs() explicitement.
