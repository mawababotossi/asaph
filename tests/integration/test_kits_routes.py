"""Tests d'intégration des routes de kits installés localement.

Ce qui se joue ici n'est pas le chemin heureux mais la **tolérance au dossier
mal formé**. Ces kits ne passent par aucune interface : ils s'installent par un
script, se retouchent au JSON, et se copient d'une machine à l'autre à la main.
Un manifeste cassé est donc un cas normal, pas un incident — il doit priver
l'utilisateur du kit fautif et de rien d'autre.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from asaph.config import Settings
from asaph.routes import kits as routes_kits
from asaph.server import app

pytestmark = pytest.mark.integration


@pytest.fixture
def kits_dir(temp_dir: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Un répertoire de kits vide, substitué à celui de l'utilisateur.

    `get_settings` est mémoïsée : sans cette substitution, la route lirait la
    vraie bibliothèque et un test installerait des kits chez l'utilisateur.
    """
    reglages = Settings(base_dir=temp_dir, data_dir=temp_dir / "data")
    monkeypatch.setattr(routes_kits, "get_settings", lambda: reglages)
    reglages.kits_dir.mkdir(parents=True, exist_ok=True)
    return reglages.kits_dir


@pytest.fixture
def client() -> Iterator[TestClient]:
    yield TestClient(app)
    app.dependency_overrides.clear()


def installer(racine: Path, kit_id: str, **remplacements) -> Path:
    """Écrit un kit à deux couches, échantillons compris."""
    dossier = racine / kit_id
    dossier.mkdir(parents=True, exist_ok=True)
    manifeste = {
        "name": "Kit prélevé",
        "credit": "Prélevé localement — usage privé",
        "trim": {"kick": -2.0},
        "pieces": {
            "kick": [
                {"midi": 24, "from": 1, "file": "kick-0.opus"},
                {"midi": 36, "from": 64, "file": "kick-1.opus"},
            ]
        },
    }
    manifeste.update(remplacements)
    (dossier / "kit.json").write_text(json.dumps(manifeste), encoding="utf-8")
    for nom in ("kick-0.opus", "kick-1.opus"):
        (dossier / nom).write_bytes(b"OpusHead")
    return dossier


class TestInventaire:
    def test_sans_repertoire_de_kits(self, kits_dir: Path, client: TestClient):
        """Aucun kit installé n'est pas une erreur : c'est le cas le plus courant."""
        import shutil

        shutil.rmtree(kits_dir)
        reponse = client.get("/api/kits")
        assert reponse.status_code == 200
        assert reponse.json() == []

    def test_un_kit_installe(self, kits_dir: Path, client: TestClient):
        installer(kits_dir, "waymaker")
        [kit] = client.get("/api/kits").json()

        assert kit["id"] == "waymaker"
        assert kit["local"] is True
        assert kit["credit"] == "Prélevé localement — usage privé"
        assert kit["trim"] == {"kick": -2.0}
        # Le manifeste porte un nom de fichier, le client reçoit une URL : la
        # traduction est le travail de la route, et d'elle seule.
        assert kit["pieces"]["kick"][0] == {
            "midi": 24,
            "from": 1,
            "url": "/api/kits/waymaker/samples/kick-0.opus",
        }

    def test_identifiant_pris_au_repertoire(self, kits_dir: Path, client: TestClient):
        """Le manifeste ne choisit pas son identifiant.

        Sinon deux kits pourraient se réclamer du même, et l'URL d'un
        échantillon désignerait un répertoire imprévisible.
        """
        installer(kits_dir, "waymaker", id="autre")
        assert client.get("/api/kits").json()[0]["id"] == "waymaker"

    @pytest.mark.parametrize(
        "casse",
        [
            pytest.param({"credit": None}, id="crédit manquant"),
            pytest.param({"pieces": "kick"}, id="pièces qui ne sont pas un objet"),
            pytest.param({"name": None}, id="nom manquant"),
        ],
    )
    def test_manifeste_invalide_ecarte(
        self, kits_dir: Path, client: TestClient, casse: dict
    ):
        installer(kits_dir, "casse", **casse)
        assert client.get("/api/kits").json() == []

    @pytest.mark.parametrize(
        "contenu",
        ["{ pas du json", "[]", '"kit"'],
        ids=["json invalide", "tableau", "chaîne"],
    )
    def test_manifeste_illisible_ecarte(
        self, kits_dir: Path, client: TestClient, contenu: str
    ):
        dossier = kits_dir / "casse"
        dossier.mkdir()
        (dossier / "kit.json").write_text(contenu, encoding="utf-8")
        assert client.get("/api/kits").json() == []

    def test_echantillon_manquant_ecarte_le_kit(
        self, kits_dir: Path, client: TestClient
    ):
        """Un fichier absent rendrait la pièce muette sans le dire.

        Écarter le kit est visible, donc réparable ; une grosse caisse
        silencieuse un dimanche matin ne l'est pas.
        """
        dossier = installer(kits_dir, "incomplet")
        (dossier / "kick-1.opus").unlink()
        assert client.get("/api/kits").json() == []

    def test_un_kit_casse_n_emporte_pas_les_autres(
        self, kits_dir: Path, client: TestClient
    ):
        installer(kits_dir, "bon")
        installer(kits_dir, "casse", pieces="rien")
        assert [k["id"] for k in client.get("/api/kits").json()] == ["bon"]

    def test_repertoire_sans_manifeste_ignore(self, kits_dir: Path, client: TestClient):
        (kits_dir / "vestige").mkdir()
        assert client.get("/api/kits").json() == []


class TestEchantillons:
    def test_sert_un_echantillon_declare(self, kits_dir: Path, client: TestClient):
        installer(kits_dir, "waymaker")
        reponse = client.get("/api/kits/waymaker/samples/kick-0.opus")
        assert reponse.status_code == 200
        assert reponse.content == b"OpusHead"

    def test_kit_inconnu(self, kits_dir: Path, client: TestClient):
        assert client.get("/api/kits/fantome/samples/kick-0.opus").status_code == 404

    def test_fichier_non_declare_refuse(self, kits_dir: Path, client: TestClient):
        """Le manifeste est la liste blanche.

        Un fichier posé dans le répertoire du kit mais absent du manifeste ne
        se sert pas : ce qu'on accepte de rendre est ce que le kit déclare, ce
        qui règle la traversée de répertoire par construction.
        """
        dossier = installer(kits_dir, "waymaker")
        (dossier / "notes.txt").write_text("privé", encoding="utf-8")
        assert client.get("/api/kits/waymaker/samples/notes.txt").status_code == 404
        assert client.get("/api/kits/waymaker/samples/kit.json").status_code == 404

    @pytest.mark.parametrize(
        "chemin",
        [
            "/api/kits/waymaker/samples/..%2F..%2Fasaph.db",
            "/api/kits/..%2F..%2Fasaph.db/samples/kick-0.opus",
        ],
        ids=["fichier hors du kit", "kit hors du répertoire"],
    )
    def test_traversee_de_repertoire(
        self, kits_dir: Path, client: TestClient, chemin: str
    ):
        installer(kits_dir, "waymaker")
        (kits_dir.parent / "asaph.db").write_bytes(b"secret")
        reponse = client.get(chemin)
        assert reponse.status_code == 404
        assert b"secret" not in reponse.content
