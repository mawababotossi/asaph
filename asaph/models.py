"""Schemas Pydantic et creation de la base SQLite."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field

# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

class CueType(str, Enum):
    key_change = "key_change"
    dynamic_change = "dynamic_change"
    solo_warning = "solo_warning"
    drum_break = "drum_break"
    custom = "custom"


class SongStatus(str, Enum):
    importing = "importing"
    separating = "separating"
    analyzing = "analyzing"
    ready = "ready"
    error = "error"


class JobKind(str, Enum):
    """Le métier d'un job. La file est commune, le travail ne l'est pas.

    `separation` part d'un mixdown et produit des stems ; `stem_import` part de
    stems déjà séparées et n'a donc rien à séparer. Les deux partagent l'ordre
    de service, la reprise et l'annulation — d'où une seule file.
    """

    separation = "separation"
    stem_import = "stem_import"


class TranscriptionKind(str, Enum):
    """Ce qu'une transcription décrit. Une par canal transcriptible.

    `drums` et `bass` se rejouent avec nos propres sons ; `chords` et `melody`
    ne sonnent pas — ils s'affichent, et servent à transposer, aligner les
    paroles, exporter une grille.
    """

    drums = "drums"
    bass = "bass"
    chords = "chords"
    melody = "melody"


class JobStatus(str, Enum):
    queued = "queued"
    processing = "processing"
    done = "done"
    error = "error"
    cancelled = "cancelled"


#: États dont plus rien ne sort. L'ouvrier n'y touche plus, le flux d'évènements
#: peut cesser de les suivre, et la source sur disque peut être effacée.
TERMINAL_JOB_STATUSES = frozenset(
    {JobStatus.done, JobStatus.error, JobStatus.cancelled}
)


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------

def _uuid() -> str:
    return uuid.uuid4().hex[:12]


def _now() -> datetime:
    return datetime.now(timezone.utc)


class SongSection(BaseModel):
    id: str
    label: str          # "Section A", "Chorus", etc. (renommable)
    start: float        # secondes
    end: float          # secondes
    type: str = "auto"
    color: str = ""


class BeatGrid(BaseModel):
    """Grille rythmique d'un chant : où tombent les temps, et lesquels sont forts.

    C'est ce qui transforme un saut de section en geste musical. Les deux
    listes sont en secondes depuis le début du morceau, et `downbeats` est un
    sous-ensemble de `beats` — la redondance est volontaire : le client
    quantifie sur l'une ou l'autre sans avoir à refaire le tri à chaque saut.

    `source` distingue une grille détectée d'une grille corrigée à la main.
    La détection se trompe sur du worship rubato ; une correction manuelle ne
    doit pas être écrasée par une redétection silencieuse.
    """

    bpm: float = 0.0
    time_signature: int = 4
    beats: list[float] = Field(default_factory=list)
    downbeats: list[float] = Field(default_factory=list)
    source: Literal["auto", "manual"] = "auto"


class Transcription(BaseModel):
    """Un stem converti en événements, prêt à être rejoué ou affiché.

    `data` reste un dictionnaire libre parce que les quatre natures n'ont rien
    en commun : une batterie porte des frappes, une grille porte des accords.
    Le format de chacune est décrit dans `docs/transcription.md` et lu par un
    seul module côté client — le typer ici n'ajouterait qu'une indirection.

    Les instants sont en secondes depuis le début du chant, **dans le temps du
    contenu** : à vitesse 1. Le client divise par le taux de lecture, comme
    `BeatGrid.withRate` le fait déjà pour les temps. Un seul endroit fait cette
    conversion, donc une seule horloge.

    `confidence` vaut `None` quand elle n'est pas mesurable — sans grille
    rythmique, on n'a rien à quoi comparer les instants détectés.
    """

    song_id: str
    kind: TranscriptionKind
    data: dict = Field(default_factory=dict)
    confidence: float | None = None
    #: `manual` protège une correction humaine d'une redétection automatique.
    source: Literal["auto", "manual"] = "auto"
    created_at: datetime = Field(default_factory=_now)


class TranscriptionEdit(BaseModel):
    """Ce qu'un client envoie pour corriger une transcription à la main.

    Volontairement plus étroit que `Transcription` : ni `song_id` ni `kind` (déjà
    dans l'URL), ni `source` (la route l'impose à `manual` — c'est le sens même
    d'un PUT sur cette route), ni `created_at` (généré au dépôt).
    """

    data: dict
    confidence: float | None = None


class TranscriptionSummary(BaseModel):
    """Ce qu'on sait d'une transcription sans en charger les données.

    Exactement ce qu'il faut à l'interface pour décider d'offrir la bascule sur
    une tranche de mixage, et pour dire en info-bulle à quel point s'y fier. La
    confiance en fait partie : sans elle, l'inventaire obligerait à charger
    trois mille frappes pour afficher un pourcentage, ce qui annulerait la
    raison d'être de la table à part.
    """

    kind: TranscriptionKind
    confidence: float | None = None
    source: Literal["auto", "manual"] = "auto"


class BandCue(BaseModel):
    id: str = Field(default_factory=_uuid)
    timestamp: float          # Position en secondes
    type: CueType = CueType.custom
    message: str = ""
    countdown_seconds: int = 4
    visual_color: str = "#FF6B6B"


class LyricLine(BaseModel):
    """Une ligne chantée. Le reste est décoration."""

    text: str = ""
    #: Ligne d'accords ChordPro, conservée telle quelle à l'import. Rien ne
    #: l'affiche encore ; la jeter rendrait l'import destructeur.
    chords: str | None = None
    #: Horodatage absolu en secondes, quand il vient d'un `.lrc`. Sert au
    #: surlignage de la ligne courante, et son absence ne coûte que ça — la
    #: navigation, elle, se fait par sections.
    at: float | None = None


class LyricBlock(BaseModel):
    """Un bloc de texte, et les sections où on le chante.

    Le sens de la relation est délibéré. Un bloc désigne ses sections plutôt
    que l'inverse, parce qu'un refrain se chante à plusieurs endroits et ne
    doit s'écrire qu'une fois — et parce qu'une redétection de sections doit
    pouvoir casser le rattachement sans emporter le texte.
    """

    id: str = Field(default_factory=_uuid)
    #: L'étiquette du texte — « Couplet 1 », « Refrain ». Distincte du libellé
    #: de la section, que la détection automatique nomme souvent « Section C ».
    label: str = ""
    lines: list[LyricLine] = Field(default_factory=list)
    #: Sections où ce bloc se chante. Vide = pas encore rattaché : le texte
    #: existe et s'édite, il ne s'affiche simplement nulle part en scène.
    section_ids: list[str] = Field(default_factory=list)
    #: Vrai quand le rattachement vient d'un pari de l'import et non d'un choix.
    #: L'éditeur le signale tant qu'on ne l'a pas confirmé : deviner l'ordre des
    #: couplets marche souvent, et se tromper en silence serait pire que rien.
    suppose: bool = False


class Song(BaseModel):
    id: str = Field(default_factory=_uuid)
    title: str = ""
    artist: str = ""
    bpm: float | None = None
    key: str | None = None
    duration: float = 0.0
    stems: list[str] = Field(default_factory=list)
    sections: list[SongSection] = Field(default_factory=list)
    fade_in: float = 0.0   # seconds, 0 = disabled
    fade_out: float = 0.0  # seconds, 0 = disabled
    cues: list[BandCue] = Field(default_factory=list)
    lyrics: list[LyricBlock] = Field(default_factory=list)
    beatgrid: BeatGrid | None = None  # None = chant importé avant le Lot 5, ou détection échouée
    #: SHA-256 du fichier importé. Sert à ne pas séparer deux fois le même.
    source_hash: str | None = None
    mixer_state: dict | None = None # dictionary containing volumes/mutes
    status: SongStatus = SongStatus.importing
    created_at: datetime = Field(default_factory=_now)
    error: str | None = None


class ProgrammeStep(BaseModel):
    """Une étape du culte : une section d'un chant, jouée à ce moment-là.

    Elle porte une identité propre parce qu'une même section peut revenir —
    « refrain, couplet, refrain » est trois étapes et deux sections. Sans cet
    identifiant, rien ne distinguerait la seconde occurrence de la première, ni
    à l'écran ni pendant la lecture.

    `loop` marque une étape qui tourne au lieu de passer : elle boucle jusqu'à
    ce qu'on coupe la boucle, et l'enchaînement reprend alors son cours. C'est
    le temps de prière ou de spontané, décidé à l'avance.
    """

    id: str = Field(default_factory=_uuid)
    song_id: str
    section_id: str
    loop: bool = False


class Programme(BaseModel):
    """Le déroulé d'un culte : une suite d'étapes, dans l'ordre où on les joue.

    Une suite et non une sélection : l'ordre du disque n'est pas celui de la
    salle, on ouvre souvent sur le refrain, et un refrain se reprend. Le
    programme dit donc *quoi, dans quel ordre*, là où les sections d'un chant ne
    disent que *où*.

    Une étape dont la section a disparu — `sections/redetect` régénère tous les
    identifiants — devient orpheline. Elle est conservée telle quelle : elle se
    signale en préparation et se saute en lecture. Même parti pris que les blocs
    de paroles, pour la même raison : on répare un rattachement, on ne resaisit
    pas un programme.
    """

    id: str = Field(default_factory=_uuid)
    name: str = ""
    steps: list[ProgrammeStep] = Field(default_factory=list)
    #: Un seul programme actif à la fois : c'est celui que l'écran de scène joue.
    is_active: bool = False
    created_at: datetime = Field(default_factory=_now)


class SeparationJob(BaseModel):
    """Une séparation à faire, ou en cours, ou faite.

    Depuis le Lot 6 cet objet **est** la file d'attente : il porte de quoi
    reprendre le travail après un arrêt du serveur — la source sur disque, le
    nombre de tentatives déjà faites, et la dernière fois qu'un ouvrier a donné
    signe de vie.
    """

    id: str = Field(default_factory=_uuid)
    song_id: str
    status: JobStatus = JobStatus.queued
    progress: float = 0.0
    #: Le métier du job. Par défaut la séparation — c'était le seul avant v007.
    kind: JobKind = JobKind.separation
    #: Modèle de séparation. Sans objet pour un `stem_import`, qui ne sépare rien.
    model: str = "htdemucs_6s"
    error: str | None = None
    created_at: datetime = Field(default_factory=_now)
    started_at: datetime | None = None
    #: Dernier signe de vie de l'ouvrier. Périmé = job à reprendre.
    heartbeat_at: datetime | None = None
    attempts: int = 0
    #: Fichier d'origine, conservé jusqu'à la fin du job. `None` = plus rien à séparer.
    source_path: str | None = None


class PadPack(BaseModel):
    id: str = Field(default_factory=_uuid)
    name: str
    created_at: datetime = Field(default_factory=_now)


class PadFile(BaseModel):
    id: str = Field(default_factory=_uuid)
    filename: str
    filepath: str
    pack_id: str | None = None
    note: str | None = None  # 'C', 'C#', 'D', ... 'B'
    created_at: datetime = Field(default_factory=_now)


class SettingsUpdate(BaseModel):
    settings: dict[str, str]


class KitLayer(BaseModel):
    """Une nuance d'une pièce, dans le manifeste d'un kit installé localement.

    Miroir de `KitLayer` côté client, à un détail près qui compte : ici c'est un
    **nom de fichier**, pas une URL. Le manifeste décrit un contenu de
    répertoire et ne sait rien de la façon dont il sera servi ; c'est la route
    qui fabrique l'URL, et elle seule.
    """

    #: Note MIDI qui déclenche cette couche. Les couches d'une même pièce
    #: doivent rester à une octave l'une de l'autre : le moteur transpose de
    #: ±4,5 demi-tons avec la vitesse de lecture, et une frappe forte ne doit
    #: jamais pouvoir basculer sur la nuance douce.
    midi: int = Field(ge=0, le=127)
    #: Vélocité à partir de laquelle jouer cette couche. La plus douce part à 1.
    from_: int = Field(ge=1, le=127, alias="from")
    file: str

    model_config = {"populate_by_name": True}


class LocalKit(BaseModel):
    """Un kit de batterie installé dans les données de l'utilisateur.

    `credit` est obligatoire et sans valeur par défaut. Ce n'est pas une
    formalité : ces kits sont précisément ceux dont la provenance ne se lit pas
    dans le dépôt, et l'interface affiche ce champ tel quel. Un kit prélevé sur
    un enregistrement du commerce doit le dire.
    """

    id: str
    name: str
    credit: str
    #: Pièces reconnues — les noms qu'emploie la transcription — avec leurs
    #: couches, de la plus douce à la plus forte.
    pieces: dict[str, list[KitLayer]]
    #: Correction de niveau par pièce, en dB. Absente vaut zéro.
    trim: dict[str, float] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# SQLite schema
# ---------------------------------------------------------------------------

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS songs (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL DEFAULT '',
    artist      TEXT NOT NULL DEFAULT '',
    bpm         REAL,
    key_sig     TEXT,
    duration    REAL NOT NULL DEFAULT 0.0,
    stems       TEXT NOT NULL DEFAULT '[]',
    sections    TEXT NOT NULL DEFAULT '[]',
    fade_in     REAL NOT NULL DEFAULT 0.0,
    fade_out    REAL NOT NULL DEFAULT 0.0,
    mixer_state TEXT,
    status      TEXT NOT NULL DEFAULT 'importing',
    created_at  TEXT NOT NULL,
    error       TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
    id          TEXT PRIMARY KEY,
    song_id     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'queued',
    progress    REAL NOT NULL DEFAULT 0.0,
    model       TEXT NOT NULL DEFAULT 'htdemucs_6s',
    error       TEXT,
    FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
);
"""
