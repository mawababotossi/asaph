"""Réconciliation entre les stems présents sur disque et les lignes en base.

Les stems sont volumineux et durables ; la base est petite et fragile. Quand
elle est perdue ou recréée à vide, les dossiers de stems deviennent orphelins :
les fichiers audio sont là, mais l'application ne les voit plus.

Ce module détecte ces orphelins (opération peu coûteuse, faite au démarrage) et
sait les réintégrer (opération coûteuse, déclenchée explicitement) : il
reconstruit `original.wav` par somme des stems, relance l'analyse audio, puis
recrée la ligne `songs`.

Le titre et l'artiste ne sont pas récupérables — ils n'existaient qu'en base.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import aiosqlite

from ..config import Settings, get_settings
from ..models import Song, SongSection, SongStatus
from ..repositories.song_repo import SongRepository
from ..services.transcode import original_audio
from .errors import NotFoundError

log = logging.getLogger(__name__)


class OrphanNotFoundError(NotFoundError):
    """Aucun dossier de stems orphelin pour cet identifiant."""

    def __init__(self, song_id: str) -> None:
        super().__init__(f"Aucun stem orphelin pour : {song_id}")
        self.song_id = song_id


def available_stems(stem_dir: Path, settings: Settings | None = None) -> list[str]:
    """Noms des stems réellement présents dans un dossier, dans l'ordre canonique."""
    settings = settings or get_settings()
    return [n for n in settings.stem_names if (stem_dir / f"{n}.ogg").exists()]


async def find_orphans(
    db: aiosqlite.Connection, settings: Settings | None = None
) -> list[str]:
    """Identifiants des dossiers de stems présents sur disque mais absents de la base.

    Volontairement peu coûteux : un listing de répertoire et une requête. Aucune
    lecture audio, aucune écriture.
    """
    settings = settings or get_settings()
    if not settings.stems_dir.is_dir():
        return []

    known = {song.id for song in await SongRepository(db).list_all()}
    return sorted(
        entry.name
        for entry in settings.stems_dir.iterdir()
        if entry.is_dir()
        and entry.name not in known
        and available_stems(entry, settings)
    )


async def recover_orphan(
    song_id: str,
    db: aiosqlite.Connection,
    settings: Settings | None = None,
) -> Song:
    """Recrée la ligne d'un dossier de stems orphelin.

    Reconstruit temporairement `original.wav` par somme des stems, relance
    l'analyse (BPM, tonalité, durée, sections) puis insère le chant avec le
    statut `ready`. Le fichier reconstruit n'est pas conservé.

    L'analyse est lourde (plusieurs dizaines de secondes) : elle tourne dans un
    exécuteur pour ne pas bloquer la boucle d'événements.

    Raises:
        OrphanNotFoundError: dossier absent, sans stem, ou déjà en base.
    """
    # `librosa` n'est présent qu'avec l'extra `asaph[separation]`. La détection
    # d'orphelins (`find_orphans`, appelée à chaque démarrage) doit rester
    # possible sans lui ; seule la récupération, explicite, en a besoin.
    from ..audio_analyzer import analyze, detect_sections

    settings = settings or get_settings()
    stem_dir = settings.stems_dir / song_id

    if not stem_dir.is_dir():
        raise OrphanNotFoundError(song_id)

    repo = SongRepository(db)
    if await repo.get_by_id_or_none(song_id) is not None:
        raise OrphanNotFoundError(song_id)

    stems = available_stems(stem_dir, settings)
    if not stems:
        raise OrphanNotFoundError(song_id)

    loop = asyncio.get_event_loop()

    def _analyse() -> tuple[dict, list[dict]]:
        # Un seul mixdown pour les deux analyses, supprimé ensuite.
        with original_audio(stem_dir, stems) as original:
            return analyze(original), detect_sections(original)

    metadata, sections_raw = await loop.run_in_executor(None, _analyse)

    song = Song(
        id=song_id,
        title=f"Chant récupéré {song_id}",
        artist="",
        bpm=metadata["bpm"],
        key=metadata["key"],
        duration=metadata["duration"],
        stems=stems,
        sections=[SongSection(**s) for s in sections_raw],
        status=SongStatus.ready,
    )
    await repo.create(song)
    log.info("Chant orphelin récupéré : %s (%d stems)", song_id, len(stems))
    return song
