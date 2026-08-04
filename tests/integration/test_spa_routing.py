"""Tests du service du front compilé.

Le comportement testé ici est celui qui décide si un lien partagé, un
rechargement de page ou une faute de frappe dans l'URL donnent l'application,
une erreur claire, ou un message incompréhensible.

`SPAStaticFiles` est monté sur une application jetable plutôt que sur celle
d'Asaph : le montage réel dépend de la présence d'un build, qui n'est pas
garanti au moment des tests, et on veut éprouver la règle, pas l'état du
répertoire `dist`.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from asaph.core.spa import SPAStaticFiles, is_client_route

pytestmark = pytest.mark.integration

INDEX_HTML = "<!doctype html><title>Asaph</title><div id=root></div>"


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    """Un faux build : un index, un asset, et une API qui répond déjà."""
    (tmp_path / "index.html").write_text(INDEX_HTML)
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "index-a1b2c3.js").write_text("console.log(1)")

    app = FastAPI()

    @app.get("/api/songs")
    async def songs() -> list[dict]:
        return []

    app.mount("/", SPAStaticFiles(directory=str(tmp_path), html=True), name="web")
    return TestClient(app)


class TestIsClientRoute:
    @pytest.mark.parametrize("path", ["", "bibliotheque", "chant/abc", "reglages/audio"])
    def test_les_routes_sans_extension_sont_clientes(self, path: str) -> None:
        assert is_client_route(path) is True

    @pytest.mark.parametrize("path", ["api", "api/songs", "api/songs/abc/stems"])
    def test_lapi_nest_jamais_une_route_cliente(self, path: str) -> None:
        assert is_client_route(path) is False

    @pytest.mark.parametrize(
        "path", ["favicon.ico", "assets/index-a1b2c3.js", "logo.svg", "a/b/c.css"]
    )
    def test_les_fichiers_ne_sont_pas_des_routes_clientes(self, path: str) -> None:
        assert is_client_route(path) is False


class TestServiceDuFront:
    def test_la_racine_sert_lindex(self, client: TestClient) -> None:
        reponse = client.get("/")

        assert reponse.status_code == 200
        assert "text/html" in reponse.headers["content-type"]

    def test_une_route_cliente_profonde_sert_lindex(self, client: TestClient) -> None:
        """Recharger la page sur /chant/abc doit rouvrir l'application.

        Sans cette règle, tout lien partagé vers un chant est mort.
        """
        reponse = client.get("/chant/abc")

        assert reponse.status_code == 200
        assert reponse.text == INDEX_HTML

    def test_un_asset_existant_est_servi_tel_quel(self, client: TestClient) -> None:
        reponse = client.get("/assets/index-a1b2c3.js")

        assert reponse.status_code == 200
        assert reponse.text == "console.log(1)"

    def test_un_asset_manquant_reste_un_404(self, client: TestClient) -> None:
        """Renvoyer l'index ici donnerait du HTML avec un type MIME de script.

        Le navigateur refuserait de l'exécuter en évoquant le type MIME, et
        personne ne comprendrait qu'il s'agit d'un fichier de build absent.
        """
        reponse = client.get("/assets/index-perdu.js")

        assert reponse.status_code == 404

    def test_une_route_dapi_inconnue_reste_un_404(self, client: TestClient) -> None:
        """Sinon le client recevrait une page HTML là où il attend du JSON."""
        reponse = client.get("/api/inexistant")

        assert reponse.status_code == 404
        assert "<!doctype html>" not in reponse.text.lower()

    def test_lapi_reelle_nest_pas_masquee_par_le_montage(
        self, client: TestClient
    ) -> None:
        reponse = client.get("/api/songs")

        assert reponse.status_code == 200
        assert reponse.json() == []
