"""Tests d'intégration des routes du moteur optionnel.

L'enjeu de ce lot tient dans une phrase : sur un poste sans moteur de
séparation, tout ce qui ne demande pas de séparer doit continuer à fonctionner,
et ce qui en demande doit le dire d'une façon qui permette d'agir.
"""

from __future__ import annotations

import io
from collections.abc import AsyncIterator, Iterator

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.core import capabilities
from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongStatus
from asaph.repositories.song_repo import SongRepository
from asaph.server import app

pytestmark = pytest.mark.integration

ABSENT = "module_absent_dbdb1e33"


@pytest.fixture
async def db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys=ON")
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def client(db: aiosqlite.Connection) -> Iterator[TestClient]:
    """Sans context manager : le lifespan toucherait la bibliothèque réelle."""

    async def _override() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    app.dependency_overrides[db_dependency] = _override
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def sans_moteur(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    """Poste fraîchement installé : le lecteur seul, sans rien de lourd."""
    monkeypatch.setattr(capabilities, "SEPARATION_MODULES", (ABSENT,))
    monkeypatch.setattr(capabilities, "engine_python", lambda settings=None: None)


@pytest.fixture
async def chant(db: aiosqlite.Connection) -> Song:
    song = Song(
        id="abc123456789",
        title="Que ta grâce",
        artist="",
        status=SongStatus.ready,
        stems=["vocals", "drums"],
    )
    await SongRepository(db).create(song)
    return song


def _fichier() -> dict:
    return {"file": ("chant.mp3", io.BytesIO(b"ID3" + b"\x00" * 2048), "audio/mpeg")}


class TestStatutDuMoteur:
    def test_annonce_labsence_de_moteur(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        etat = client.get("/api/engine").json()

        assert etat["separation"] is False
        assert etat["separation_location"] is None
        assert ABSENT in etat["missing_modules"]
        assert "engine_dir" in etat, "l'interface doit pouvoir dire où ça s'installera"

    def test_indique_si_linstallation_est_possible(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        """Sans Python hôte, le bouton « Installer » ne mènerait nulle part."""
        etat = client.get("/api/engine").json()

        assert isinstance(etat["can_install"], bool)
        assert etat["installing"] is False


class TestImportSansMoteur:
    def test_limport_est_refuse_avec_un_message_actionnable(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        reponse = client.post("/api/songs/import", files=_fichier())

        assert reponse.status_code == 503, "503 : composant absent, pas erreur interne"
        detail = reponse.json()["detail"]
        assert "moteur de séparation" in detail
        assert "lecture des chants existants" in detail, (
            "le message doit rassurer sur ce qui continue de marcher"
        )

    def test_aucun_chant_fantome_nest_cree(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        """Refuser tôt évite une ligne « erreur » que l'utilisateur devra effacer."""
        client.post("/api/songs/import", files=_fichier())

        assert client.get("/api/songs").json() == []

    def test_la_preecoute_est_refusee_de_meme(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        reponse = client.post("/api/previews/", files=_fichier())

        assert reponse.status_code == 503

    def test_la_redetection_de_sections_est_refusee(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        reponse = client.post(f"/api/songs/{chant.id}/sections/redetect")

        assert reponse.status_code == 503


class TestLectureSansMoteur:
    """Le cœur du lot : sans moteur, la bibliothèque reste pleinement utilisable."""

    def test_la_bibliotheque_se_liste(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        chants = client.get("/api/songs").json()

        assert [c["title"] for c in chants] == ["Que ta grâce"]

    def test_le_detail_dun_chant_est_accessible(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        detail = client.get(f"/api/songs/{chant.id}").json()

        assert detail["stems"] == ["vocals", "drums"]

    def test_le_renommage_fonctionne(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{chant.id}", json={"title": "Tu es fidèle"}
        )

        assert reponse.status_code == 200
        assert reponse.json()["title"] == "Tu es fidèle"

    def test_letat_du_mixeur_se_sauvegarde(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{chant.id}/mixer", json={"vocals": {"volume": 0.8}}
        )

        assert reponse.status_code == 200

    def test_la_suppression_fonctionne(
        self, client: TestClient, sans_moteur: None, chant: Song
    ) -> None:
        assert client.delete(f"/api/songs/{chant.id}").status_code == 200
        assert client.get("/api/songs").json() == []

    def test_le_serveur_reste_en_bonne_sante(
        self, client: TestClient, sans_moteur: None
    ) -> None:
        sante = client.get("/api/health").json()

        assert sante["app"] == "asaph"
