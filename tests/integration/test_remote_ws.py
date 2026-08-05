"""Le relais de télécommande vu de l'extérieur : appairage et poignée de main.

Une vraie application FastAPI, un vrai `TestClient` : ce qui est vérifié ici est
le contrat visible d'un téléphone qui se connecte — le code réclamé, le rôle
accepté, le message d'accueil, le refus qui dit pourquoi.

Le relais proprement dit — une commande qui traverse d'une socket à l'autre —
n'est pas testable ainsi : `TestClient` fait tourner chaque session WebSocket
dans sa propre boucle d'évènements, et transmettre de l'une à l'autre les
interbloque. Il vit dans `tests/unit/test_remote.py`, piloté par des doublures,
comme le flux d'évènements du Lot 6.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from asaph.routes import remote

pytestmark = pytest.mark.integration

CODE = "1234"


@pytest.fixture(autouse=True)
def salon_neuf(monkeypatch):
    """Un salon et un code vierges pour chaque test.

    Ce sont des singletons de module — il n'y a qu'un poste dans une salle —
    donc sans cette remise à zéro un test hériterait des sockets du précédent.
    """
    appairage = remote.Appairage()
    monkeypatch.setattr(appairage, "_code", CODE, raising=False)
    monkeypatch.setattr(remote, "_appairage", appairage)
    monkeypatch.setattr(remote, "_salon", remote.Salon())
    # Le délai anti-force-brute n'a rien à prouver ici, et coûterait une demi
    # seconde à chaque test de refus.
    monkeypatch.setattr(remote, "DELAI_ECHEC_SECONDES", 0)
    return appairage


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(remote.router)
    return TestClient(app)


def _ouvrir(client: TestClient, role: str, code: str = CODE):
    return client.websocket_connect(f"/api/remote/ws?role={role}&code={code}")


# ---------------------------------------------------------------------------
# Appairage
# ---------------------------------------------------------------------------

class TestAppairage:
    def test_le_code_et_le_qr_sont_servis_ensemble(self, client, monkeypatch) -> None:
        monkeypatch.setattr(remote, "adresse_lan", lambda: "192.168.1.42")
        monkeypatch.setattr(remote, "ecoute_le_reseau", lambda host: True)

        corps = client.get("/api/remote/pairing").json()

        assert corps["code"] == CODE
        assert corps["url"].startswith("http://192.168.1.42:")
        assert corps["url"].endswith(f"/remote?c={CODE}")
        assert corps["qr"].startswith("data:image/svg+xml")
        assert corps["obstacle"] is None

    def test_une_machine_hors_ligne_le_dit_au_lieu_dafficher_un_qr(
        self, client, monkeypatch
    ) -> None:
        monkeypatch.setattr(remote, "adresse_lan", lambda: None)

        corps = client.get("/api/remote/pairing").json()

        assert corps["url"] is None
        assert corps["qr"] is None
        assert "Wi-Fi" in corps["obstacle"]

    def test_un_serveur_ferme_au_reseau_est_signale(self, client, monkeypatch) -> None:
        # La panne la plus discrète : tout marche sur le poste, rien depuis le
        # téléphone, et aucune erreur nulle part.
        monkeypatch.setattr(remote, "adresse_lan", lambda: "192.168.1.42")
        monkeypatch.setattr(remote, "ecoute_le_reseau", lambda host: False)

        corps = client.get("/api/remote/pairing").json()

        assert "ASAPH_HOST=0.0.0.0" in corps["obstacle"]

    def test_renouveler_change_le_code(self, client) -> None:
        avant = client.get("/api/remote/pairing").json()["code"]
        apres = client.post("/api/remote/pairing/rotate").json()["code"]

        assert apres != avant
        assert len(apres) == 4 and apres.isdigit()
        assert client.get("/api/remote/pairing").json()["code"] == apres

    def test_lappairage_compte_ce_qui_est_connecte(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            corps = client.get("/api/remote/pairing").json()

        assert corps["telecommandes"] == 1
        assert corps["poste_connecte"] is False


# ---------------------------------------------------------------------------
# Contrôle d'accès
# ---------------------------------------------------------------------------

class TestAcces:
    def test_un_mauvais_code_est_refuse_avec_sa_raison(self, client) -> None:
        with (
            pytest.raises(WebSocketDisconnect) as refus,
            _ouvrir(client, remote.ROLE_TELECOMMANDE, code="0000") as ws,
        ):
            ws.receive_text()

        assert refus.value.code == remote.CODE_APPAIRAGE_REFUSE

    def test_un_role_inconnu_est_refuse(self, client) -> None:
        with (
            pytest.raises(WebSocketDisconnect) as refus,
            _ouvrir(client, "espion") as ws,
        ):
            ws.receive_text()

        assert refus.value.code == remote.CODE_ROLE_INCONNU

    def test_les_echecs_sont_comptes(self, client, salon_neuf) -> None:
        for _ in range(3):
            with (
                pytest.raises(WebSocketDisconnect),
                _ouvrir(client, remote.ROLE_TELECOMMANDE, code="9999") as ws,
            ):
                ws.receive_text()

        assert salon_neuf.echecs == 3

    def test_le_bon_code_ouvre_le_fil(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as ws:
            accueil = ws.receive_json()

        assert accueil["type"] == "bienvenue"
        assert accueil["v"] == remote.PROTOCOLE
        assert accueil["role"] == remote.ROLE_TELECOMMANDE


# ---------------------------------------------------------------------------
# Ce qui n'a besoin que d'une socket
# ---------------------------------------------------------------------------

class TestFilUnique:
    def test_le_ping_repond_sans_deranger_le_poste(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            tel.send_json({"type": "ping", "id": "p1"})

            pong = tel.receive_json()

        assert pong["type"] == "pong"
        assert pong["id"] == "p1"

    def test_sans_poste_la_commande_est_refusee_et_non_perdue(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            tel.send_json({"type": "commande", "id": "c1", "action": "boucle"})

            refus = tel.receive_json()

        assert refus["type"] == "refus"
        assert refus["id"] == "c1"
        assert "absent" in refus["raison"]

    def test_un_message_illisible_ne_ferme_pas_le_fil(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            tel.send_text("{ceci n'est pas du json")
            tel.send_text("[1, 2, 3]")
            tel.send_json({"type": "ping", "id": "toujours-la"})

            assert tel.receive_json()["id"] == "toujours-la"

    def test_un_message_geant_est_ignore(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            tel.send_text("x" * (remote.TAILLE_MAX + 1))
            tel.send_json({"type": "ping", "id": "apres"})

            assert tel.receive_json()["id"] == "apres"

    def test_le_depart_dune_telecommande_la_retire_du_salon(self, client) -> None:
        with _ouvrir(client, remote.ROLE_TELECOMMANDE) as tel:
            tel.receive_json()
            assert len(remote.salon().telecommandes) == 1

        assert remote.salon().telecommandes == set()
