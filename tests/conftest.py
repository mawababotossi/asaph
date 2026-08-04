"""Fixtures globales pour tous les tests."""

from __future__ import annotations

import tempfile
from pathlib import Path

import pytest

from asaph.config import Settings


@pytest.fixture(scope="session")
def test_data_dir() -> Path:
    """Chemin vers le répertoire fixtures/ contenant les fichiers de test."""
    return Path(__file__).parent / "fixtures"


@pytest.fixture
def temp_dir() -> Path:
    """Répertoire temporaire isolé pour chaque test.

    Se nettoie automatiquement après le test.
    """
    with tempfile.TemporaryDirectory() as tmpdir:
        yield Path(tmpdir)


@pytest.fixture
def settings_override(temp_dir: Path) -> Settings:
    """Settings de test avec chemins temporaires.

    Utilise un répertoire temporaire pour éviter les conflits
    avec les données réelles de l'application.

    `data_dir` est passé explicitement : depuis qu'il est indépendant de
    `base_dir`, il vaut par défaut le répertoire personnel de l'utilisateur.
    L'omettre ferait écrire les tests dans la vraie bibliothèque.
    """
    settings = Settings(
        base_dir=temp_dir,
        data_dir=temp_dir / "data",
        stem_model="htdemucs_6s",  # Modèle plus rapide pour tests
    )
    # Créer les répertoires nécessaires
    settings.ensure_dirs()
    return settings
