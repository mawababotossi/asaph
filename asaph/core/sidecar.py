"""Le carnet joint à un pack de stems : ce qui a déjà été calculé ailleurs.

Un pack de stems arrive avec six pistes et rien d'autre ; Asaph doit ensuite
mesurer le tempo, découper les sections, transcrire la batterie et la basse.
Ces calculs tiennent à `librosa` et à `torch`, donc à l'extra `[separation]` —
que le poste le plus intéressé par l'import de pack est justement celui qui ne
l'a pas installé. Il obtient alors un chant jouable mais aveugle : sans BPM,
sans grille, sans rien à rejouer.

Le carnet lève cette contrainte. Une machine qui a la puissance et les
dépendances — un GPU Colab, cf. `notebooks/Asaph_Separation_Colab.ipynb` —
range son travail dans un `asaph.json` glissé à côté des pistes, et l'import le
lit au lieu de recalculer.

**Pourquoi calculer là-bas plutôt qu'ici, même quand on le pourrait.** Le Lot C
(`docs/transcription.md`) a mesuré ce que coûte un encodage avec perte : sur le
même chant, l'Opus 128 kbit/s détruit 15,5 % des notes de basse et en invente
181 autres. La transcription veut donc la sortie directe du séparateur. Or
c'est précisément là qu'on se trouve quand on vient de séparer — avant tout
emballage, sur le WAV, avec le modèle encore chargé. Le carnet n'est pas une
optimisation du transport : c'est la transcription faite au meilleur endroit.

**Deux fonctions et une asymétrie assumée.** `construire` a besoin de tout
l'attirail d'analyse et ne tourne que là où il est installé ; `lire` n'utilise
que la bibliothèque standard et pydantic, et doit marcher sur le poste le plus
nu. Cette asymétrie est la raison d'être du module : les deux moitiés ne
s'exécutent jamais sur la même machine.

`lire` ne lève jamais. Un carnet illisible, d'une version inconnue ou à moitié
faux ne doit pas coûter l'import : les pistes sont là, c'est elles qu'on est
venu chercher. On garde ce qui se valide, on jette le reste, et l'import
recalcule ce qui manque s'il en a les moyens.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from ..models import BeatGrid, SongSection, TranscriptionKind

log = logging.getLogger(__name__)

#: Nom du carnet dans l'archive. Cherché sur le nom de base : peu importe qu'il
#: soit à la racine du ZIP ou dans le dossier qui contient les pistes.
FICHIER = "asaph.json"

#: Version du format. `lire` refuse tout ce qui n'est pas exactement cette
#: valeur, y compris plus récent : un carnet d'un format qu'on ne connaît pas
#: encore se recalcule sans dommage, alors que le lire de travers donnerait une
#: grille fausse — et une grille fausse s'entend, contrairement à une absente.
VERSION = 1

#: Natures transcriptibles qu'un carnet a le droit de porter. `chords` et
#: `melody` existent dans le domaine mais ne sont pas encore produites.
NATURES = (TranscriptionKind.drums, TranscriptionKind.bass)


# --- Lecture (poste d'import, dépendances minimales) ---------------------------

def lire(brut: bytes) -> dict[str, Any] | None:
    """Valide le contenu d'un `asaph.json` et rend ce qui est exploitable.

    Rend `None` quand il n'y a rien à en tirer, sinon un dictionnaire à deux
    entrées :

    - `analyse` : `bpm`, `key`, `sections` (des `SongSection`), `beatgrid` (une
      `BeatGrid`) — chacune absente si elle ne se valide pas ;
    - `transcriptions` : `{nature: {"data": dict, "confidence": float | None}}`.

    La durée n'en fait délibérément pas partie. C'est la seule mesure dont
    dépend la jouabilité du chant, `probe_duration` la donne toujours et pour
    rien, et elle se lit sur les fichiers qu'on vient d'écrire plutôt que sur la
    parole d'un tiers. Le reste est du confort, qu'on accepte sur parole.
    """
    try:
        charge = json.loads(brut.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        log.warning("Carnet %s illisible, ignoré (%s)", FICHIER, exc)
        return None

    if not isinstance(charge, dict):
        log.warning("Carnet %s ignoré : ce n'est pas un objet JSON", FICHIER)
        return None

    version = charge.get("version")
    if version != VERSION:
        log.warning(
            "Carnet %s en version %r, ignoré : cet Asaph lit la version %d. "
            "Le chant sera analysé localement si les dépendances sont là.",
            FICHIER, version, VERSION,
        )
        return None

    resultat = {
        "analyse": _lire_analyse(charge.get("analyse")),
        "transcriptions": _lire_transcriptions(charge.get("transcriptions")),
    }
    if not resultat["analyse"] and not resultat["transcriptions"]:
        log.warning("Carnet %s valide mais vide, ignoré", FICHIER)
        return None
    return resultat


def _lire_analyse(brut: Any) -> dict[str, Any]:
    """Garde de l'analyse ce qui se valide, pièce par pièce.

    Le découpage en sections et la grille rythmique sont indépendants : une
    grille absurde ne doit pas emporter des sections correctes.
    """
    if not isinstance(brut, dict):
        return {}

    analyse: dict[str, Any] = {}

    for cle in ("bpm", "key"):
        valeur = brut.get(cle)
        if isinstance(valeur, (int, float)) and cle == "bpm":
            analyse["bpm"] = float(valeur)
        elif isinstance(valeur, str) and cle == "key":
            analyse["key"] = valeur

    sections = brut.get("sections")
    if isinstance(sections, list):
        try:
            analyse["sections"] = [SongSection(**s) for s in sections]
        except (ValidationError, TypeError) as exc:
            log.warning("Sections du carnet ignorées (%s)", exc)

    grille = brut.get("beatgrid")
    if isinstance(grille, dict):
        try:
            # `source` vient de nous, jamais du carnet : une grille calculée
            # ailleurs reste une grille détectée, et doit pouvoir être écrasée
            # par une redétection. Seule une correction humaine vaut `manual`.
            analyse["beatgrid"] = BeatGrid(**{**grille, "source": "auto"})
        except (ValidationError, TypeError) as exc:
            log.warning("Grille rythmique du carnet ignorée (%s)", exc)

    return analyse


def _lire_transcriptions(brut: Any) -> dict[TranscriptionKind, dict[str, Any]]:
    """Garde les transcriptions dont la nature est connue et la charge sensée."""
    if not isinstance(brut, dict):
        return {}

    retenues: dict[TranscriptionKind, dict[str, Any]] = {}
    for nature in NATURES:
        entree = brut.get(nature.value)
        if not isinstance(entree, dict):
            continue

        donnees = entree.get("data")
        if not isinstance(donnees, dict) or not donnees:
            continue

        confiance = entree.get("confidence")
        if not isinstance(confiance, (int, float)):
            # Y compris quand la clé manque : « pas mesurable » est un état
            # légitime — c'est celui du filet d'accords, dont la confiance
            # n'est volontairement pas calculée.
            confiance = None
        else:
            confiance = float(confiance)

        retenues[nature] = {"data": donnees, "confidence": confiance}

    return retenues


# --- Construction (poste de calcul, attirail complet) --------------------------

def construire(
    dossier: Path,
    stems: list[str],
    *,
    methode: str = "pyin",
    batterie: str = "bandes",
) -> dict:
    """Analyse et transcrit un dossier de stems, et rend le carnet à écrire.

    Destinée au poste qui vient de séparer, avec `librosa` et `torch` sous la
    main. Le résultat est sérialisable tel quel en JSON.

    Args:
        dossier: contient un WAV par bac (`vocals.wav`, `drums.wav`, ...).
        stems: bacs effectivement présents, dans l'ordre canonique.
        methode: `pyin` ou `crepe_notes`, comme le réglage `bass_transcriber`.
        batterie: `bandes` ou `sous_stems` — la seconde rend la caisse claire
            et les toms, voir `transcriber_drums_substems`.

    Cette fonction est le pendant hors ligne de ce que fait le chemin d'import
    (`services/stem_import._mesurer` et `services/transcription_service`). Elle
    n'en partage pas le code parce que celui-ci est asynchrone et parle à la
    base ; elle appelle en revanche exactement les mêmes primitives
    d'`audio_analyzer` et de `transcriber`, qui sont là où vit l'algorithme. Ce
    qui est dupliqué ici, ce n'est pas la mesure, c'est son enchaînement.
    """
    analyse = _analyser(dossier, stems)
    grille = analyse.get("beatgrid") or {}
    return {
        "version": VERSION,
        "produit_par": "notebooks/Asaph_Separation_Colab.ipynb",
        "analyse": analyse,
        "transcriptions": _transcrire(
            dossier,
            beats=grille.get("beats") or [],
            downbeats=grille.get("downbeats") or [],
            duration=analyse.get("duration") or 0.0,
            methode=methode,
            batterie=batterie,
        ),
    }


def _analyser(dossier: Path, stems: list[str]) -> dict:
    """BPM, tonalité, sections et grille, sur le mixage resommé des stems.

    Le mixage de référence est reconstruit puis effacé, comme à l'import : il
    n'a pas à voyager dans l'archive, où il ferait compter chaque instrument
    deux fois.
    """
    from ..audio_analyzer import analyze, detect_beatgrid, detect_sections
    from ..services.transcode import ORIGINAL_WAV, mix_to_wav

    original = dossier / ORIGINAL_WAV
    try:
        mix_to_wav([dossier / f"{nom}.wav" for nom in stems], original)
        mesures = analyze(original)
        return {
            "duration": mesures.get("duration") or 0.0,
            "bpm": mesures.get("bpm"),
            "key": mesures.get("key"),
            "sections": detect_sections(original),
            "beatgrid": detect_beatgrid(original),
        }
    finally:
        original.unlink(missing_ok=True)


def _transcrire(
    dossier: Path,
    *,
    beats: list[float],
    downbeats: list[float],
    duration: float,
    methode: str,
    batterie: str,
) -> dict:
    """Batterie et basse, filet d'accords compris, sans jamais lever.

    Une transcription qui échoue ne doit pas emporter le carnet : l'analyse
    seule vaut déjà le voyage, et l'import recalculera ce qui manque s'il le
    peut. Chaque nature est donc isolée de l'autre.
    """
    from ..services.transcode import stem_source
    from ..transcriber import grid_confidence, transcribe_bass, transcribe_drums

    transcriptions: dict[str, dict] = {}

    source = stem_source(dossier, "drums")
    if source is not None:
        try:
            donnees = transcribe_drums(source, methode=batterie)
            frappes = donnees.get("hits") or []
            if frappes:
                transcriptions["drums"] = {
                    "data": donnees,
                    "confidence": grid_confidence([f[0] for f in frappes], beats),
                }
        except Exception:
            log.exception("Transcription de la batterie impossible, carnet poursuivi")

    source = stem_source(dossier, "bass")
    if source is not None:
        try:
            donnees = transcribe_bass(source, methode=methode)
            notes = donnees.get("notes") or []
            repli = False
            if not notes:
                notes = _repli_accords(dossier, beats, downbeats, duration)
                if notes:
                    donnees = {"notes": notes}
                    repli = True
            if notes:
                transcriptions["bass"] = {
                    "data": donnees,
                    # Le filet d'accords pose ses notes sur la grille par
                    # construction : mesurer leur accord avec elle rendrait
                    # 100 % et mentirait. Voir le Lot D.
                    "confidence": (
                        None if repli
                        else grid_confidence([n[0] for n in notes], beats)
                    ),
                }
        except Exception:
            log.exception("Transcription de la basse impossible, carnet poursuivi")

    return transcriptions


#: Stems sommés pour la détection d'accords, même liste que
#: `services.transcription_service.STEMS_ACCORDS`.
STEMS_ACCORDS = ("piano", "guitar", "other", "bass")


def _repli_accords(
    dossier: Path, beats: list[float], downbeats: list[float], duration: float
) -> list:
    """Fondamentales d'accords tenues, à défaut de basse détectée.

    Pendant hors ligne de `transcription_service._repli_accords`, aux mêmes
    conditions : pas de grille, pas de filet.
    """
    if not downbeats or duration <= 0:
        return []

    from ..audio_analyzer import detect_chords, detect_stem_activity
    from ..services.transcode import stem_source
    from ..transcriber import bass_notes_from_chords

    chemins = [
        chemin
        for nom in STEMS_ACCORDS
        if (chemin := stem_source(dossier, nom)) is not None
    ]
    if not chemins:
        return []

    accords = detect_chords(chemins, beats).get("chords") or []
    if not accords:
        return []

    basse = stem_source(dossier, "bass")
    active = (
        detect_stem_activity(basse, beats).get("active") or []
        if basse is not None else []
    )
    return bass_notes_from_chords(accords, downbeats, duration, active=active)
