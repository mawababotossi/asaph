"""Les routes de réglages et de pads — la moitié de PRÉPARER qui n'était pas testée.

Ces routes existaient depuis le début sans un seul test : le pad qui tourne
entre deux chants, ses packs, et la table de réglages où vivent les fondus par
défaut et le mode de saut. Rien de spectaculaire, mais un `PATCH` qui écrase la
mauvaise colonne ou un pack qui ne libère pas ses fichiers se paie un dimanche
matin, sur l'unique poste de l'église.

Elles ouvrent leur connexion elles-mêmes (`get_db()`) au lieu de la recevoir par
injection : c'est pourquoi la base de test est substituée par `monkeypatch` sur
le module, et non par `app.dependency_overrides`.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from asaph.config import Settings
from asaph.db.migrator import run_migrations
from asaph.routes import settings as settings_routes
from asaph.server import app

pytestmark = pytest.mark.integration

# Un OGG minuscule mais réel : l'octet de tête compte, les routes le recopient
# tel quel et le renvoient ensuite en téléchargement.
PAD_OGG = b"OggS\x00\x02" + b"\x00" * 58


@pytest.fixture
async def db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys=ON")
    await run_migrations(conn)
    yield conn
    await conn.close()


@pytest.fixture
def client(
    db: aiosqlite.Connection, settings_override: Settings, monkeypatch
) -> Iterator[TestClient]:
    """Client HTTP dont les routes de réglages écrivent dans la base de test.

    `get_db` est un context manager qui referme sa connexion en sortant ; celui
    substitué ici ne la referme pas, sinon la première route servie détruirait
    la base que la suivante doit lire.
    """

    @asynccontextmanager
    async def _base_de_test() -> AsyncIterator[aiosqlite.Connection]:
        yield db

    monkeypatch.setattr(settings_routes, "get_db", _base_de_test)
    monkeypatch.setattr(settings_routes, "get_settings", lambda: settings_override)

    yield TestClient(app)


def _deposer_pad(client: TestClient, nom: str = "pad-do.ogg", **champs) -> dict:
    reponse = client.post(
        "/api/settings/pad-files",
        files={"file": (nom, PAD_OGG, "audio/ogg")},
        data=champs,
    )
    assert reponse.status_code == 200, reponse.text
    return reponse.json()


class TestReglages:
    def test_la_table_part_vide(self, client: TestClient) -> None:
        assert client.get("/api/settings").json() == {}

    def test_ecrit_puis_relit_plusieurs_cles(self, client: TestClient) -> None:
        reponse = client.put(
            "/api/settings",
            json={"settings": {"fade_in": "1.5", "section_nav_mode": "finish_first"}},
        )

        assert reponse.status_code == 200
        assert reponse.json() == {"fade_in": "1.5", "section_nav_mode": "finish_first"}
        assert client.get("/api/settings").json()["fade_in"] == "1.5"

    def test_une_seconde_ecriture_remplace_la_valeur(self, client: TestClient) -> None:
        client.put("/api/settings", json={"settings": {"pad_volume": "0.3"}})
        reponse = client.put("/api/settings", json={"settings": {"pad_volume": "0.8"}})

        assert reponse.json() == {"pad_volume": "0.8"}


class TestFichiersPad:
    def test_depose_le_fichier_sur_disque_et_en_base(
        self, client: TestClient, settings_override: Settings
    ) -> None:
        pad = _deposer_pad(client, note="C")

        assert pad["filename"] == "pad-do.ogg"
        assert pad["note"] == "C"
        depose = settings_override.pad_files_dir / f"{pad['id']}_pad-do.ogg"
        assert depose.read_bytes() == PAD_OGG

        listes = client.get("/api/settings/pad-files").json()
        assert [f["id"] for f in listes] == [pad["id"]]

    def test_refuse_une_extension_non_audio(self, client: TestClient) -> None:
        reponse = client.post(
            "/api/settings/pad-files",
            files={"file": ("pad.txt", b"pas du son", "text/plain")},
        )

        assert reponse.status_code == 400

    def test_sert_le_fichier_en_lecture(self, client: TestClient) -> None:
        pad = _deposer_pad(client)

        reponse = client.get(f"/api/settings/pad-files/{pad['id']}/audio")

        assert reponse.status_code == 200
        assert reponse.content == PAD_OGG

    def test_laisse_le_navigateur_garder_le_pad(self, client: TestClient) -> None:
        """Un identifiant de pad désigne toujours le même fichier.

        Un pad pèse une quinzaine de mégaoctets et doit sonner à l'instant où on
        le demande : revalider avant de le jouer, c'est un aller-retour réseau
        au moment précis où la nappe doit couvrir un changement de chant.
        """
        pad = _deposer_pad(client)

        reponse = client.get(f"/api/settings/pad-files/{pad['id']}/audio")

        assert "immutable" in reponse.headers["cache-control"]

    def test_signale_un_fichier_disparu_du_disque(
        self, client: TestClient, settings_override: Settings
    ) -> None:
        """Le cas de la sauvegarde restaurée à moitié : la base sait, le disque non."""
        pad = _deposer_pad(client)
        (settings_override.pad_files_dir / f"{pad['id']}_pad-do.ogg").unlink()

        reponse = client.get(f"/api/settings/pad-files/{pad['id']}/audio")

        assert reponse.status_code == 404
        assert "physique" in reponse.json()["detail"]

    def test_lecture_d_un_pad_inconnu(self, client: TestClient) -> None:
        assert client.get("/api/settings/pad-files/néant/audio").status_code == 404

    def test_modifie_la_note(self, client: TestClient) -> None:
        pad = _deposer_pad(client, note="C")

        reponse = client.patch(f"/api/settings/pad-files/{pad['id']}", json={"note": "F#"})

        assert reponse.status_code == 200
        assert reponse.json()["note"] == "F#"

    def test_refuse_une_modification_vide(self, client: TestClient) -> None:
        pad = _deposer_pad(client)

        reponse = client.patch(f"/api/settings/pad-files/{pad['id']}", json={})

        assert reponse.status_code == 400

    def test_modification_d_un_pad_inconnu(self, client: TestClient) -> None:
        reponse = client.patch("/api/settings/pad-files/néant", json={"note": "C"})

        assert reponse.status_code == 404

    def test_la_suppression_efface_aussi_le_fichier(
        self, client: TestClient, settings_override: Settings
    ) -> None:
        pad = _deposer_pad(client)
        depose = settings_override.pad_files_dir / f"{pad['id']}_pad-do.ogg"

        reponse = client.delete(f"/api/settings/pad-files/{pad['id']}")

        assert reponse.status_code == 200
        assert not depose.exists()
        assert client.get("/api/settings/pad-files").json() == []

    def test_suppression_d_un_pad_inconnu(self, client: TestClient) -> None:
        assert client.delete("/api/settings/pad-files/néant").status_code == 404


class TestPacksDePad:
    def test_cree_et_liste_un_pack(self, client: TestClient) -> None:
        cree = client.post("/api/settings/pad-packs", json={"name": "Nappes douces"})

        assert cree.status_code == 200
        assert cree.json()["name"] == "Nappes douces"
        assert [p["id"] for p in client.get("/api/settings/pad-packs").json()] == [
            cree.json()["id"]
        ]

    def test_liste_les_fichiers_d_un_pack(self, client: TestClient) -> None:
        pack = client.post("/api/settings/pad-packs", json={"name": "Do"}).json()
        dedans = _deposer_pad(client, "dans-le-pack.ogg", pack_id=pack["id"])
        _deposer_pad(client, "hors-du-pack.ogg")

        fichiers = client.get(f"/api/settings/pad-packs/{pack['id']}/files").json()

        assert [f["id"] for f in fichiers] == [dedans["id"]]

    def test_supprimer_le_pack_emporte_ses_fichiers(
        self, client: TestClient, settings_override: Settings
    ) -> None:
        """Sans quoi le disque garderait des pads que plus rien ne désigne."""
        pack = client.post("/api/settings/pad-packs", json={"name": "Do"}).json()
        pad = _deposer_pad(client, "dans-le-pack.ogg", pack_id=pack["id"])
        depose = settings_override.pad_files_dir / f"{pad['id']}_dans-le-pack.ogg"

        reponse = client.delete(f"/api/settings/pad-packs/{pack['id']}")

        assert reponse.status_code == 200
        assert not depose.exists()
        assert client.get("/api/settings/pad-files").json() == []
        assert client.get("/api/settings/pad-packs").json() == []

    def test_suppression_d_un_pack_inconnu(self, client: TestClient) -> None:
        assert client.delete("/api/settings/pad-packs/néant").status_code == 404
