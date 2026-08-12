"""Tests du dépôt des transcriptions.

Trois questions, et rien d'autre : la donnée revient-elle telle qu'elle est
partie, une redétection remplace-t-elle proprement, et la suppression d'un chant
emporte-t-elle bien ses transcriptions. Cette dernière est la seule qui puisse
faire des dégâts silencieux — une transcription orpheline ressortirait sur un
chant réimporté sous le même identifiant, et l'on entendrait la batterie d'un
autre morceau.
"""

from __future__ import annotations

import aiosqlite
import pytest

from asaph.models import Song, Transcription, TranscriptionKind
from asaph.repositories.song_repo import SongRepository
from asaph.repositories.transcription_repo import TranscriptionRepository

pytestmark = pytest.mark.unit


@pytest.fixture
async def transcription_repo(
    db_connection: aiosqlite.Connection,
) -> TranscriptionRepository:
    return TranscriptionRepository(db_connection)


@pytest.fixture
async def chant(song_repo: SongRepository) -> Song:
    return await song_repo.create(Song(id="chant000001", title="Grand est l'Éternel"))


async def _natures(
    depot: TranscriptionRepository, song_id: str
) -> list[TranscriptionKind]:
    """Les natures seules, quand le test ne s'intéresse pas au reste du résumé."""
    return [resume.kind for resume in await depot.summaries_for(song_id)]


def _batterie(song_id: str, **extra) -> Transcription:
    return Transcription(
        song_id=song_id,
        kind=TranscriptionKind.drums,
        data={
            "pieces": ["kick", "snare", "hihat", "crash", "tom"],
            "hits": [[0.512, 0, 104], [0.981, 2, 61]],
        },
        **extra,
    )


class TestAllerRetour:
    async def test_ce_qui_est_ecrit_revient_identique(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        await transcription_repo.upsert(_batterie(chant.id, confidence=0.87))

        relue = await transcription_repo.get(chant.id, TranscriptionKind.drums)

        assert relue is not None
        assert relue.data["hits"] == [[0.512, 0, 104], [0.981, 2, 61]]
        assert relue.confidence == 0.87
        assert relue.source == "auto"

    async def test_une_transcription_absente_ne_leve_pas(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        """L'absence est le cas normal, pas une anomalie : elle se lit `None`."""
        assert await transcription_repo.get(chant.id, TranscriptionKind.bass) is None

    async def test_une_redetection_remplace_sans_dupliquer(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        await transcription_repo.upsert(_batterie(chant.id, confidence=0.4))
        await transcription_repo.upsert(_batterie(chant.id, confidence=0.9))

        relue = await transcription_repo.get(chant.id, TranscriptionKind.drums)

        assert relue is not None
        assert relue.confidence == 0.9
        assert await _natures(transcription_repo, chant.id) == [TranscriptionKind.drums]

    async def test_les_natures_se_listent_sans_charger_les_donnees(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        await transcription_repo.upsert(_batterie(chant.id))
        await transcription_repo.upsert(
            Transcription(
                song_id=chant.id, kind=TranscriptionKind.bass, data={"notes": []}
            )
        )

        natures = await _natures(transcription_repo, chant.id)

        assert set(natures) == {TranscriptionKind.drums, TranscriptionKind.bass}

    async def test_le_resume_porte_la_confiance(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        """L'info-bulle du mixeur la lit là, sans charger les frappes."""
        await transcription_repo.upsert(_batterie(chant.id, confidence=0.62))

        (resume,) = await transcription_repo.summaries_for(chant.id)

        assert resume.confidence == 0.62
        assert resume.source == "auto"

    async def test_une_nature_inconnue_est_ignoree_sans_casser_la_liste(
        self,
        transcription_repo: TranscriptionRepository,
        db_connection: aiosqlite.Connection,
        chant: Song,
    ) -> None:
        """Une base écrite par une version plus récente reste lisible."""
        await transcription_repo.upsert(_batterie(chant.id))
        await db_connection.execute(
            """INSERT INTO transcriptions
                   (song_id, kind, data, source, created_at)
               VALUES (?, 'trombone', '{}', 'auto', '2026-01-01T00:00:00')""",
            (chant.id,),
        )

        assert await _natures(transcription_repo, chant.id) == [
            TranscriptionKind.drums
        ]

    async def test_des_donnees_illisibles_se_lisent_vides(
        self,
        transcription_repo: TranscriptionRepository,
        db_connection: aiosqlite.Connection,
        chant: Song,
    ) -> None:
        """Une ligne corrompue ne doit pas rendre le chant injouable."""
        await db_connection.execute(
            """INSERT INTO transcriptions
                   (song_id, kind, data, source, created_at)
               VALUES (?, 'drums', 'ceci n''est pas du JSON', 'auto',
                       '2026-01-01T00:00:00')""",
            (chant.id,),
        )

        relue = await transcription_repo.get(chant.id, TranscriptionKind.drums)

        assert relue is not None
        assert relue.data == {}


class TestSuppression:
    async def test_supprimer_une_nature_laisse_les_autres(
        self, transcription_repo: TranscriptionRepository, chant: Song
    ) -> None:
        await transcription_repo.upsert(_batterie(chant.id))
        await transcription_repo.upsert(
            Transcription(
                song_id=chant.id, kind=TranscriptionKind.bass, data={"notes": []}
            )
        )

        assert await transcription_repo.delete(chant.id, TranscriptionKind.drums)

        assert await _natures(transcription_repo, chant.id) == [TranscriptionKind.bass]

    async def test_supprimer_le_chant_emporte_ses_transcriptions(
        self,
        transcription_repo: TranscriptionRepository,
        song_repo: SongRepository,
        chant: Song,
    ) -> None:
        """Sans quoi un chant réimporté hériterait de la batterie d'un autre."""
        await transcription_repo.upsert(_batterie(chant.id))

        await song_repo.delete(chant.id)

        assert await _natures(transcription_repo, chant.id) == []
