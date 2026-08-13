"""Orchestration des transcriptions : trouver le stem, analyser, ranger.

Le module fait la liaison entre `transcriber` — qui ne connaît que des fichiers
et des tableaux — et la base, qui connaît des chants. Il porte à ce titre les
deux règles qui ne relèvent ni de l'un ni de l'autre.

**Une transcription n'est jamais bloquante.** Elle enrichit un chant déjà
jouable ; qu'elle échoue, que le moteur manque, que le stem soit absent, le
chant passe `ready` comme avant, avec son stem audio. `transcrire_batterie` ne
lève donc jamais — c'est le seul endroit du chemin d'import qui a le droit
d'avaler une exception, et c'est précisément parce qu'il n'apporte rien
d'indispensable.

**Une correction manuelle ne s'écrase pas toute seule.** L'import respecte une
transcription marquée `manual` ; seule une redétection demandée explicitement
passe outre — c'est le sens de la demande, et c'est déjà le contrat de la
grille rythmique.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Sequence
from pathlib import Path

from ..config import get_settings
from ..core.errors import SeparationError
from ..db.connection import get_db
from ..models import Transcription, TranscriptionKind
from ..repositories.settings_repo import SettingsRepository
from ..repositories.song_repo import SongRepository
from ..repositories.transcription_repo import TranscriptionRepository
from .transcode import stem_source

log = logging.getLogger(__name__)

#: Le stem d'où sort la transcription de batterie.
STEM_BATTERIE = "drums"

#: Le stem d'où sort la transcription de basse.
STEM_BASSE = "bass"


async def transcrire_batterie(
    song_id: str,
    song_dir: Path,
    beats: Sequence[float] = (),
    *,
    forcer: bool = False,
) -> Transcription | None:
    """Transcrit la batterie d'un chant et la range. Ne lève jamais.

    Appelée à la fin d'un import, **avant** la purge des WAV. Ce moment n'est
    pas indifférent : `compact_stems` supprime les WAV une fois les Opus écrits,
    et l'encodage avec perte déplace légèrement les transitoires — de quelques
    millisecondes, ce qui est exactement l'ordre de grandeur qu'on cherche à
    mesurer. Analyser pendant que la source sans perte est encore là ne coûte
    rien et évite d'avoir à trancher la question.

    `stem_source` sert quand même de repli : une redétection demandée des mois
    plus tard ne trouvera qu'un Opus, et vaut mieux qu'un refus.

    Rend `None` quand il n'y a rien à transcrire — pas de stem de batterie, ou
    analyse infructueuse. `beats` vide donne une transcription sans score de
    confiance : on ne sait pas, et c'est différent de zéro.
    """
    source = stem_source(song_dir, STEM_BATTERIE)
    if source is None:
        log.info("Chant %s : pas de stem de batterie, transcription ignorée", song_id)
        return None

    try:
        async with get_db() as db:
            depot = TranscriptionRepository(db)
            if not forcer:
                existante = await depot.get(song_id, TranscriptionKind.drums)
                if existante is not None and existante.source == "manual":
                    log.info(
                        "Chant %s : transcription de batterie corrigée à la main, "
                        "détection automatique ignorée",
                        song_id,
                    )
                    return existante

        from ..transcriber import grid_confidence, transcribe_drums

        loop = asyncio.get_event_loop()
        data = await loop.run_in_executor(None, lambda: transcribe_drums(source))

        hits = data.get("hits") or []
        if not hits:
            log.info("Chant %s : aucune frappe détectée", song_id)
            return None

        transcription = Transcription(
            song_id=song_id,
            kind=TranscriptionKind.drums,
            data=data,
            confidence=grid_confidence([h[0] for h in hits], list(beats)),
        )
        async with get_db() as db:
            await TranscriptionRepository(db).upsert(transcription)

        log.info(
            "Chant %s : batterie transcrite (%d frappes, confiance %s)",
            song_id, len(hits),
            "—" if transcription.confidence is None
            else f"{transcription.confidence:.0%}",
        )
        return transcription

    except Exception:
        # Volontairement muet vers l'appelant : voir l'en-tête du module. Le
        # chant reste jouable avec son stem audio, ce qu'il avait déjà.
        log.exception("Transcription de la batterie impossible pour %s", song_id)
        return None


#: Stems sommés pour la détection d'accords (Lot D), même liste que sa spec
#: d'origine dans `docs/transcription.md` — voir `audio_analyzer.detect_chords`.
STEMS_ACCORDS = ("piano", "guitar", "other", "bass")


async def transcrire_basse(
    song_id: str,
    song_dir: Path,
    beats: Sequence[float] = (),
    *,
    downbeats: Sequence[float] = (),
    duration: float = 0.0,
    forcer: bool = False,
) -> Transcription | None:
    """Transcrit la basse d'un chant et la range. Ne lève jamais.

    Même contrat, même placement dans l'import et mêmes raisons que
    `transcrire_batterie` — dont ce n'est pas une copie mais le pendant : les
    deux ne partagent que ces règles-là, et tout le reste (le stem, l'analyse,
    la forme du résultat) diffère.

    La confiance se mesure sur les **débuts** de notes, pas sur leurs durées :
    ce qui doit tomber sur la grille est l'attaque, la fin d'une note dépendant
    autant de la façon dont le bassiste étouffe que de la mesure.

    **La méthode (`pyin` ou `crepe_notes`) est un réglage utilisateur**, lu ici
    dans la table `settings` (clé `bass_transcriber`) — pas une configuration
    de déploiement. Toute valeur absente ou inconnue vaut `pyin` : un réglage
    qu'on n'a jamais touché doit se comporter comme avant son existence.

    **Filet d'accords (Lot D), quand la détection ne trouve rien.** Si
    `transcribe_bass` ne rend aucune note — le cas d'un stem qui ne contient
    pas vraiment de basse, voir `docs/transcription.md` — on tente
    `detect_chords` sur les stems harmoniques sommés (`STEMS_ACCORDS`), puis
    `bass_notes_from_chords` pour tenir la fondamentale de chaque accord sur
    les temps forts. Ce n'est pas une ligne jouée, seulement une racine
    tenue : la confiance n'est délibérément **pas** calculée dessus —
    `grid_confidence` y vaudrait presque toujours 100 %, les notes tombant par
    construction sur la grille, ce qui serait un score trompeur plutôt qu'une
    mesure. `downbeats` ou `duration` absents désactivent silencieusement ce
    repli, comme le reste de la fonction : pas de grille, pas de filet.
    """
    source = stem_source(song_dir, STEM_BASSE)
    if source is None:
        log.info("Chant %s : pas de stem de basse, transcription ignorée", song_id)
        return None

    try:
        async with get_db() as db:
            depot = TranscriptionRepository(db)
            if not forcer:
                existante = await depot.get(song_id, TranscriptionKind.bass)
                if existante is not None and existante.source == "manual":
                    log.info(
                        "Chant %s : transcription de basse corrigée à la main, "
                        "détection automatique ignorée",
                        song_id,
                    )
                    return existante

        from ..transcriber import grid_confidence, transcribe_bass

        async with get_db() as db:
            methode = await SettingsRepository(db).get("bass_transcriber")
        if methode != "crepe_notes":
            methode = "pyin"

        loop = asyncio.get_event_loop()
        data = await loop.run_in_executor(
            None, lambda: transcribe_bass(source, methode=methode)
        )
        notes = data.get("notes") or []

        repli = False
        if not notes:
            notes = await _repli_accords(song_dir, beats, downbeats, duration, loop)
            if notes:
                data = {"notes": notes}
                repli = True

        if not notes:
            log.info("Chant %s : aucune note de basse détectée", song_id)
            return None

        transcription = Transcription(
            song_id=song_id,
            kind=TranscriptionKind.bass,
            data=data,
            confidence=(
                None if repli
                else grid_confidence([n[0] for n in notes], list(beats))
            ),
        )
        async with get_db() as db:
            await TranscriptionRepository(db).upsert(transcription)

        log.info(
            "Chant %s : basse transcrite (%d notes%s, confiance %s)",
            song_id, len(notes),
            " — filet d'accords, pas de ligne jouée" if repli else "",
            "—" if transcription.confidence is None
            else f"{transcription.confidence:.0%}",
        )
        return transcription

    except Exception:
        log.exception("Transcription de la basse impossible pour %s", song_id)
        return None


async def transcrire_accords(
    song_id: str,
    song_dir: Path,
    beats: Sequence[float] = (),
    *,
    forcer: bool = False,
) -> Transcription | None:
    """Détecte la grille d'accords d'un chant et la range. Ne lève jamais.

    Même contrat et mêmes raisons que `transcrire_batterie` et
    `transcrire_basse` : muette vers l'appelant, le chant restant jouable sans
    elle. Ce qu'elle range ne sonne pas — une grille d'accords s'affiche, sert à
    transposer et à piloter le pad, mais n'a pas de son propre.

    `detect_chords` faisait déjà ce travail depuis le Lot D, à ceci près qu'il
    n'était appelé qu'en **dernier recours** : quand aucune ligne de basse ne
    sortait de la détection, on lui empruntait des fondamentales et on jetait la
    grille dans la foulée (`_repli_accords`). Elle est désormais rangée pour
    elle-même, ce qui ne coûte rien de plus à l'analyse.

    **La confiance reste délibérément nulle**, et c'est le même piège que pour
    le filet de basse : `grid_confidence` y vaudrait presque toujours 100 %, les
    accords changeant sur les temps par construction. Ce serait un score
    trompeur plutôt qu'une mesure. La justesse réelle d'une détection sans
    réseau dédié est de l'ordre de 70-80 % (`docs/transcription.md`), ce qu'un
    100 % affiché contredirait à l'écran.

    Sans grille rythmique ou sans stem harmonique, rend `None` en silence : pas
    de temps, pas d'accords.
    """
    if len(beats) < 2:
        log.info("Chant %s : pas de grille rythmique, accords ignorés", song_id)
        return None

    chemins = [
        chemin
        for nom in STEMS_ACCORDS
        if (chemin := stem_source(song_dir, nom)) is not None
    ]
    if not chemins:
        log.info("Chant %s : pas de stem harmonique, accords ignorés", song_id)
        return None

    try:
        async with get_db() as db:
            depot = TranscriptionRepository(db)
            if not forcer:
                existante = await depot.get(song_id, TranscriptionKind.chords)
                if existante is not None and existante.source == "manual":
                    log.info(
                        "Chant %s : accords corrigés à la main, détection "
                        "automatique ignorée",
                        song_id,
                    )
                    return existante

        from ..audio_analyzer import detect_chords

        loop = asyncio.get_event_loop()
        data = await loop.run_in_executor(
            None, lambda: detect_chords(chemins, list(beats))
        )
        chords = data.get("chords") or []
        if not chords:
            log.info("Chant %s : aucun accord détecté", song_id)
            return None

        transcription = Transcription(
            song_id=song_id,
            kind=TranscriptionKind.chords,
            data={"chords": chords},
            confidence=None,
        )
        async with get_db() as db:
            await TranscriptionRepository(db).upsert(transcription)

        log.info("Chant %s : %d accords transcrits", song_id, len(chords))
        return transcription

    except Exception:
        log.exception("Transcription des accords impossible pour %s", song_id)
        return None


async def poser_transcription(
    song_id: str,
    kind: TranscriptionKind,
    *,
    data: dict,
    confidence: float | None = None,
) -> Transcription | None:
    """Range une transcription calculée ailleurs. Ne lève jamais.

    Le pendant de `transcrire_batterie` et `transcrire_basse` pour un résultat
    qui arrive tout fait — aujourd'hui le carnet d'un pack de stems
    (`core.sidecar`), séparé et transcrit sur une machine qui en avait les
    moyens. Toute la partie calcul disparaît ; la règle qui compte reste.

    **Une correction manuelle n'est pas écrasée**, comme pour une détection
    locale. C'est même ici que la règle se justifie le mieux : le carnet vient
    d'un tiers, qui ne peut rien savoir des heures passées à corriger une
    transcription dans l'éditeur.

    La transcription est rangée `source="auto"` : calculée ailleurs, elle reste
    calculée, et une redétection doit pouvoir la remplacer sans avertissement.
    """
    try:
        async with get_db() as db:
            depot = TranscriptionRepository(db)
            existante = await depot.get(song_id, kind)
            if existante is not None and existante.source == "manual":
                log.info(
                    "Chant %s : transcription « %s » corrigée à la main, "
                    "celle du carnet est ignorée",
                    song_id, kind.value,
                )
                return existante

            transcription = Transcription(
                song_id=song_id, kind=kind, data=data, confidence=confidence
            )
            await depot.upsert(transcription)

        log.info(
            "Chant %s : transcription « %s » reprise du carnet (confiance %s)",
            song_id, kind.value,
            "—" if confidence is None else f"{confidence:.0%}",
        )
        return transcription

    except Exception:
        # Même contrat que ses voisines : le chant reste jouable sans elle.
        log.exception(
            "Impossible de ranger la transcription « %s » du carnet pour %s",
            kind.value, song_id,
        )
        return None


async def _repli_accords(
    song_dir: Path,
    beats: Sequence[float],
    downbeats: Sequence[float],
    duration: float,
    loop: asyncio.AbstractEventLoop,
) -> list:
    """Fondamentales d'accords tenues sur les temps forts, à défaut de basse détectée.

    Exploration du Lot D (`docs/transcription.md`), câblée ici comme dernier
    recours — ni une vraie ligne de basse, ni un signe de qualité, seulement
    mieux que rien sur un stem qui n'en contient pas d'exploitable. Rend une
    liste vide — jamais d'exception — dès qu'il manque une grille ou des stems
    harmoniques, exactement comme le reste de cette fonction.

    L'activité du stem de basse borne le résultat : `detect_chords` rend un
    accord d'un bout à l'autre du chant, et la fondamentale ne doit sonner que
    là où le bassiste jouait — voir `detect_stem_activity`.
    """
    if not downbeats or duration <= 0:
        return []

    chemins = [
        chemin
        for nom in STEMS_ACCORDS
        if (chemin := stem_source(song_dir, nom)) is not None
    ]
    if not chemins:
        return []

    from ..audio_analyzer import detect_chords, detect_stem_activity
    from ..transcriber import bass_notes_from_chords

    accords = await loop.run_in_executor(
        None, lambda: detect_chords(chemins, list(beats))
    )
    chords = accords.get("chords") or []
    if not chords:
        return []

    # Le stem de basse peut manquer là où les stems harmoniques sont présents ;
    # `active` reste alors vide, et `bass_notes_from_chords` ne filtre rien.
    basse = stem_source(song_dir, STEM_BASSE)
    active: list = []
    if basse is not None:
        mesure = await loop.run_in_executor(
            None, lambda: detect_stem_activity(basse, list(beats))
        )
        active = mesure.get("active") or []

    return bass_notes_from_chords(chords, list(downbeats), duration, active=active)


async def redetect(song_id: str, kind: TranscriptionKind) -> Transcription | None:
    """Relance une transcription, correction manuelle comprise.

    Écrase une transcription corrigée à la main : c'est le sens de la demande,
    et l'interface prévient avant d'appeler — même contrat que la redétection
    de la grille rythmique.

    Raises:
        SongNotFoundError: chant inconnu.
        SeparationError: le chant n'a pas de stems sur le disque.
        ValueError: nature qu'on ne sait pas encore transcrire.
    """
    if kind not in (
        TranscriptionKind.drums,
        TranscriptionKind.bass,
        TranscriptionKind.chords,
    ):
        raise ValueError(f"Transcription « {kind.value} » indisponible")

    settings = get_settings()

    async with get_db() as db:
        song = await SongRepository(db).get_by_id(song_id)

    song_dir = settings.stems_dir / song_id
    if not song_dir.is_dir():
        raise SeparationError(f"Stems introuvables pour le chant {song_id}")

    beats = song.beatgrid.beats if song.beatgrid else ()

    if kind is TranscriptionKind.drums:
        return await transcrire_batterie(song_id, song_dir, beats, forcer=True)

    if kind is TranscriptionKind.chords:
        return await transcrire_accords(song_id, song_dir, beats, forcer=True)

    downbeats = song.beatgrid.downbeats if song.beatgrid else ()
    return await transcrire_basse(
        song_id, song_dir, beats,
        downbeats=downbeats, duration=song.duration, forcer=True,
    )


async def redetect_drums(song_id: str) -> Transcription | None:
    """Relance la transcription de la batterie. Voir `redetect`."""
    return await redetect(song_id, TranscriptionKind.drums)


async def forcer_filet_accords(song_id: str) -> Transcription | None:
    """Force le filet d'accords (Lot D) sur la basse d'un chant, sans juger.

    Action manuelle, déclenchée depuis l'éditeur de correction — pas une
    décision automatique. `transcrire_basse` ne bascule sur le filet que si
    `pyin`/`crepe_notes` ne rendent **aucune** note ; mesuré sur deux chants
    réels (Way Maker, Holy Forever), ni la confiance rythmique ni le taux de
    voisement de `pyin` ne distinguent de façon fiable un stem sans vraie
    basse d'un stem qui en a une — les deux scores étaient quasi identiques
    alors que l'un sonnait juste et l'autre non. Deux chants ne suffisent de
    toute façon pas à calibrer un seuil : automatiser cette décision reste
    prématuré, voir `docs/transcription.md`. Ce que l'oreille sait trancher,
    ce bouton le permet sans attendre un signal qui n'existe pas encore.

    Toujours rangé `source="manual"`, pour ne pas être écrasé par un import
    ultérieur — même contrat qu'une correction saisie à la main. Rend `None`
    sans rien écrire si aucun accord n'est détectable (grille rythmique ou
    stems harmoniques absents) ; l'appelant décide quoi en dire.
    """
    settings = get_settings()

    async with get_db() as db:
        song = await SongRepository(db).get_by_id(song_id)

    song_dir = settings.stems_dir / song_id
    if not song_dir.is_dir():
        raise SeparationError(f"Stems introuvables pour le chant {song_id}")

    beats = song.beatgrid.beats if song.beatgrid else ()
    downbeats = song.beatgrid.downbeats if song.beatgrid else ()

    loop = asyncio.get_event_loop()
    notes = await _repli_accords(song_dir, beats, downbeats, song.duration, loop)
    if not notes:
        return None

    transcription = Transcription(
        song_id=song_id,
        kind=TranscriptionKind.bass,
        data={"notes": notes},
        confidence=None,
        source="manual",
    )
    async with get_db() as db:
        await TranscriptionRepository(db).upsert(transcription)

    log.info(
        "Chant %s : filet d'accords forcé manuellement (%d notes)",
        song_id, len(notes),
    )
    return transcription
