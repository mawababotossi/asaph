"""Dépôt des transcriptions — une ligne par `(chant, nature)`.

Petit dépôt, et volontairement. La table est indépendante de `songs` parce
qu'une batterie transcrite pèse deux à trois mille frappes : la ranger sur la
ligne du chant ferait payer ce poids à chaque listage de la bibliothèque.
Elle se lit donc explicitement, et seulement quand on joue.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

import aiosqlite

from ..models import Transcription, TranscriptionKind, TranscriptionSummary

log = logging.getLogger(__name__)


class TranscriptionRepository:
    """Accès aux transcriptions dans SQLite."""

    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    async def get(
        self, song_id: str, kind: TranscriptionKind
    ) -> Transcription | None:
        """La transcription demandée, ou `None` si elle n'existe pas.

        L'absence est un cas normal — chant importé avant la transcription,
        analyse en échec, stem manquant — et ne justifie donc pas une exception.
        C'est à la route de décider qu'elle vaut un 404.
        """
        cursor = await self._db.execute(
            "SELECT * FROM transcriptions WHERE song_id = ? AND kind = ?",
            (song_id, kind.value),
        )
        row = await cursor.fetchone()
        return self._row_to_transcription(row) if row else None

    async def summaries_for(self, song_id: str) -> list[TranscriptionSummary]:
        """Natures disponibles pour ce chant, sans en charger les données.

        C'est ce que l'interface consulte pour savoir s'il faut proposer la
        bascule sur une tranche de mixage, et avec quelle confiance annoncée.
        Charger les frappes pour répondre à cette question-là serait précisément
        ce que la table à part évite : `data` est la seule colonne qu'on ne lit
        pas ici, et c'est celle qui pèse.
        """
        cursor = await self._db.execute(
            "SELECT kind, confidence, source FROM transcriptions "
            "WHERE song_id = ? ORDER BY kind",
            (song_id,),
        )
        resumes: list[TranscriptionSummary] = []
        for row in await cursor.fetchall():
            try:
                nature = TranscriptionKind(row["kind"])
            except ValueError:
                # Une nature écrite par une version plus récente : on l'ignore
                # au lieu de faire échouer la lecture de tout le chant.
                log.warning("Nature de transcription inconnue : %s", row["kind"])
                continue
            resumes.append(
                TranscriptionSummary(
                    kind=nature,
                    confidence=row["confidence"],
                    source=row["source"],
                )
            )
        return resumes

    async def upsert(self, transcription: Transcription) -> Transcription:
        """Écrit la transcription, en écrasant celle qui portait la même clé."""
        await self._db.execute(
            """INSERT INTO transcriptions
                   (song_id, kind, data, confidence, source, created_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (song_id, kind) DO UPDATE SET
                   data = excluded.data,
                   confidence = excluded.confidence,
                   source = excluded.source,
                   created_at = excluded.created_at""",
            (
                transcription.song_id,
                transcription.kind.value,
                json.dumps(transcription.data, separators=(",", ":")),
                transcription.confidence,
                transcription.source,
                transcription.created_at.isoformat(),
            ),
        )
        await self._db.commit()
        return transcription

    async def delete(self, song_id: str, kind: TranscriptionKind) -> bool:
        cursor = await self._db.execute(
            "DELETE FROM transcriptions WHERE song_id = ? AND kind = ?",
            (song_id, kind.value),
        )
        await self._db.commit()
        return cursor.rowcount > 0

    async def delete_for_song(self, song_id: str) -> int:
        """Efface toutes les transcriptions d'un chant. Rend le nombre effacé."""
        cursor = await self._db.execute(
            "DELETE FROM transcriptions WHERE song_id = ?", (song_id,)
        )
        await self._db.commit()
        return cursor.rowcount

    # --- Helpers --------------------------------------------------------------

    @staticmethod
    def _row_to_transcription(row: aiosqlite.Row) -> Transcription:
        try:
            data = json.loads(row["data"])
        except (TypeError, ValueError):
            # Une ligne illisible ne doit pas empêcher de jouer le chant : elle
            # se comporte comme une transcription vide, et une redétection la
            # remplacera.
            log.warning(
                "Données de transcription illisibles (%s / %s)",
                row["song_id"], row["kind"],
            )
            data = {}
        return Transcription(
            song_id=row["song_id"],
            kind=TranscriptionKind(row["kind"]),
            data=data,
            confidence=row["confidence"],
            source=row["source"],
            created_at=_parse(row["created_at"]),
        )


def _parse(brut: str | None) -> datetime:
    if brut:
        try:
            return datetime.fromisoformat(brut)
        except ValueError:
            pass
    return datetime.now(timezone.utc)
