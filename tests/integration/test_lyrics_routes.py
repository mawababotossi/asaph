"""Tests d'intégration des routes de paroles.

Deux routes, deux contrats à tenir : le `PUT` remplace tout, et l'import
**n'écrit rien**. Le second point est le plus important à garder — c'est ce qui
empêche un analyseur qui se trompe d'effacer un texte saisi à la main.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongSection, SongStatus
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
    async def _override() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    app.dependency_overrides[db_dependency] = _override
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
async def song(db: aiosqlite.Connection) -> Song:
    created = Song(
        id="chant00000001",
        title="Tu es le Dieu qui relève",
        status=SongStatus.ready,
        sections=[
            SongSection(id="s1", label="Couplet 1", start=0.0, end=30.0),
            SongSection(id="s2", label="Refrain", start=30.0, end=60.0),
            SongSection(id="s3", label="Couplet 2", start=60.0, end=90.0),
            SongSection(id="s4", label="Refrain", start=90.0, end=120.0),
        ],
    )
    return await SongRepository(db).create(created)


BLOC = {
    "id": "bloc00000001",
    "label": "Refrain",
    "lines": [{"text": "Tu es le Dieu qui relève", "chords": None, "at": None}],
    "section_ids": ["s2", "s4"],
    "suppose": False,
}


# =============================================================================
# PUT /songs/{id}/lyrics
# =============================================================================

class TestMettreAJour:
    def test_enregistre_et_relit(self, client: TestClient, song: Song):
        reponse = client.put(f"/api/songs/{song.id}/lyrics", json=[BLOC])
        assert reponse.status_code == 200

        relu = client.get(f"/api/songs/{song.id}").json()
        assert len(relu["lyrics"]) == 1
        assert relu["lyrics"][0]["label"] == "Refrain"
        assert relu["lyrics"][0]["section_ids"] == ["s2", "s4"]

    def test_remplace_tout(self, client: TestClient, song: Song):
        client.put(f"/api/songs/{song.id}/lyrics", json=[BLOC, {**BLOC, "id": "autre"}])
        client.put(f"/api/songs/{song.id}/lyrics", json=[BLOC])
        assert len(client.get(f"/api/songs/{song.id}").json()["lyrics"]) == 1

    def test_une_liste_vide_efface(self, client: TestClient, song: Song):
        client.put(f"/api/songs/{song.id}/lyrics", json=[BLOC])
        client.put(f"/api/songs/{song.id}/lyrics", json=[])
        assert client.get(f"/api/songs/{song.id}").json()["lyrics"] == []

    def test_chant_inconnu(self, client: TestClient):
        assert client.put("/api/songs/inexistant/lyrics", json=[]).status_code == 404

    def test_un_chant_sans_paroles_rend_une_liste_vide(self, client: TestClient, song: Song):
        # Le champ doit exister dès la création, sinon le front doit le garder
        # optionnel partout.
        assert client.get(f"/api/songs/{song.id}").json()["lyrics"] == []


# =============================================================================
# POST /songs/{id}/lyrics/import
# =============================================================================

class TestImporter:
    def test_analyse_et_rattache(self, client: TestClient, song: Song):
        contenu = (
            "Couplet 1\nQuand je vois ta main\n\n"
            "Refrain\nTu es le Dieu qui relève\n\n"
            "Couplet 2\nJe n'ai plus peur\n"
        )
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("paroles.txt", contenu.encode(), "text/plain")},
        )
        assert reponse.status_code == 200

        blocs = reponse.json()
        assert [bloc["label"] for bloc in blocs] == ["Couplet 1", "Refrain", "Couplet 2"]
        assert blocs[0]["section_ids"] == ["s1"]
        # Le refrain sans numéro prend ses deux sections.
        assert blocs[1]["section_ids"] == ["s2", "s4"]
        assert blocs[2]["section_ids"] == ["s3"]

    def test_n_enregistre_rien(self, client: TestClient, song: Song):
        # Le contrat central de cette route. L'analyse est une proposition ;
        # l'écriture est un geste séparé de l'utilisateur.
        client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("paroles.txt", b"Refrain\nUne ligne\nUne autre", "text/plain")},
        )
        assert client.get(f"/api/songs/{song.id}").json()["lyrics"] == []

    def test_accepte_un_lrc(self, client: TestClient, song: Song):
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("chant.lrc", b"[00:01.00]Un\n[00:02.00]Deux", "text/plain")},
        )
        assert reponse.json()[0]["lines"][0]["at"] == 1.0

    def test_accepte_un_chordpro(self, client: TestClient, song: Song):
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("chant.cho", b"{soc}\n[C]Amazing [G]grace\n{eoc}", "text/plain")},
        )
        bloc = reponse.json()[0]
        assert bloc["label"] == "Refrain"
        assert bloc["lines"][0]["text"] == "Amazing grace"
        assert bloc["lines"][0]["chords"] is not None

    def test_refuse_une_extension_inconnue(self, client: TestClient, song: Song):
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("chant.mp3", b"\x00\x01\x02", "audio/mpeg")},
        )
        assert reponse.status_code == 400

    def test_refuse_un_fichier_trop_gros(self, client: TestClient, song: Song):
        from asaph.services.lyrics_import import MAX_TAILLE_OCTETS

        enorme = b"Une ligne de paroles\n" * (MAX_TAILLE_OCTETS // 10)
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("paroles.txt", enorme, "text/plain")},
        )
        assert reponse.status_code == 400

    def test_decode_un_fichier_windows(self, client: TestClient, song: Song):
        reponse = client.post(
            f"/api/songs/{song.id}/lyrics/import",
            files={"file": ("paroles.txt", "Élévation\nde l'âme".encode("cp1252"), "text/plain")},
        )
        assert reponse.json()[0]["lines"][0]["text"] == "Élévation"

    def test_chant_inconnu(self, client: TestClient):
        reponse = client.post(
            "/api/songs/inexistant/lyrics/import",
            files={"file": ("paroles.txt", b"Un\nDeux", "text/plain")},
        )
        assert reponse.status_code == 404
