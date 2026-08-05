"""Le flux d'évènements de la file d'import.

Le générateur est testé directement, sans client HTTP : un flux SSE est infini
par nature, et le consommer avec un client synchrone revient à écrire une
boucle qui ne se termine que par un `timeout` — un test qui n'échoue jamais
franchement, et qui immobilise la suite pendant qu'il n'échoue pas.

Ce qui est vérifié est donc le contrat : la forme des trames, ce qu'elles
portent, le fait qu'un premier état parte sans attendre, et le silence entre
deux changements. Le comportement du client — reconnexion, repli — est couvert
côté front, sur un flux de laboratoire.
"""

from __future__ import annotations

import json

import aiosqlite
import pytest

from asaph.models import SeparationJob, Song, SongStatus
from asaph.repositories.job_repo import JobRepository
from asaph.repositories.song_repo import SongRepository
from asaph.routes import events

pytestmark = pytest.mark.integration


class RequeteFactice:
    """Le strict minimum de `Request` qu'utilise le flux."""

    def __init__(self, deconnecte_apres: int = 99) -> None:
        self._appels = 0
        self._limite = deconnecte_apres

    async def is_disconnected(self) -> bool:
        self._appels += 1
        return self._appels > self._limite


async def _lire(requete, combien: int, monkeypatch) -> list[str]:
    """Consomme `combien` trames du flux, sans attendre l'horloge réelle."""
    async def _sans_attente(_secondes: float) -> None:
        return None

    monkeypatch.setattr(events.asyncio, "sleep", _sans_attente)

    trames: list[str] = []
    flux = events._flux(requete)
    try:
        async for trame in flux:
            trames.append(trame)
            if len(trames) >= combien:
                break
    finally:
        await flux.aclose()
    return trames


def _charge(trame: str) -> list[dict]:
    ligne = next(l for l in trame.splitlines() if l.startswith("data:"))
    return json.loads(ligne.split(":", 1)[1])


async def _empiler(db: aiosqlite.Connection, *titres: str) -> list[str]:
    songs = SongRepository(db)
    jobs = JobRepository(db)
    ids = []
    for titre in titres:
        song = Song(title=titre, status=SongStatus.importing)
        await songs.create(song)
        ids.append((await jobs.create(SeparationJob(song_id=song.id))).id)
    return ids


@pytest.fixture(autouse=True)
def base_partagee(db_connection: aiosqlite.Connection, monkeypatch):
    """Branche le flux sur la base du test plutôt que sur celle de l'utilisateur."""
    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def _get_db():
        yield db_connection

    monkeypatch.setattr(events, "get_db", _get_db)


class TestFluxDesJobs:
    async def test_suggere_un_delai_de_reconnexion(self, monkeypatch) -> None:
        """Sans `retry`, le navigateur reconnecte selon son humeur."""
        trames = await _lire(RequeteFactice(), 1, monkeypatch)

        assert trames[0].startswith("retry:")
        assert int(trames[0].split(":", 1)[1].strip()) > 0

    async def test_annonce_une_file_vide_sans_attendre(self, monkeypatch) -> None:
        """Le silence n'est pas une réponse : le client doit savoir tout de suite."""
        trames = await _lire(RequeteFactice(), 2, monkeypatch)

        assert trames[1].startswith("event: jobs")
        assert _charge(trames[1]) == []

    async def test_porte_la_file_entiere_dans_l_ordre_de_service(
        self, db_connection: aiosqlite.Connection, monkeypatch
    ) -> None:
        attendus = await _empiler(db_connection, "Premier", "Second")

        trames = await _lire(RequeteFactice(), 2, monkeypatch)
        charge = _charge(trames[1])

        assert [j["id"] for j in charge] == attendus
        assert all(j["status"] == "queued" for j in charge)
        # Les champs dont l'interface a besoin pour afficher une file crédible.
        assert {"progress", "attempts", "created_at", "song_id"} <= set(charge[0])

    async def test_se_tait_tant_que_rien_ne_bouge(
        self, db_connection: aiosqlite.Connection, monkeypatch
    ) -> None:
        """Un flux bavard coûterait ce que coûtait le polling qu'il remplace."""
        await _empiler(db_connection, "Premier")

        trames = await _lire(RequeteFactice(), 3, monkeypatch)

        # `retry`, l'état initial, puis un maintien de connexion — pas un
        # troisième état identique au second.
        assert trames[2].startswith(":")

    async def test_emet_de_nouveau_quand_la_file_change(
        self, db_connection: aiosqlite.Connection, monkeypatch
    ) -> None:
        await _empiler(db_connection, "Premier")
        job_repo = JobRepository(db_connection)

        async def _sans_attente(_secondes: float) -> None:
            # Le second tour trouve un job de plus : c'est le changement qu'on
            # attend de voir remonter.
            if not getattr(_sans_attente, "fait", False):
                _sans_attente.fait = True
                await _empiler(db_connection, "Second")

        monkeypatch.setattr(events.asyncio, "sleep", _sans_attente)

        trames: list[str] = []
        flux = events._flux(RequeteFactice())
        try:
            async for trame in flux:
                trames.append(trame)
                if len(trames) >= 3:
                    break
        finally:
            await flux.aclose()

        assert len(_charge(trames[1])) == 1
        assert len(_charge(trames[2])) == 2
        assert await job_repo.list_active() != []

    async def test_s_arrete_quand_le_client_raccroche(self, monkeypatch) -> None:
        """Un onglet fermé ne doit pas laisser une boucle tourner sur le serveur."""
        trames = await _lire(RequeteFactice(deconnecte_apres=2), 99, monkeypatch)

        assert len(trames) < 99
