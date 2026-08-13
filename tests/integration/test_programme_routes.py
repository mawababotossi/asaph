"""Les routes du programme de culte.

Ce que ces tests gardent tient en trois points : la suite d'étapes se réécrit en
entier et garde son ordre, un seul programme est actif à la fois, et une étape
qui désigne une section disparue survit — c'est elle qui permettra à la
préparation de signaler l'orpheline plutôt que de l'escamoter.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.db.migrator import run_migrations
from asaph.routes import programmes as programme_routes
from asaph.server import app

pytestmark = pytest.mark.integration


@pytest.fixture
async def db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def client(db: aiosqlite.Connection, monkeypatch) -> Iterator[TestClient]:
    """Client dont les routes de programme écrivent dans la base de test.

    Même montage que `test_settings_routes` : les routes ouvrent leur connexion
    elles-mêmes, et celle substituée ici ne se referme pas en sortant du bloc.
    """

    @asynccontextmanager
    async def _base_de_test() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    monkeypatch.setattr(programme_routes, "get_db", _base_de_test)
    yield TestClient(app)


def _etape(song_id: str, section_id: str, loop: bool = False) -> dict:
    return {"song_id": song_id, "section_id": section_id, "loop": loop}


def _creer(client: TestClient, **corps) -> dict:
    reponse = client.post("/api/programmes", json=corps)
    assert reponse.status_code == 200, reponse.text
    return reponse.json()


class TestCreation:
    def test_la_liste_part_vide(self, client: TestClient) -> None:
        assert client.get("/api/programmes").json() == []

    def test_cree_un_programme_avec_ses_etapes(self, client: TestClient) -> None:
        programme = _creer(
            client,
            name="Dimanche 17/08",
            steps=[_etape("c1", "refrain"), _etape("c1", "couplet1")],
        )

        assert programme["name"] == "Dimanche 17/08"
        assert [e["section_id"] for e in programme["steps"]] == ["refrain", "couplet1"]
        assert programme["is_active"] is False

    def test_chaque_etape_recoit_une_identite_propre(self, client: TestClient) -> None:
        # Deux étapes sur la même section — « refrain, couplet, refrain » — ne
        # doivent pas être confondues : c'est ce qui distingue la reprise.
        programme = _creer(
            client, steps=[_etape("c1", "refrain"), _etape("c1", "refrain")]
        )

        identifiants = [e["id"] for e in programme["steps"]]
        assert len(set(identifiants)) == 2

    def test_le_drapeau_de_boucle_est_conserve(self, client: TestClient) -> None:
        programme = _creer(client, steps=[_etape("c1", "pont", loop=True)])

        assert programme["steps"][0]["loop"] is True


class TestModification:
    def test_reecrit_la_suite_dans_le_nouvel_ordre(self, client: TestClient) -> None:
        programme = _creer(
            client, steps=[_etape("c1", "couplet1"), _etape("c1", "refrain")]
        )

        reponse = client.put(
            f"/api/programmes/{programme['id']}",
            json={"steps": [_etape("c1", "refrain"), _etape("c1", "couplet1")]},
        )

        assert [e["section_id"] for e in reponse.json()["steps"]] == [
            "refrain",
            "couplet1",
        ]

    def test_renommer_ne_touche_pas_aux_etapes(self, client: TestClient) -> None:
        programme = _creer(client, name="Brouillon", steps=[_etape("c1", "intro")])

        reponse = client.put(
            f"/api/programmes/{programme['id']}", json={"name": "Répétition"}
        )

        assert reponse.json()["name"] == "Répétition"
        assert len(reponse.json()["steps"]) == 1

    def test_une_etape_orpheline_survit(self, client: TestClient) -> None:
        # `sections/redetect` régénère tous les identifiants de sections. Le
        # programme garde la ligne : la préparation la signalera, la lecture la
        # sautera. L'effacer ferait disparaître du déroulé une ligne que
        # personne n'a retirée.
        programme = _creer(client, steps=[_etape("chant-efface", "section-envolee")])

        relu = client.get("/api/programmes").json()[0]

        assert relu["steps"][0]["section_id"] == "section-envolee"

    def test_modifier_un_programme_inconnu_rend_404(self, client: TestClient) -> None:
        reponse = client.put("/api/programmes/fantome", json={"name": "x"})

        assert reponse.status_code == 404


class TestActivation:
    def test_un_seul_programme_actif_a_la_fois(self, client: TestClient) -> None:
        premier = _creer(client, name="Un", is_active=True)
        second = _creer(client, name="Deux")

        client.put(f"/api/programmes/{second['id']}/active")

        actifs = [p["id"] for p in client.get("/api/programmes").json() if p["is_active"]]
        assert actifs == [second["id"]]
        assert premier["id"] not in actifs

    def test_creer_actif_desactive_le_precedent(self, client: TestClient) -> None:
        premier = _creer(client, name="Un", is_active=True)
        second = _creer(client, name="Deux", is_active=True)

        actifs = [p["id"] for p in client.get("/api/programmes").json() if p["is_active"]]
        assert actifs == [second["id"]]
        assert premier["id"] not in actifs

    def test_tout_desactiver_rend_la_bibliotheque_entiere(
        self, client: TestClient
    ) -> None:
        _creer(client, name="Un", is_active=True)

        assert client.delete("/api/programmes/active").status_code == 200
        assert not any(p["is_active"] for p in client.get("/api/programmes").json())

    def test_activer_un_programme_inconnu_rend_404(self, client: TestClient) -> None:
        assert client.put("/api/programmes/fantome/active").status_code == 404


class TestSuppression:
    def test_supprime_puis_disparait_de_la_liste(self, client: TestClient) -> None:
        programme = _creer(client, name="Un")

        assert client.delete(f"/api/programmes/{programme['id']}").status_code == 200
        assert client.get("/api/programmes").json() == []

    def test_supprimer_un_programme_inconnu_rend_404(self, client: TestClient) -> None:
        assert client.delete("/api/programmes/fantome").status_code == 404
