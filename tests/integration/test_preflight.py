"""Le pré-vol côté serveur : ce que le disque dit, et pas ce que la base croit.

Le scénario qui a motivé cette route tient en une phrase : un chant marqué
`ready` en base dont un fichier a disparu du disque. La base est intacte, la
bibliothèque l'affiche normalement, et il ne se passe rien d'anormal jusqu'au
moment où quelqu'un le lance — dimanche, devant l'assemblée. Le test central de
ce fichier est donc celui qui supprime un `.opus` à la main.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.config import Settings
from asaph.db.connection import db_dependency
from asaph.db.migrator import run_migrations
from asaph.models import Song, SongStatus
from asaph.repositories.song_repo import SongRepository
from asaph.routes import health
from asaph.server import app

pytestmark = pytest.mark.integration

STEMS = ["vocals", "drums", "bass"]


@pytest.fixture
async def db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys=ON")
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def reglages(temp_dir, monkeypatch) -> Settings:
    """Une bibliothèque de test, isolée de la vraie.

    `get_settings` est mémoïsée : sans cette substitution, la route lirait le
    répertoire de données réel de l'utilisateur — et le test dépendrait de ce
    qui s'y trouve.
    """
    reglages = Settings(base_dir=temp_dir, data_dir=temp_dir / "data")
    reglages.ensure_dirs()
    monkeypatch.setattr(health, "get_settings", lambda: reglages)
    return reglages


@pytest.fixture
def client(db: aiosqlite.Connection, reglages: Settings) -> Iterator[TestClient]:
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
    statut: SongStatus = SongStatus.ready,
    stems: list[str] | None = None,
    sur_disque: list[str] | None = None,
) -> Song:
    """Crée un chant en base et pose ses fichiers, éventuellement incomplets."""
    stems = STEMS if stems is None else stems
    sur_disque = stems if sur_disque is None else sur_disque

    dossier = reglages.stems_dir / song_id
    dossier.mkdir(parents=True, exist_ok=True)
    for nom in sur_disque:
        (dossier / f"{nom}.opus").write_bytes(b"OggS")

    chant = Song(id=song_id, title="10 000 Reasons", stems=stems, status=statut)
    await SongRepository(db).create(chant)
    return chant


# ---------------------------------------------------------------------------
# Santé — inchangée par l'ajout du pré-vol
# ---------------------------------------------------------------------------

class TestSante:
    def test_la_route_de_sante_reste_servie(self, client: TestClient) -> None:
        corps = client.get("/api/health").json()

        assert corps["app"]
        assert corps["pid"] > 0


# ---------------------------------------------------------------------------
# Intégrité des chants
# ---------------------------------------------------------------------------

class TestChants:
    async def test_un_chant_complet_ne_manque_de_rien(self, client, db, reglages) -> None:
        await _poser_chant(db, reglages)

        chants = client.get("/api/preflight").json()["chants"]

        assert len(chants) == 1
        assert chants[0]["id"] == "chant-1"
        assert chants[0]["titre"] == "10 000 Reasons"
        assert chants[0]["statut"] == "ready"
        assert chants[0]["manquants"] == []

    async def test_un_stem_supprime_a_la_main_est_detecte(
        self, client, db, reglages
    ) -> None:
        # Le critère d'acceptation du Lot 8, tel qu'il est écrit dans le plan.
        chant = await _poser_chant(db, reglages)
        (reglages.stems_dir / chant.id / "bass.opus").unlink()

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["manquants"] == ["bass"]

    async def test_un_stem_en_wav_seul_compte_comme_present(
        self, client, db, reglages
    ) -> None:
        # Le transcodage à la volée sait fabriquer l'Opus à partir du WAV :
        # signaler un manque ici enverrait chercher un problème qui n'existe pas.
        await _poser_chant(db, reglages, sur_disque=["vocals", "drums"])
        (reglages.stems_dir / "chant-1" / "bass.wav").write_bytes(b"RIFF")

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["manquants"] == []

    async def test_un_stem_en_vorbis_compte_comme_present(
        self, client, db, reglages
    ) -> None:
        await _poser_chant(db, reglages, sur_disque=["vocals", "drums"])
        (reglages.stems_dir / "chant-1" / "bass.ogg").write_bytes(b"OggS")

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["manquants"] == []

    async def test_un_dossier_entierement_absent_manque_de_tout(
        self, client, db, reglages
    ) -> None:
        await _poser_chant(db, reglages, sur_disque=[])

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["manquants"] == STEMS

    async def test_un_import_en_cours_nannonce_aucun_stem(
        self, client, db, reglages
    ) -> None:
        # Un chant en cours de séparation n'a rien sur disque et c'est normal :
        # son statut le dit déjà, il ne doit pas s'afficher en plus comme cassé.
        await _poser_chant(
            db, reglages, statut=SongStatus.separating, stems=[], sur_disque=[]
        )

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["statut"] == "separating"
        assert chants[0]["manquants"] == []

    async def test_un_fichier_vide_compte_comme_present(
        self, client, db, reglages
    ) -> None:
        # Le pré-vol regarde l'existence, pas le contenu : lire trois cents
        # fichiers pour vérifier leur en-tête coûterait des secondes, et un
        # stem tronqué est un problème que le cache OPFS attrape déjà.
        await _poser_chant(db, reglages, sur_disque=["vocals", "drums"])
        (reglages.stems_dir / "chant-1" / "bass.opus").write_bytes(b"")

        chants = client.get("/api/preflight").json()["chants"]

        assert chants[0]["manquants"] == []

    async def test_plusieurs_chants_sont_rendus_ensemble(
        self, client, db, reglages
    ) -> None:
        await _poser_chant(db, reglages, song_id="a")
        await _poser_chant(db, reglages, song_id="b", sur_disque=["vocals"])

        chants = {c["id"]: c for c in client.get("/api/preflight").json()["chants"]}

        assert chants["a"]["manquants"] == []
        assert chants["b"]["manquants"] == ["drums", "bass"]

    def test_une_bibliotheque_vide_repond_quand_meme(self, client: TestClient) -> None:
        corps = client.get("/api/preflight").json()

        assert corps["chants"] == []
        assert corps["version"]


# ---------------------------------------------------------------------------
# Disque
# ---------------------------------------------------------------------------

class TestDisque:
    def test_la_place_restante_est_annoncee(self, client: TestClient) -> None:
        disque = client.get("/api/preflight").json()["disque"]

        assert disque["libre"] > 0
        assert disque["total"] >= disque["libre"]

    def test_le_chemin_annonce_est_celui_des_donnees(self, client, reglages) -> None:
        disque = client.get("/api/preflight").json()["disque"]

        assert disque["chemin"] == str(reglages.data_dir)

    def test_un_repertoire_absent_interroge_son_parent(self, temp_dir) -> None:
        # Première exécution : `data_dir` n'existe pas encore, et le pré-vol
        # doit tout de même savoir dire s'il y a la place de l'y créer.
        absent = temp_dir / "pas" / "encore" / "la"

        disque = health._disque(absent)

        assert disque["libre"] > 0
        assert disque["chemin"] == str(absent)

    def test_un_volume_illisible_repond_inconnu_et_non_zero(
        self, temp_dir, monkeypatch
    ) -> None:
        def refuser(_: object) -> None:
            raise OSError("volume déconnecté")

        monkeypatch.setattr(health.shutil, "disk_usage", refuser)

        disque = health._disque(temp_dir)

        assert disque["libre"] is None
        assert disque["total"] is None
