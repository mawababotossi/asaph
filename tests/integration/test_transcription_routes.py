"""Tests d'intégration des routes de transcription.

Le point qui compte ici est le contrat d'absence. Un chant sans transcription
est le cas de très loin le plus courant — toute la bibliothèque importée avant
ce lot est dans ce cas — et le client doit pouvoir le distinguer d'une panne
sans effort : 404 sur la transcription, liste vide sur l'inventaire, et le stem
audio joue comme avant.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, Transcription, TranscriptionKind
from asaph.repositories.song_repo import SongRepository
from asaph.repositories.transcription_repo import TranscriptionRepository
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
    return await SongRepository(db).create(
        Song(id="chant000002", title="Que ma bouche chante")
    )


@pytest.fixture
async def batterie(db: aiosqlite.Connection, song: Song) -> Transcription:
    transcription = Transcription(
        song_id=song.id,
        kind=TranscriptionKind.drums,
        data={
            "pieces": ["kick", "snare", "hihat", "crash", "tom"],
            "hits": [[0.512, 0, 104], [0.981, 2, 61]],
        },
        confidence=0.83,
    )
    return await TranscriptionRepository(db).upsert(transcription)


class TestLecture:
    def test_un_chant_sans_transcription_rend_une_liste_vide(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.get(f"/api/songs/{song.id}/transcriptions")

        assert reponse.status_code == 200
        assert reponse.json() == []

    def test_une_transcription_absente_rend_404(
        self, client: TestClient, song: Song
    ) -> None:
        """404 n'est pas une panne : c'est « joue le stem audio »."""
        reponse = client.get(f"/api/songs/{song.id}/transcriptions/drums")

        assert reponse.status_code == 404

    def test_une_transcription_presente_revient_entiere(
        self, client: TestClient, song: Song, batterie: Transcription
    ) -> None:
        reponse = client.get(f"/api/songs/{song.id}/transcriptions/drums")

        assert reponse.status_code == 200
        corps = reponse.json()
        assert corps["kind"] == "drums"
        assert corps["confidence"] == 0.83
        assert corps["data"]["hits"] == [[0.512, 0, 104], [0.981, 2, 61]]

    def test_la_transcription_n_est_pas_mise_en_cache(
        self, client: TestClient, song: Song, batterie: Transcription
    ) -> None:
        """Une correction doit se voir tout de suite, contrairement à un stem."""
        reponse = client.get(f"/api/songs/{song.id}/transcriptions/drums")

        assert reponse.headers["cache-control"] == "no-cache"

    def test_l_inventaire_annonce_ce_qui_existe(
        self, client: TestClient, song: Song, batterie: Transcription
    ) -> None:
        reponse = client.get(f"/api/songs/{song.id}/transcriptions")

        assert reponse.json() == [
            {"kind": "drums", "confidence": 0.83, "source": "auto"}
        ]

    def test_une_nature_inconnue_est_refusee(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.get(f"/api/songs/{song.id}/transcriptions/trombone")

        assert reponse.status_code == 422


class TestRedetection:
    def test_une_nature_pas_encore_implementee_le_dit(
        self, client: TestClient, song: Song
    ) -> None:
        """Mieux vaut un refus explicite qu'un 404 qu'on prendrait pour un bug.

        `chords` et `melody` sont déclarées par `TranscriptionKind` — le format
        est arrêté — mais rien ne les produit encore. La batterie et la basse,
        elles, sont passées de l'autre côté.
        """
        reponse = client.post(f"/api/songs/{song.id}/transcriptions/chords/redetect")

        assert reponse.status_code == 400
        assert "chords" in reponse.json()["detail"]

    def test_sans_moteur_la_redetection_propose_de_l_installer(
        self, client: TestClient, song: Song, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            "asaph.routes.songs.has_separation_engine", lambda: False
        )

        reponse = client.post(f"/api/songs/{song.id}/transcriptions/drums/redetect")

        assert reponse.status_code == 503

    # Ce qui se passe *après* ces deux gardes — chant introuvable, stems
    # absents, analyse infructueuse — ne se teste pas d'ici : `redetect_drums`
    # ouvre sa propre connexion et échappe donc à `db_dependency`. Voir
    # `tests/unit/services/test_transcription_service.py`, où elle est
    # détournée. C'est là aussi qu'est couvert le contrat « une redétection
    # explicite écrase une correction manuelle » — le pendant exact du `manual`
    # posé par `save_transcription` ci-dessous.


class TestEdition:
    def test_une_correction_manuelle_se_sauvegarde_et_se_relit(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/drums",
            json={
                "data": {"pieces": ["kick", "snare"], "hits": [[0.1, 0, 100]]},
                "confidence": 0.42,
            },
        )

        assert reponse.status_code == 200
        corps = reponse.json()
        assert corps["source"] == "manual"
        assert corps["data"]["hits"] == [[0.1, 0, 100]]

        relue = client.get(f"/api/songs/{song.id}/transcriptions/drums")
        assert relue.json()["source"] == "manual"
        assert relue.json()["data"]["hits"] == [[0.1, 0, 100]]

    def test_une_correction_remplace_celle_qui_existait(
        self, client: TestClient, song: Song, batterie: Transcription
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/drums",
            json={
                "data": {"pieces": ["kick"], "hits": [[0.2, 0, 90]]},
                "confidence": 0.83,
            },
        )

        assert reponse.status_code == 200
        relue = client.get(f"/api/songs/{song.id}/transcriptions/drums")
        assert relue.json()["data"]["hits"] == [[0.2, 0, 90]]
        assert relue.json()["source"] == "manual"

    def test_une_nature_non_editable_est_refusee(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/chords",
            json={"data": {}},
        )

        assert reponse.status_code == 400

    def test_des_pieces_vides_sont_refusees(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/drums",
            json={"data": {"pieces": [], "hits": []}},
        )

        assert reponse.status_code == 400

    def test_une_frappe_hors_de_la_liste_des_pieces_est_refusee(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/drums",
            json={"data": {"pieces": ["kick"], "hits": [[0.1, 5, 100]]}},
        )

        assert reponse.status_code == 400

    def test_une_note_de_basse_mal_formee_est_refusee(
        self, client: TestClient, song: Song
    ) -> None:
        reponse = client.put(
            f"/api/songs/{song.id}/transcriptions/bass",
            json={"data": {"notes": [[0.1, 0.5, "pas une note", 90]]}},
        )

        assert reponse.status_code == 400
