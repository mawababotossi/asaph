"""Export et import de bibliothèque — l'aller-retour, pas seulement l'aller.

C'est le seul moyen qu'a une église de déménager sa bibliothèque d'un poste à
l'autre, ou de la retrouver après une panne de disque. Ce qui compte n'est donc
pas qu'un ZIP se produise, mais que ce qui en ressort soit ce qui y est entré :
titre, tonalité, sections, et les stems eux-mêmes octet pour octet. D'où le test
central de ce fichier, qui exporte puis réimporte dans la même base et compare.

Les stems sont écrits directement en `.ogg` : `export_song_zip` appelle
`ensure_ogg`, qui ne transcode que s'il manque, et l'on n'a pas besoin de ffmpeg
pour vérifier une tuyauterie de fichiers.
"""

from __future__ import annotations

import io
import json
import zipfile
from collections.abc import AsyncIterator, Iterator

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.config import Settings
from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongSection, SongStatus
from asaph.repositories.song_repo import SongRepository
from asaph.server import app
from asaph.services import export_service

pytestmark = pytest.mark.integration

STEMS = ["vocals", "drums"]


@pytest.fixture
async def db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys=ON")
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def bibliotheque(settings_override: Settings, monkeypatch) -> Settings:
    """Isole `stems_dir` : sans cela, l'export lirait la vraie bibliothèque."""
    monkeypatch.setattr(export_service, "get_settings", lambda: settings_override)
    return settings_override


@pytest.fixture
def client(
    db: aiosqlite.Connection, bibliotheque: Settings
) -> Iterator[TestClient]:
    async def _override() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    app.dependency_overrides[db_dependency] = _override
    yield TestClient(app)
    app.dependency_overrides.clear()


async def _poser_chant(
    db: aiosqlite.Connection,
    reglages: Settings,
    *,
    song_id: str = "chant-1",
    titre: str = "Grand Dieu",
    statut: SongStatus = SongStatus.ready,
) -> Song:
    """Un chant en base, avec ses stems réellement sur le disque."""
    dossier = reglages.stems_dir / song_id
    dossier.mkdir(parents=True, exist_ok=True)
    for stem in STEMS:
        (dossier / f"{stem}.ogg").write_bytes(f"OggS-{stem}".encode())

    chant = Song(
        id=song_id,
        title=titre,
        artist="ICC",
        bpm=72.5,
        key="C#m",
        duration=344.9,
        stems=list(STEMS),
        sections=[SongSection(id="s1", label="Couplet 1", start=0.0, end=30.0)],
        fade_in=1.5,
        fade_out=2.0,
        status=statut,
    )
    await SongRepository(db).create(chant)
    return chant


class TestExportDUnChant:
    async def test_le_zip_porte_les_metadonnees_et_les_stems(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings
    ) -> None:
        chant = await _poser_chant(db, bibliotheque)

        reponse = client.get(f"/api/songs/{chant.id}/export")

        assert reponse.status_code == 200
        assert "Grand Dieu - ICC.asaph.zip" in reponse.headers["content-disposition"]

        with zipfile.ZipFile(io.BytesIO(reponse.content)) as zf:
            meta = json.loads(zf.read("metadata.json"))
            assert meta["title"] == "Grand Dieu"
            assert meta["key"] == "C#m"
            assert [s["label"] for s in meta["sections"]] == ["Couplet 1"]
            assert zf.read("stems/vocals.ogg") == b"OggS-vocals"

    async def test_refuse_un_chant_qui_n_est_pas_pret(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings
    ) -> None:
        """Exporter un chant en cours de séparation produirait une archive à trous."""
        chant = await _poser_chant(db, bibliotheque, statut=SongStatus.separating)

        assert client.get(f"/api/songs/{chant.id}/export").status_code == 400

    def test_chant_inconnu(self, client: TestClient) -> None:
        assert client.get("/api/songs/néant/export").status_code == 404


