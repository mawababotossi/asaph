"""Tests de la détection des capacités.

Ces tests ne doivent rien conclure de l'environnement dans lequel ils
tournent : selon qu'on a installé `asaph[dev]` ou `asaph[dev,separation]`, le
moteur est présent ou non, et les deux cas sont légitimes. La liste des modules
scrutés est donc systématiquement remplacée par une liste de contrôle.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from asaph.config import Settings
from asaph.core import capabilities

pytestmark = pytest.mark.unit

# Un nom qu'aucune distribution ne fournira jamais.
ABSENT = "module_absent_dbdb1e33"


@pytest.fixture
def sans_moteur_inprocess(monkeypatch: pytest.MonkeyPatch) -> None:
    """Simule un interpréteur dépourvu de la pile de séparation."""
    monkeypatch.setattr(capabilities, "SEPARATION_MODULES", (ABSENT,))


@pytest.fixture
def avec_moteur_inprocess(monkeypatch: pytest.MonkeyPatch) -> None:
    """Simule un interpréteur où tout est installé, sans rien exiger de réel."""
    monkeypatch.setattr(capabilities, "SEPARATION_MODULES", ("json", "pathlib"))


@pytest.fixture
def sans_moteur_crepe_bass(monkeypatch: pytest.MonkeyPatch) -> None:
    """Simule un interpréteur dépourvu de la pile crepe_notes/madmom."""
    monkeypatch.setattr(capabilities, "CREPE_BASS_MODULES", (ABSENT,))


@pytest.fixture
def avec_moteur_crepe_bass(monkeypatch: pytest.MonkeyPatch) -> None:
    """Simule un interpréteur où crepe_notes/madmom sont installés, sans rien
    exiger de réel."""
    monkeypatch.setattr(capabilities, "CREPE_BASS_MODULES", ("json", "pathlib"))


def _make_engine_venv(settings: Settings, *, pret: bool = True) -> Path:
    """Crée la coquille d'un environnement dédié : son interpréteur, et le
    marqueur d'installation réussie sauf si `pret` est faux — le cas d'une
    installation interrompue avant la fin du téléchargement des paquets."""
    root = capabilities.engine_dir(settings)
    binaire = (
        root / "Scripts" / "python.exe"
        if sys.platform == "win32"
        else root / "bin" / "python"
    )
    binaire.parent.mkdir(parents=True, exist_ok=True)
    binaire.touch()
    if pret:
        (root / capabilities.ENGINE_READY_MARKER).touch()
    return binaire


class TestImportable:
    def test_un_module_de_la_bibliotheque_standard_est_importable(self) -> None:
        assert capabilities._importable("json") is True

    def test_un_module_inexistant_ne_lest_pas(self) -> None:
        assert capabilities._importable(ABSENT) is False

    def test_un_sous_module_dont_le_parent_manque_ne_leve_pas(self) -> None:
        """`find_spec` lève dans ce cas ; la description des capacités, jamais."""
        assert capabilities._importable(f"{ABSENT}.sous_module") is False


class TestMoteurInprocess:
    def test_liste_les_modules_manquants(self, sans_moteur_inprocess: None) -> None:
        assert capabilities.missing_separation_modules() == [ABSENT]
        assert capabilities.has_inprocess_engine() is False

    def test_rien_ne_manque_quand_tout_est_la(
        self, avec_moteur_inprocess: None
    ) -> None:
        assert capabilities.missing_separation_modules() == []
        assert capabilities.has_inprocess_engine() is True


class TestMoteurCrepeBass:
    def test_liste_les_modules_manquants(self, sans_moteur_crepe_bass: None) -> None:
        assert capabilities.missing_crepe_bass_modules() == [ABSENT]
        assert capabilities.has_crepe_bass_engine() is False

    def test_rien_ne_manque_quand_tout_est_la(
        self, avec_moteur_crepe_bass: None
    ) -> None:
        assert capabilities.missing_crepe_bass_modules() == []
        assert capabilities.has_crepe_bass_engine() is True


class TestMoteurDedie:
    def test_absent_tant_que_lenvironnement_nexiste_pas(
        self, settings_override: Settings
    ) -> None:
        assert capabilities.engine_python(settings_override) is None

    def test_detecte_linterpreteur_de_lenvironnement_dedie(
        self, settings_override: Settings
    ) -> None:
        attendu = _make_engine_venv(settings_override)

        assert capabilities.engine_python(settings_override) == attendu

    def test_un_repertoire_sans_interpreteur_ne_compte_pas(
        self, settings_override: Settings
    ) -> None:
        """Une installation interrompue tôt laisse le dossier mais pas le binaire."""
        capabilities.engine_dir(settings_override).mkdir(parents=True)

        assert capabilities.engine_python(settings_override) is None

    def test_un_interpreteur_sans_marqueur_ne_compte_pas(
        self, settings_override: Settings
    ) -> None:
        """Le binaire existe dès la création du venv, avant le `pip install` des
        paquets : une installation interrompue en cours de téléchargement ne
        doit pas être prise pour un moteur utilisable."""
        _make_engine_venv(settings_override, pret=False)

        assert capabilities.engine_python(settings_override) is None


class TestHasSeparationEngine:
    def test_faux_sans_moteur_nulle_part(
        self, sans_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        assert capabilities.has_separation_engine(settings_override) is False

    def test_vrai_grace_a_lenvironnement_dedie(
        self, sans_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        """Le cas du binaire : rien d'importable ici, tout installé à côté."""
        _make_engine_venv(settings_override)

        assert capabilities.has_separation_engine(settings_override) is True

    def test_vrai_grace_a_linterpreteur_courant(
        self, avec_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        assert capabilities.has_separation_engine(settings_override) is True


class TestDescribe:
    def test_signale_labsence_et_ce_qui_manque(
        self, sans_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        etat = capabilities.describe(settings_override)

        assert etat["separation"] is False
        assert etat["separation_location"] is None
        assert etat["missing_modules"] == [ABSENT]
        assert etat["engine_dir"] == str(settings_override.data_dir / "engine")

    def test_signale_bass_crepe_separement(
        self, sans_moteur_crepe_bass: None, settings_override: Settings
    ) -> None:
        assert capabilities.describe(settings_override)["bass_crepe"] is False

    def test_prefere_linterpreteur_courant_a_lenvironnement_dedie(
        self, avec_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        """Séparer dans le processus évite un lancement de sous-processus."""
        _make_engine_venv(settings_override)

        assert capabilities.describe(settings_override)["separation_location"] == "inprocess"

    def test_signale_lenvironnement_dedie_a_defaut(
        self, sans_moteur_inprocess: None, settings_override: Settings
    ) -> None:
        _make_engine_venv(settings_override)

        etat = capabilities.describe(settings_override)

        assert etat["separation"] is True
        assert etat["separation_location"] == "venv"
