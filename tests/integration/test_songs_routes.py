"""Tests d'intégration des routes de chants — renommage.

Monte l'application FastAPI réelle avec une base in-memory injectée à la place
de `db_dependency`. C'est le premier test de ce répertoire : il vérifie aussi,
au passage, que les exception handlers convertissent bien les erreurs métier
en codes HTTP.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from typing import ClassVar

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongStatus
from asaph.repositories.song_repo import SongRepository
from asaph.server import app

pytestmark = pytest.mark.integration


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
    """Client HTTP branché sur la base de test.

    `TestClient` est instancié sans context manager : sous `with`, Starlette
    exécute le lifespan, qui migrerait les données, ouvrirait la vraie base et
    y écrirait une sauvegarde. La base étant injectée ici, le lifespan n'a
    aucune utilité — et ses effets de bord toucheraient la bibliothèque réelle.
    """

    async def _override() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    app.dependency_overrides[db_dependency] = _override
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
async def song(db: aiosqlite.Connection) -> Song:
    """Un chant tel que produit par la récupération d'orphelin : titre générique."""
    created = Song(
        id="abc123456789",
        title="Chant récupéré abc123456789",
        artist="",
        bpm=117.5,
        key="C#m",
        duration=344.9,
        stems=["vocals", "drums"],
        status=SongStatus.ready,
    )
    await SongRepository(db).create(created)
    return created


class TestRenameSong:
    def test_renames_title_and_artist(self, client: TestClient, song: Song) -> None:
        response = client.put(
            f"/api/songs/{song.id}",
            json={"title": "Grand Dieu", "artist": "ICC"},
        )

        assert response.status_code == 200
        body = response.json()
        assert body["title"] == "Grand Dieu"
        assert body["artist"] == "ICC"
        assert body["id"] == song.id

    def test_returns_the_updated_song(self, client: TestClient, song: Song) -> None:
        """La réponse doit refléter l'état en base, métadonnées audio comprises."""
        response = client.put(f"/api/songs/{song.id}", json={"title": "Renommé"})

        body = response.json()
        assert body["bpm"] == 117.5
        assert body["key"] == "C#m"
        assert body["stems"] == ["vocals", "drums"]

    def test_partial_update_leaves_artist(self, client: TestClient, song: Song) -> None:
        client.put(f"/api/songs/{song.id}", json={"artist": "ICC"})
        response = client.put(f"/api/songs/{song.id}", json={"title": "Grand Dieu"})

        assert response.json()["artist"] == "ICC"

    def test_persists_across_requests(self, client: TestClient, song: Song) -> None:
        client.put(f"/api/songs/{song.id}", json={"title": "Grand Dieu"})

        detail = client.get(f"/api/songs/{song.id}")

        assert detail.json()["title"] == "Grand Dieu"

    def test_trims_whitespace(self, client: TestClient, song: Song) -> None:
        response = client.put(f"/api/songs/{song.id}", json={"title": "  Grand Dieu  "})

        assert response.json()["title"] == "Grand Dieu"

    def test_accepts_empty_artist(self, client: TestClient, song: Song) -> None:
        """Artiste vide = auteur inconnu, cas légitime."""
        response = client.put(f"/api/songs/{song.id}", json={"artist": ""})

        assert response.status_code == 200
        assert response.json()["artist"] == ""

    def test_rejects_empty_body(self, client: TestClient, song: Song) -> None:
        response = client.put(f"/api/songs/{song.id}", json={})

        assert response.status_code == 400
        assert "au moins un champ" in response.json()["detail"]

    def test_rejects_blank_title(self, client: TestClient, song: Song) -> None:
        response = client.put(f"/api/songs/{song.id}", json={"title": "   "})

        assert response.status_code == 400
        assert "vide" in response.json()["detail"]

    def test_rejects_overlong_title(self, client: TestClient, song: Song) -> None:
        response = client.put(f"/api/songs/{song.id}", json={"title": "x" * 201})

        assert response.status_code == 422

    def test_unknown_song_is_404(self, client: TestClient) -> None:
        response = client.put("/api/songs/inexistant", json={"title": "Grand Dieu"})

        assert response.status_code == 404

    def test_does_not_shadow_subroutes(self, client: TestClient, song: Song) -> None:
        """`PUT /songs/{id}` ne doit pas capturer `PUT /songs/{id}/fade`."""
        response = client.put(
            f"/api/songs/{song.id}/fade", json={"fade_in": 2.0, "fade_out": 3.0}
        )

        assert response.status_code == 200
        assert client.get(f"/api/songs/{song.id}").json()["fade_in"] == 2.0


class TestUpdateBeatgrid:
    """`PUT /songs/{id}/beatgrid` — la correction manuelle de la grille.

    C'est la parade au risque du Lot 5 : la détection se trompe sur du worship
    rubato, et il faut alors pouvoir poser la grille à la main sans qu'une
    redétection la reprenne.
    """

    GRILLE: ClassVar[dict] = {
        "bpm": 72.5,
        "time_signature": 3,
        "beats": [0.0, 0.827, 1.655, 2.482],
        "downbeats": [0.0, 2.482],
    }

    def test_stores_the_grid(self, client: TestClient, song: Song) -> None:
        response = client.put(f"/api/songs/{song.id}/beatgrid", json=self.GRILLE)

        assert response.status_code == 200
        body = response.json()
        assert body["bpm"] == 72.5
        assert body["time_signature"] == 3
        assert body["beats"] == self.GRILLE["beats"]

    def test_marks_the_grid_manual(self, client: TestClient, song: Song) -> None:
        """Une grille posée par cette route ne peut pas se déclarer automatique."""
        response = client.put(
            f"/api/songs/{song.id}/beatgrid", json={**self.GRILLE, "source": "auto"}
        )

        assert response.status_code == 422

    def test_persists_across_requests(self, client: TestClient, song: Song) -> None:
        client.put(f"/api/songs/{song.id}/beatgrid", json=self.GRILLE)

        detail = client.get(f"/api/songs/{song.id}").json()

        assert detail["beatgrid"]["bpm"] == 72.5
        assert detail["beatgrid"]["source"] == "manual"

    def test_song_without_grid_reports_none(self, client: TestClient, song: Song) -> None:
        assert client.get(f"/api/songs/{song.id}").json()["beatgrid"] is None

    def test_rejects_impossible_tempo(self, client: TestClient, song: Song) -> None:
        """0 BPM ne quantifie pas : il arme un saut qui n'arrive jamais."""
        response = client.put(f"/api/songs/{song.id}/beatgrid", json={**self.GRILLE, "bpm": 0})

        assert response.status_code == 422

    def test_unknown_song_is_404(self, client: TestClient) -> None:
        response = client.put("/api/songs/inexistant/beatgrid", json=self.GRILLE)

        assert response.status_code == 404
