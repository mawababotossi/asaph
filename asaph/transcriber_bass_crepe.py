"""Transcription de la basse via `crepe_notes` (CREPE + madmom).

Voie alternative à `transcriber._transcribe_bass_pyin` : au lieu de la
fondamentale `pyin` + la cascade de seuils réglés à la main (voir
`docs/transcription.md`, Lot C), `crepe_notes` segmente un contour de hauteur
CREPE en notes discrètes à partir du gradient de hauteur et de la confiance,
avec un recours à `madmom` pour re-séparer les notes répétées à la même
hauteur — la comparaison à l'oreille sur deux chants réels (voir
`docs/transcription.md`) a montré un résultat net supérieur sur un stem
correct, et logiquement inférieur sur un stem qui ne contient pas de vraie
basse à transcrire.

TODO(licence) : `crepe_notes` dépend de `madmom` pour cette re-séparation, et
les modèles pré-entraînés de `madmom` sont sous licence CC BY-NC-SA — usage
non commercial seulement. `docs/transcription.md` (~1114-1120, ~452-457)
documentait une décision délibérée d'éviter `madmom` pour cette raison. Sa
réintroduction ici est une exception consciente et temporaire, à trancher
avant toute sortie commerciale (branche `market-ready`) — voir
`capabilities.CREPE_BASS_MODULES`.

Même règle que `transcriber.py` : les dépendances lourdes (`crepe`, `madmom`,
`tensorflow`, `pretty_midi`) ne s'importent que dans le corps des fonctions,
jamais au chargement du module.
"""

from __future__ import annotations

import logging
from pathlib import Path

log = logging.getLogger(__name__)


def transcribe_bass_crepe(source: Path) -> dict:
    """Transcrit un stem de basse en notes datées, via `crepe_notes`.

    Retourne `{"notes": [[instant, durée, note MIDI, vélocité, confiance]]}` —
    le contrat de `transcriber.transcribe_bass`, plus la confiance CREPE
    moyenne de chaque note, dans [0, 1] (voir `_confiances_des_notes`) ; la
    voie `pyin` n'en a pas d'équivalent et reste à quatre éléments. Ne lève
    jamais : absence de moteur, échec de l'inférence ou stem illisible rendent
    `{"notes": []}`.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call("transcribe_bass_crepe", {"wav_path": str(source)})

    from .core import capabilities

    vide: dict = {"notes": []}

    if not capabilities.has_crepe_bass_engine():
        log.warning(
            "crepe_notes indisponible (modules manquants : %s)",
            capabilities.missing_crepe_bass_modules(),
        )
        return vide

    log.info("Transcription de la basse (crepe_notes) de %s...", source)
    try:
        mid_path, conf = _run_crepe_notes(source)
    except Exception:
        log.exception("Transcription crepe_notes impossible pour %s", source)
        return vide

    try:
        notes = _confiances_des_notes(_notes_from_midi(mid_path), conf)
    except Exception:
        log.exception("Lecture du MIDI crepe_notes impossible pour %s", mid_path)
        return vide
    finally:
        mid_path.unlink(missing_ok=True)

    log.info("Basse (crepe_notes) : %d notes détectées", len(notes))
    return {"notes": notes}


def _run_crepe_notes(source: Path) -> tuple[Path, list]:
    """Fait tourner CREPE + madmom sur `source`, retourne le chemin du `.mid`
    produit et la confiance CREPE par trame. La bibliothèque écrit le fichier
    sur disque elle-même ; à l'appelant de le supprimer une fois lu — rien
    dans `crepe_notes` ne le fait. La confiance sort avec lui parce que
    `process()` la consomme puis la jette, alors qu'elle dit exactement ce que
    le contour valait pendant chaque note."""
    from crepe_notes.crepe_notes import process, run_pitch_tracker

    freqs, conf = run_pitch_tracker(source, tracker="crepe")
    # `detect_amplitude=True` (le défaut) est obligatoire : la version 0.2.0 de
    # crepe_notes référence `timed_output_notes` sans condition alors qu'elle
    # n'est définie que dans la branche `if detect_amplitude` — le mettre à
    # False lève un `NameError` à l'intérieur de `process()`.
    chemin = process(
        freqs,
        conf,
        source,
        output_label="asaph_bass",
        use_cwd=False,
        save_analysis_files=False,
        detect_amplitude=True,
    )
    return Path(chemin), conf


def _confiances_des_notes(notes: list, conf, pas: float = 0.01) -> list:
    """Donne à chaque note la confiance CREPE moyenne de son empan.

    Pour chaque note `[instant, durée, midi, vélocité]`, moyenne de `conf`
    sur les trames de `[instant, instant + durée[`, arrondie à 2 décimales et
    ajoutée en cinquième élément. L'empan repose sur une hypothèse : CREPE
    avance par pas de 10 ms — son pas standard, celui que `crepe_notes`
    utilise —, donc la trame de l'instant `t` est `t / pas`. Si ce pas
    changeait un jour d'appel, les confiances glisseraient sur les mauvaises
    notes sans rien casser d'autre : c'est ici qu'il faudrait le voir.

    Les indices sont bornés à la longueur du tableau ; un empan vide (note
    plus courte qu'une trame, ou au-delà du contour) prend la trame de son
    instant, bornée elle aussi. Un `conf` vide rend les notes inchangées, à
    quatre éléments : pas de confiance vaut mieux qu'une confiance inventée.

    Pure et sans dépendance : `conf` peut être une liste ou un ndarray, seule
    l'indexation est utilisée — testable sans la pile CREPE.
    """
    if len(conf) == 0:
        return notes

    total = len(conf)
    enrichies = []
    for note in notes:
        instant, duree = note[0], note[1]
        # Plancher avec une marge d'epsilon : les instants de crepe_notes
        # tombent sur des multiples du pas, et `0.03 / 0.01` vaut 2.999... en
        # flottant — sans la marge, chaque note perdrait sa première trame.
        trame_debut = int(instant / pas + 1e-6)
        trame_fin = int((instant + duree) / pas + 1e-6)
        debut = min(max(trame_debut, 0), total)
        fin = min(max(trame_fin, 0), total)
        if fin > debut:
            valeurs = [float(conf[i]) for i in range(debut, fin)]
        else:
            valeurs = [float(conf[min(max(trame_debut, 0), total - 1)])]
        enrichies.append(list(note) + [round(sum(valeurs) / len(valeurs), 2)])
    return enrichies


def _notes_from_midi(mid_path: Path) -> list:
    """Parse un `.mid` mono-piste en `[instant, durée, midi, vélocité]`,
    triés par instant. Pur `pretty_midi`, sans CREPE ni madmom — testable
    sans la pile lourde."""
    import pretty_midi

    midi = pretty_midi.PrettyMIDI(str(mid_path))
    notes = [
        [note.start, note.end - note.start, note.pitch, note.velocity]
        for instrument in midi.instruments
        for note in instrument.notes
    ]
    notes.sort(key=lambda n: n[0])
    return notes
