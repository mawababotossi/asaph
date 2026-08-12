"""Repository pour les chants (Songs) — CRUD SQLite async typé."""

from __future__ import annotations

import json
import logging
import shutil

import aiosqlite

from ..config import get_settings
from ..core.errors import SongNotFoundError
from ..models import BandCue, BeatGrid, LyricBlock, Song, SongSection, SongStatus

log = logging.getLogger(__name__)


class SongRepository:
    """Accès aux données des chants dans SQLite.

    Reçoit la connexion en paramètre (injection de dépendance)
    plutôt que de la créer/fermer elle-même.
    """

    def __init__(self, db: aiosqlite.Connection) -> None:
        self._db = db

    # --- CREATE ---------------------------------------------------------------

    async def create(self, song: Song) -> Song:
        await self._db.execute(
            """INSERT INTO songs
               (id, title, artist, bpm, key_sig, duration, stems, sections,
                fade_in, fade_out, cues, lyrics, beatgrid, source_hash,
                mixer_state, status, created_at, error)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                song.id, song.title, song.artist, song.bpm, song.key,
                song.duration, json.dumps(song.stems),
                json.dumps([s.model_dump() for s in song.sections]),
                song.fade_in, song.fade_out,
                json.dumps([c.model_dump() for c in song.cues]),
                json.dumps([b.model_dump() for b in song.lyrics]),
                json.dumps(song.beatgrid.model_dump()) if song.beatgrid else None,
                song.source_hash,
                json.dumps(song.mixer_state) if song.mixer_state else None,
                song.status.value, song.created_at.isoformat(), song.error,
            ),
        )
        await self._db.commit()
        return song

    # --- READ -----------------------------------------------------------------

    async def get_by_id(self, song_id: str) -> Song:
        """Retourne un chant ou lève SongNotFoundError."""
        cursor = await self._db.execute(
            "SELECT * FROM songs WHERE id = ?", (song_id,)
        )
        row = await cursor.fetchone()
        if not row:
            raise SongNotFoundError(song_id)
        return self._row_to_song(row)

    async def get_by_id_or_none(self, song_id: str) -> Song | None:
        """Retourne un chant ou None."""
        cursor = await self._db.execute(
            "SELECT * FROM songs WHERE id = ?", (song_id,)
        )
        row = await cursor.fetchone()
        return self._row_to_song(row) if row else None

    async def list_all(self) -> list[Song]:
        cursor = await self._db.execute(
            "SELECT * FROM songs ORDER BY created_at DESC"
        )
        rows = await cursor.fetchall()
        return [self._row_to_song(row) for row in rows]

    # --- UPDATE (méthodes explicites, pas de **kwargs) -------------------------

    async def update_status(self, song_id: str, status: SongStatus, error: str | None = None) -> None:
        await self._db.execute(
            "UPDATE songs SET status = ?, error = ? WHERE id = ?",
            (status.value, error, song_id),
        )
        await self._db.commit()

    async def update_metadata(
        self,
        song_id: str,
        *,
        bpm: float | None = None,
        key: str | None = None,
        duration: float | None = None,
        stems: list[str] | None = None,
        sections: list[SongSection] | None = None,
    ) -> None:
        """Met à jour les métadonnées audio d'un chant."""
        sets: list[str] = []
        values: list[object] = []

        if bpm is not None:
            sets.append("bpm = ?")
            values.append(bpm)
        if key is not None:
            sets.append("key_sig = ?")
            values.append(key)
        if duration is not None:
            sets.append("duration = ?")
            values.append(duration)
        if stems is not None:
            sets.append("stems = ?")
            values.append(json.dumps(stems))
        if sections is not None:
            sets.append("sections = ?")
            values.append(json.dumps([s.model_dump() for s in sections]))

        if not sets:
            return

        values.append(song_id)
        await self._db.execute(
            f"UPDATE songs SET {', '.join(sets)} WHERE id = ?", values
        )
        await self._db.commit()

    async def update_details(
        self,
        song_id: str,
        *,
        title: str | None = None,
        artist: str | None = None,
    ) -> None:
        """Met à jour les champs éditables par l'utilisateur (titre, artiste).

        Seuls les champs non-None sont modifiés : passer uniquement `title`
        laisse `artist` intact.
        """
        sets: list[str] = []
        values: list[object] = []

        if title is not None:
            sets.append("title = ?")
            values.append(title)
        if artist is not None:
            sets.append("artist = ?")
            values.append(artist)

        if not sets:
            return

        values.append(song_id)
        await self._db.execute(
            f"UPDATE songs SET {', '.join(sets)} WHERE id = ?", values
        )
        await self._db.commit()

    async def update_mixer_state(self, song_id: str, mixer_state: dict | None) -> None:
        await self._db.execute(
            "UPDATE songs SET mixer_state = ? WHERE id = ?",
            (json.dumps(mixer_state) if mixer_state else None, song_id),
        )
        await self._db.commit()

    async def update_fade(self, song_id: str, fade_in: float, fade_out: float) -> None:
        await self._db.execute(
            "UPDATE songs SET fade_in = ?, fade_out = ? WHERE id = ?",
            (fade_in, fade_out, song_id),
        )
        await self._db.commit()

    async def update_cues(self, song_id: str, cues: list[BandCue]) -> None:
        await self._db.execute(
            "UPDATE songs SET cues = ? WHERE id = ?",
            (json.dumps([c.model_dump() for c in cues]), song_id),
        )
        await self._db.commit()

    async def update_lyrics(self, song_id: str, lyrics: list[LyricBlock]) -> None:
        await self._db.execute(
            "UPDATE songs SET lyrics = ? WHERE id = ?",
            (json.dumps([b.model_dump() for b in lyrics]), song_id),
        )
        await self._db.commit()

    async def find_by_source_hash(self, source_hash: str) -> Song | None:
        """Le chant issu du même fichier, s'il existe.

        Sert à ne pas relancer huit minutes de GPU sur un fichier déjà importé.
        Un chant en erreur ne compte pas : c'est justement celui qu'on veut
        pouvoir réessayer.
        """
        cursor = await self._db.execute(
            "SELECT * FROM songs WHERE source_hash = ? AND status != ? LIMIT 1",
            (source_hash, SongStatus.error.value),
        )
        row = await cursor.fetchone()
        return self._row_to_song(row) if row else None

    async def update_beatgrid(self, song_id: str, beatgrid: BeatGrid | None) -> None:
        await self._db.execute(
            "UPDATE songs SET beatgrid = ? WHERE id = ?",
            (json.dumps(beatgrid.model_dump()) if beatgrid else None, song_id),
        )
        await self._db.commit()

    async def update_sections(self, song_id: str, sections: list[SongSection]) -> None:
        await self._db.execute(
            "UPDATE songs SET sections = ? WHERE id = ?",
            (json.dumps([s.model_dump() for s in sections]), song_id),
        )
        await self._db.commit()

    # --- DELETE ---------------------------------------------------------------

    async def delete(self, song_id: str) -> bool:
        """Supprime un chant et ses fichiers stems. Retourne True si supprimé."""
        cursor = await self._db.execute(
            "DELETE FROM songs WHERE id = ?", (song_id,)
        )
        await self._db.execute(
            "DELETE FROM jobs WHERE song_id = ?", (song_id,)
        )
        # Les deux tables satellites portent bien une clé étrangère en cascade,
        # mais l'effacement explicite reste : `PRAGMA foreign_keys` se pose par
        # connexion, et une connexion ouverte sans lui laisserait des lignes
        # orphelines qu'un chant réimporté sous le même identifiant retrouverait.
        await self._db.execute(
            "DELETE FROM transcriptions WHERE song_id = ?", (song_id,)
        )
        await self._db.commit()
        deleted = cursor.rowcount > 0

        if deleted:
            settings = get_settings()
            stems_path = settings.stems_dir / song_id
            if stems_path.exists():
                shutil.rmtree(stems_path)
                log.info("Stems supprimés : %s", stems_path)

        return deleted

    # --- Helpers ---------------------------------------------------------------

    @staticmethod
    def _row_to_song(row: aiosqlite.Row) -> Song:
        sections_raw = json.loads(row["sections"]) if row["sections"] else []
        cues_raw = json.loads(row["cues"]) if row["cues"] else []
        # `.keys()` est nécessaire, malgré ce qu'en dit SIM118 : `in` sur une
        # `sqlite3.Row` parcourt les **valeurs**, pas les noms de colonnes — le
        # raccourci testerait donc tout autre chose. Et le test lui-même compte :
        # un chant lu depuis une base d'avant v008 ne doit pas devenir illisible
        # pour une colonne qui n'existait pas encore.
        lyrics_raw = (
            json.loads(row["lyrics"])
            if "lyrics" in row.keys() and row["lyrics"]  # noqa: SIM118
            else []
        )
        beatgrid_raw = json.loads(row["beatgrid"]) if row["beatgrid"] else None
        mixer_state_raw = json.loads(row["mixer_state"]) if row["mixer_state"] else None
        return Song(
            id=row["id"],
            title=row["title"],
            artist=row["artist"],
            bpm=row["bpm"],
            key=row["key_sig"],
            duration=row["duration"],
            stems=json.loads(row["stems"]),
            sections=[SongSection(**s) for s in sections_raw],
            cues=[BandCue(**c) for c in cues_raw],
            lyrics=[LyricBlock(**b) for b in lyrics_raw],
            beatgrid=BeatGrid(**beatgrid_raw) if beatgrid_raw else None,
            source_hash=row["source_hash"],
            fade_in=row["fade_in"] if row["fade_in"] else 0.0,
            fade_out=row["fade_out"] if row["fade_out"] else 0.0,
            mixer_state=mixer_state_raw,
            status=SongStatus(row["status"]),
            created_at=row["created_at"],
            error=row["error"],
        )
