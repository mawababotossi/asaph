"""Tests du lanceur.

Ce qui est éprouvé ici est ce que vit quelqu'un qui double-clique : un port
déjà pris, une instance déjà ouverte, un verrou laissé par un plantage. Aucun
de ces cas ne doit demander de terminal pour s'en sortir.
"""

from __future__ import annotations

import json
import os
import signal
import socket
from contextlib import closing

import pytest

from asaph.config import Settings
from asaph.core import launcher

pytestmark = pytest.mark.unit

HOST = "127.0.0.1"


@pytest.fixture
def port_occupe():
    """Occupe réellement un port et le rend, pour la durée du test."""
    with closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sock:
        sock.bind((HOST, 0))
        sock.listen(1)
        yield sock.getsockname()[1]


class TestFindFreePort:
    def test_prefere_le_port_demande_quand_il_est_libre(self) -> None:
        with closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sonde:
            sonde.bind((HOST, 0))
            libre = sonde.getsockname()[1]

        assert launcher.find_free_port(HOST, libre) == libre

    def test_glisse_au_port_suivant_si_le_prefere_est_pris(self, port_occupe: int) -> None:
        """Le cas de tous les jours : un autre serveur de développement sur 8000."""
        choisi = launcher.find_free_port(HOST, port_occupe)

        assert choisi != port_occupe
        assert port_occupe < choisi < port_occupe + launcher.PORT_ATTEMPTS

    def test_se_rabat_sur_un_port_ephemere_si_toute_la_plage_est_prise(
        self, monkeypatch: pytest.MonkeyPatch, port_occupe: int
    ) -> None:
        """Plutôt qu'échouer sur « aucun port disponible », qui n'aide personne."""
        monkeypatch.setattr(launcher, "_is_bindable", lambda host, port: False)

        choisi = launcher.find_free_port(HOST, port_occupe, attempts=3)

        assert choisi > 0
        assert not (port_occupe <= choisi < port_occupe + 3)


class TestVerrou:
    def test_le_verrou_est_pose_puis_retire(self, settings_override: Settings) -> None:
        chemin = launcher.lock_path(settings_override)

        with launcher.instance_lock(settings_override, 8123):
            assert json.loads(chemin.read_text()) == {"pid": os.getpid(), "port": 8123}

        assert not chemin.exists()

    def test_le_verrou_est_retire_meme_apres_une_exception(
        self, settings_override: Settings
    ) -> None:
        """Un Ctrl-C ne doit pas condamner les démarrages suivants."""
        chemin = launcher.lock_path(settings_override)

        with pytest.raises(KeyboardInterrupt):
            with launcher.instance_lock(settings_override, 8123):
                raise KeyboardInterrupt

        assert not chemin.exists()

    def test_sigterm_laisse_le_nettoyage_se_faire(
        self, settings_override: Settings
    ) -> None:
        """Sans cela, le verrou survit à son serveur.

        uvicorn se renvoie le signal qu'il a intercepté après avoir restauré
        les gestionnaires d'origine ; avec celui par défaut, le processus meurt
        avant tout `finally`. C'est exactement ce qui se produisait, et que le
        binaire a révélé.
        """
        chemin = launcher.lock_path(settings_override)

        with pytest.raises(SystemExit):
            with launcher.graceful_termination():
                with launcher.instance_lock(settings_override, 8123):
                    signal.raise_signal(signal.SIGTERM)

        assert not chemin.exists()

    def test_le_gestionnaire_precedent_est_restaure(self) -> None:
        """Poser un gestionnaire ne doit pas être un effet de bord permanent."""
        avant = signal.getsignal(signal.SIGTERM)

        with launcher.graceful_termination():
            assert signal.getsignal(signal.SIGTERM) is not avant

        assert signal.getsignal(signal.SIGTERM) is avant


class TestExistingInstance:
    def test_aucune_instance_sans_verrou(self, settings_override: Settings) -> None:
        assert launcher.existing_instance(settings_override) is None

    def test_un_verrou_illisible_est_supprime(self, settings_override: Settings) -> None:
        chemin = launcher.lock_path(settings_override)
        chemin.write_text("ceci n'est pas du JSON")

        assert launcher.existing_instance(settings_override) is None
        assert not chemin.exists()

    def test_un_verrou_dont_le_serveur_est_mort_est_supprime(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Après une coupure de courant, le fichier reste mais plus rien n'écoute.

        L'utilisateur ne doit pas avoir à le supprimer à la main.
        """
        monkeypatch.setattr(launcher, "probe_health", lambda port, timeout=1.0: None)
        chemin = launcher.lock_path(settings_override)
        chemin.write_text(json.dumps({"pid": 999999, "port": 8123}))

        assert launcher.existing_instance(settings_override) is None
        assert not chemin.exists()

    def test_un_verrou_valide_designe_linstance(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            launcher, "probe_health", lambda port, timeout=1.0: {"app": "asaph"}
        )
        launcher.lock_path(settings_override).write_text(
            json.dumps({"pid": 4242, "port": 8123})
        )

        instance = launcher.existing_instance(settings_override)

        assert instance == launcher.Instance(pid=4242, port=8123)
        assert instance.url == "http://127.0.0.1:8123"


class TestProbeHealth:
    def test_un_port_ferme_ne_repond_pas(self, port_occupe: int) -> None:
        """Le port est occupé mais rien ne parle HTTP : ce n'est pas Asaph."""
        assert launcher.probe_health(port_occupe, timeout=0.2) is None

    def test_une_reponse_sans_la_signature_est_rejetee(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Un autre serveur exposant /api/health ne doit pas être pris pour Asaph."""
        import io

        class _FausseReponse(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

        monkeypatch.setattr(
            launcher.urllib.request,
            "urlopen",
            lambda url, timeout=None: _FausseReponse(b'{"app": "autre-chose"}'),
        )

        assert launcher.probe_health(8123) is None
