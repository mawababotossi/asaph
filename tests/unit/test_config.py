"""Tests de la configuration — en particulier l'emplacement des données.

Le point sensible : `data_dir` doit être indépendant de `base_dir`, sans quoi
effacer le code efface la bibliothèque de l'utilisateur.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from asaph.config import Settings, default_data_dir

pytestmark = pytest.mark.unit


class TestDefaultDataDir:
    def test_is_outside_the_package(self) -> None:
        package_dir = Path(__file__).resolve().parents[2] / "asaph"

        assert package_dir not in default_data_dir().parents

    def test_uses_local_share_on_linux(self, monkeypatch) -> None:
        monkeypatch.setattr("sys.platform", "linux")
        monkeypatch.delenv("XDG_DATA_HOME", raising=False)

        assert default_data_dir() == Path.home() / ".local" / "share" / "asaph"

    def test_ignores_xdg_data_home_on_linux(self, monkeypatch) -> None:
        """Régression : snap et Flatpak réécrivent `XDG_DATA_HOME`.

        Un terminal ouvert depuis VS Code en snap donne
        `~/snap/code/254/.local/share` : suivre la variable donnait deux
        bibliothèques distinctes selon la façon de lancer Asaph.
        """
        monkeypatch.setattr("sys.platform", "linux")
        monkeypatch.setenv("XDG_DATA_HOME", str(Path.home() / "snap" / "code" / "254" / ".local" / "share"))

        assert default_data_dir() == Path.home() / ".local" / "share" / "asaph"

    def test_uses_application_support_on_macos(self, monkeypatch) -> None:
        monkeypatch.setattr("sys.platform", "darwin")

        expected = Path.home() / "Library" / "Application Support" / "Asaph"
        assert default_data_dir() == expected

    def test_uses_appdata_on_windows(self, monkeypatch) -> None:
        monkeypatch.setattr("sys.platform", "win32")
        monkeypatch.setenv("APPDATA", r"C:\Users\tym\AppData\Roaming")

        assert default_data_dir() == Path(r"C:\Users\tym\AppData\Roaming") / "Asaph"


class TestSettingsPaths:
    def test_data_dir_is_independent_of_base_dir(self, temp_dir: Path) -> None:
        settings = Settings(base_dir=temp_dir / "code", data_dir=temp_dir / "user")

        assert settings.data_dir == temp_dir / "user"
        assert settings.web_dir == temp_dir / "code" / "web"

    def test_data_dir_is_overridable_by_env(self, monkeypatch, temp_dir: Path) -> None:
        """Régression : `data_dir` était une property, donc non surchargeable."""
        monkeypatch.setenv("ASAPH_DATA_DIR", str(temp_dir / "ailleurs"))

        settings = Settings()

        assert settings.data_dir == temp_dir / "ailleurs"
        assert settings.db_path == temp_dir / "ailleurs" / "asaph.db"

    def test_subpaths_derive_from_data_dir(self, temp_dir: Path) -> None:
        settings = Settings(base_dir=temp_dir / "code", data_dir=temp_dir / "user")

        assert settings.stems_dir == temp_dir / "user" / "stems"
        assert settings.previews_dir == temp_dir / "user" / "previews"
        assert settings.pad_files_dir == temp_dir / "user" / "pad_files"
        assert settings.backups_dir == temp_dir / "user" / "backups"
        assert settings.db_path == temp_dir / "user" / "asaph.db"

    def test_legacy_data_dir_points_into_the_package(self, temp_dir: Path) -> None:
        settings = Settings(base_dir=temp_dir / "code", data_dir=temp_dir / "user")

        assert settings.legacy_data_dir == temp_dir / "code" / "data"

    def test_ensure_dirs_creates_everything(self, temp_dir: Path) -> None:
        settings = Settings(base_dir=temp_dir / "code", data_dir=temp_dir / "user")

        settings.ensure_dirs()

        for path in (
            settings.data_dir,
            settings.stems_dir,
            settings.previews_dir,
            settings.pad_files_dir,
            settings.backups_dir,
        ):
            assert path.is_dir()

    def test_importing_config_does_not_touch_the_filesystem(
        self, temp_dir: Path
    ) -> None:
        """Un import ne doit jamais créer de répertoires chez l'utilisateur.

        `data_dir` pointe désormais vers le home : un `import asaph.config` qui
        appellerait `ensure_dirs()` y écrirait à chaque exécution d'un script ou
        d'un test. Vérifié dans un sous-processus, l'import ayant déjà eu lieu ici.
        """
        import os
        import subprocess
        import sys

        target = temp_dir / "jamais_cree"
        env = {**os.environ, "ASAPH_DATA_DIR": str(target)}

        result = subprocess.run(
            [sys.executable, "-c", "import asaph.config"],
            env=env, capture_output=True, text=True, check=False,
        )

        assert result.returncode == 0, result.stderr
        assert not target.exists()