class TestExportDeLaBibliotheque:
    async def test_indexe_tous_les_chants_prets(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings
    ) -> None:
        await _poser_chant(db, bibliotheque, song_id="chant-1", titre="Grand Dieu")
        await _poser_chant(db, bibliotheque, song_id="chant-2", titre="Tu es bon")
        await _poser_chant(
            db, bibliotheque, song_id="chant-3", statut=SongStatus.separating
        )

        reponse = client.get("/api/library/export")

        assert reponse.status_code == 200
        with zipfile.ZipFile(io.BytesIO(reponse.content)) as zf:
            index = json.loads(zf.read("index.json"))
            assert {e["id"] for e in index} == {"chant-1", "chant-2"}
            assert zf.read("chant-2/stems/drums.ogg") == b"OggS-drums"

    def test_une_bibliotheque_vide_n_est_pas_exportable(self, client: TestClient) -> None:
        assert client.get("/api/library/export").status_code == 404


class TestImport:
    async def test_l_aller_retour_conserve_le_chant(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings
    ) -> None:
        """Le test qui compte : ce qui ressort est ce qui est entré."""
        chant = await _poser_chant(db, bibliotheque)
        archive = client.get(f"/api/songs/{chant.id}/export").content

        reponse = client.post(
            "/api/library/import",
            files={"file": ("sauvegarde.asaph.zip", archive, "application/zip")},
        )

        assert reponse.status_code == 200
        assert reponse.json()["imported"] == 1
        nouvel_id = reponse.json()["songs"][0]["id"]
        assert nouvel_id != chant.id  # une copie, pas un écrasement

        copie = await SongRepository(db).get_by_id(nouvel_id)
        assert copie.title == "Grand Dieu"
        assert copie.key == "C#m"
        assert copie.fade_in == 1.5
        assert sorted(copie.stems) == sorted(STEMS)
        assert [s.label for s in copie.sections] == ["Couplet 1"]
        depose = bibliotheque.stems_dir / nouvel_id / "vocals.ogg"
        assert depose.read_bytes() == b"OggS-vocals"

    async def test_importe_une_bibliotheque_entiere(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings
    ) -> None:
        await _poser_chant(db, bibliotheque, song_id="chant-1", titre="Grand Dieu")
        await _poser_chant(db, bibliotheque, song_id="chant-2", titre="Tu es bon")
        archive = client.get("/api/library/export").content

        reponse = client.post(
            "/api/library/import",
            files={"file": ("bibliotheque.asaph.zip", archive, "application/zip")},
        )

        assert reponse.status_code == 200
        assert reponse.json()["imported"] == 2
        assert {c["title"] for c in reponse.json()["songs"]} == {
            "Grand Dieu",
            "Tu es bon",
        }

    def test_refuse_une_archive_illisible(self, client: TestClient) -> None:
        reponse = client.post(
            "/api/library/import",
            files={"file": ("faux.zip", b"ceci n'est pas un zip", "application/zip")},
        )

        assert reponse.status_code == 400

    def test_refuse_un_zip_sans_metadonnees(self, client: TestClient) -> None:
        tampon = io.BytesIO()
        with zipfile.ZipFile(tampon, "w") as zf:
            zf.writestr("autre chose.txt", "bonjour")

        reponse = client.post(
            "/api/library/import",
            files={"file": ("vide.asaph.zip", tampon.getvalue(), "application/zip")},
        )

        assert reponse.status_code == 400
        assert "metadata.json" in reponse.json()["detail"]

    def test_refuse_un_fichier_qui_n_est_pas_une_archive(self, client: TestClient) -> None:
        reponse = client.post(
            "/api/library/import",
            files={"file": ("chant.mp3", b"\xff\xfb", "audio/mpeg")},
        )

        assert reponse.status_code == 400


class TestOrphelins:
    async def test_signale_un_dossier_de_stems_sans_entree_en_base(
        self, client: TestClient, db: aiosqlite.Connection, bibliotheque: Settings, monkeypatch
    ) -> None:
        """Le symptôme d'une base restaurée plus ancienne que le disque."""
        from asaph.core import reconcile

        monkeypatch.setattr(reconcile, "get_settings", lambda: bibliotheque)
        await _poser_chant(db, bibliotheque, song_id="chant-1")
        (bibliotheque.stems_dir / "chant-oublié").mkdir(parents=True)
        (bibliotheque.stems_dir / "chant-oublié" / "vocals.ogg").write_bytes(b"OggS")

        reponse = client.get("/api/library/orphans")

        assert reponse.status_code == 200
        assert reponse.json() == {"count": 1, "orphans": ["chant-oublié"]}
