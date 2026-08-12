"""Analyse audio : detection BPM, tonalite, sections.

`librosa` et `numpy` ne sont installés qu'avec l'extra `asaph[separation]` et
pèsent, dépendances comprises, plus que tout le reste du lecteur. Ils sont donc
importés dans le corps des fonctions et jamais au chargement du module : un
poste sans moteur de séparation doit pouvoir importer ce module (pour décrire
ses capacités, ou pour que les tests y substituent un double) sans les avoir.

Toute nouvelle fonction de ce module suit la même règle.
"""

from __future__ import annotations

import itertools
import logging
from collections.abc import Sequence
from pathlib import Path

log = logging.getLogger(__name__)

# Templates de profils chroma pour la detection de tonalite
# Profil majeur et mineur de Krumhansl-Kessler.
# Stockés en tuples plutôt qu'en tableaux numpy : une constante de module ne
# doit pas forcer l'import de numpy.
_MAJOR_PROFILE = (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88)
_MINOR_PROFILE = (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17)

_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def _detect_key(y, sr: int) -> str:
    """Detecte la tonalite d'un signal audio via correlation avec les profils chroma."""
    import librosa
    import numpy as np

    chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
    chroma_mean = chroma.mean(axis=1)

    # Normaliser
    chroma_mean = chroma_mean / (chroma_mean.max() + 1e-8)

    major = np.array(_MAJOR_PROFILE)
    minor = np.array(_MINOR_PROFILE)

    best_corr = -1.0
    best_key = "C"

    for shift in range(12):
        # Profil majeur
        rolled_major = np.roll(major, shift)
        corr_major = np.corrcoef(chroma_mean, rolled_major)[0, 1]
        if corr_major > best_corr:
            best_corr = corr_major
            best_key = f"{_NOTE_NAMES[shift]}"

        # Profil mineur
        rolled_minor = np.roll(minor, shift)
        corr_minor = np.corrcoef(chroma_mean, rolled_minor)[0, 1]
        if corr_minor > best_corr:
            best_corr = corr_minor
            best_key = f"{_NOTE_NAMES[shift]}m"

    return best_key


def _compute_section_similarity(y1, y2, sr: int) -> float:
    """Calcule la similarite entre deux segments audio (0 = different, 1 = identique)."""
    import librosa
    import numpy as np

    if len(y1) == 0 or len(y2) == 0:
        return 0.0

    # Chroma (harmonie)
    chroma1 = librosa.feature.chroma_cqt(y=y1, sr=sr).mean(axis=1)
    chroma2 = librosa.feature.chroma_cqt(y=y2, sr=sr).mean(axis=1)

    # MFCC (timbre)
    mfcc1 = librosa.feature.mfcc(y=y1, sr=sr, n_mfcc=13).mean(axis=1)
    mfcc2 = librosa.feature.mfcc(y=y2, sr=sr, n_mfcc=13).mean(axis=1)

    # Correlation moyenne
    chroma_sim = np.corrcoef(chroma1, chroma2)[0, 1]
    mfcc_sim = np.corrcoef(mfcc1, mfcc2)[0, 1]

    # Combiner (chroma plus important pour la structure)
    return (chroma_sim * 0.7 + mfcc_sim * 0.3)


def _label_sections_intelligently(bounds: list[float], y, sr: int, duration: float) -> list[str]:
    """Assigne des labels intelligents (Intro, Verse, Chorus, Bridge, Outro) aux sections."""
    import librosa
    import numpy as np

    n = len(bounds) - 1  # nombre de sections

    if n == 0:
        return ["Full Track"]

    # Calculer features par section
    segments = []
    energies = []
    for i in range(n):
        start_sample = int(bounds[i] * sr)
        end_sample = int(bounds[i + 1] * sr)
        segment = y[start_sample:end_sample]
        segments.append(segment)

        # Energie RMS (niveau sonore)
        energy = librosa.feature.rms(y=segment).mean()
        energies.append(energy)

    # Normaliser energies
    if max(energies) > 0:
        energies = [e / max(energies) for e in energies]

    # Calculer matrice de similarite
    similarity = np.zeros((n, n))
    for i in range(n):
        for j in range(i + 1, n):
            sim = _compute_section_similarity(segments[i], segments[j], sr)
            similarity[i, j] = sim
            similarity[j, i] = sim

    # Identifier groupes de sections similaires (seuil 0.7)
    groups = []
    assigned = set()
    for i in range(n):
        if i in assigned:
            continue
        group = [i]
        for j in range(i + 1, n):
            if similarity[i, j] > 0.7 and j not in assigned:
                group.append(j)
                assigned.add(j)
        groups.append(group)
        assigned.add(i)

    # Assigner labels
    labels = [""] * n

    for i in range(n):
        sec_duration = bounds[i + 1] - bounds[i]
        position = bounds[i] / duration  # position relative (0-1)
        energy = energies[i]

        # Intro: 1er segment, court (< 20s), basse energie (< 0.5)
        if i == 0 and sec_duration < 20 and energy < 0.5:
            labels[i] = "Intro"

        # Outro: dernier segment, court ou fade out
        elif i == n - 1 and (sec_duration < 25 or position > 0.85):
            labels[i] = "Outro"

        # Deja assigne par intro/outro
        elif labels[i] != "":
            continue

        # Trouver le groupe de cette section
        group = next((g for g in groups if i in g), [i])

        # Bridge: section unique (groupe de 1) au milieu/fin du morceau
        if len(group) == 1 and position > 0.4 and position < 0.85:
            labels[i] = "Bridge"

        # Chorus: haute energie (> 0.7) ET repete
        elif energy > 0.7 and len(group) >= 2:
            # Numeroter si plusieurs chorus
            chorus_num = sum(1 for idx in group if idx < i and "Chorus" in labels[idx])
            if chorus_num == 0:
                labels[i] = "Chorus"
            else:
                labels[i] = f"Chorus {chorus_num + 1}"

        # Verse: sections moderees repetees
        elif len(group) >= 2:
            verse_num = sum(1 for idx in group if idx < i and "Verse" in labels[idx])
            if verse_num == 0:
                labels[i] = "Verse"
            else:
                labels[i] = f"Verse {verse_num + 1}"

        # Defaut: section generique
        else:
            labels[i] = f"Section {chr(65 + i)}"  # A, B, C...

    return labels


def detect_sections(wav_path: Path) -> list[dict]:
    """Detecte les sections d'un morceau via segmentation agglomerative avec labels intelligents."""
    from .core import engine

    if engine.should_delegate():
        return engine.call("detect_sections", {"wav_path": str(wav_path)})

    import librosa
    import numpy as np

    log.info("Detection des sections de %s...", wav_path)

    try:
        y, sr = librosa.load(str(wav_path), sr=22050, mono=True)
        duration = librosa.get_duration(y=y, sr=sr)

        # Features spectrales (MFCC)
        features = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13)

        # Segmentation agglomerative pour trouver les frontieres
        # Limiter le nombre de sections (entre 3 et 10 selon la duree)
        n_sections = max(3, min(10, int(duration // 30)))
        try:
            bounds = librosa.segment.agglomerative(features, k=n_sections)
        except Exception:
            log.warning(
                "Segmentation echouee, fallback decoupage uniforme", exc_info=True
            )
            bounds = np.linspace(0, features.shape[1], n_sections + 1, dtype=int)[1:-1]

        bound_times = librosa.frames_to_time(bounds, sr=sr)
        bound_times = np.concatenate([[0.0], bound_times, [duration]])
        bound_times = np.unique(np.sort(bound_times))

        # Filtrer les sections trop courtes (< 3s)
        filtered = [bound_times[0]]
        for t in bound_times[1:]:
            if t - filtered[-1] >= 3.0:
                filtered.append(t)
            elif t == bound_times[-1]:
                if len(filtered) > 1:
                    filtered[-1] = t
                else:
                    filtered.append(t)
        bound_times = filtered

        # Labels intelligents
        labels = _label_sections_intelligently(bound_times, y, sr, duration)

        # Construire les sections
        sections = []
        for i in range(len(bound_times) - 1):
            start = bound_times[i]
            end = bound_times[i + 1]
            label = labels[i] if i < len(labels) else f"Section {chr(65 + i)}"

            # Couleur par type
            color = ""
            if "Intro" in label:
                color = "#3b82f6"  # Blue
            elif "Verse" in label:
                color = "#10b981"  # Green
            elif "Chorus" in label:
                color = "#d946ef"  # Magenta
            elif "Bridge" in label:
                color = "#f59e0b"  # Amber
            elif "Outro" in label:
                color = "#6366f1"  # Indigo

            sections.append({
                "id": f"section_{i}",
                "label": label,
                "start": round(float(start), 2),
                "end": round(float(end), 2),
                "type": "auto",
                "color": color,
            })

        log.info("Sections detectees : %d", len(sections))
        return sections

    except Exception:
        log.exception("Erreur critique lors de la detection des sections")
        # Fallback minimal
        duration = 0.0
        try:
            duration = librosa.get_duration(path=str(wav_path))
        except Exception:
            log.warning("Durée illisible pour %s", wav_path.name, exc_info=True)
        return [{
            "id": "section_0",
            "label": "Full Track",
            "start": 0.0,
            "end": round(float(duration), 2) if duration else 300.0,
        }]


# Métriques candidates pour la détection du temps fort. Le worship est
# massivement en 4/4 ; le 3/4 existe (valses, hymnes anciens) et rien d'autre
# n'apparaît assez souvent pour valoir le risque d'une fausse détection.
_METRIQUES_CANDIDATES = (4, 3)

# Avantage donné au 4/4 à score comparable.
#
# Un 4/4 dont un temps sur deux est marqué obtient un score de 3/4 presque
# aussi bon : la structure binaire se laisse lire en ternaire dès qu'on décale
# la phase. À égalité, le 4/4 est le pari de très loin le plus sûr sur ce
# répertoire. La marge est volontairement faible — une valse franche la
# dépasse largement.
_PREFERENCE_QUATRE_TEMPS = 1.08


def detect_beatgrid(wav_path: Path) -> dict:
    """Detecte la grille rythmique : temps, temps forts, tempo, metrique.

    Retourne `{bpm, time_signature, beats, downbeats, source}`. Les temps sont
    en secondes depuis le debut du morceau.

    Le BPM retourne est celui de la grille livree — mediane des intervalles
    entre temps — et non l'estimation globale de `beat_track`. Les deux
    divergent de quelques dixiemes, et c'est la grille qui sert a quantifier :
    afficher un tempo qu'elle ne verifie pas serait un mensonge commode.

    Ne leve jamais. Un chant sans grille reste jouable, il perd seulement la
    quantification — c'est exactement le repli prevu par le mode « immediat ».
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call("detect_beatgrid", {"wav_path": str(wav_path)})

    import librosa
    import numpy as np

    log.info("Detection de la grille rythmique de %s...", wav_path)

    vide = {"bpm": 0.0, "time_signature": 4, "beats": [], "downbeats": [], "source": "auto"}

    try:
        y, sr = librosa.load(str(wav_path), sr=22050, mono=True)

        force = librosa.onset.onset_strength(y=y, sr=sr)
        _, beat_frames = librosa.beat.beat_track(onset_envelope=force, sr=sr)
        beats = librosa.frames_to_time(beat_frames, sr=sr)

        if len(beats) < 2:
            log.warning("Grille rythmique indetectable (%d temps)", len(beats))
            return vide

        bpm = _tempo_de_la_grille(np.diff(beats))

        metrique, phase = _detect_downbeat_phase(force, beat_frames)
        downbeats = beats[phase::metrique]

        log.info(
            "Grille : %.1f BPM, %d/4, %d temps, %d temps forts",
            bpm, metrique, len(beats), len(downbeats),
        )
        return {
            "bpm": round(bpm, 2),
            "time_signature": metrique,
            "beats": [round(float(t), 4) for t in beats],
            "downbeats": [round(float(t), 4) for t in downbeats],
            "source": "auto",
        }

    except Exception:
        log.exception("Erreur lors de la detection de la grille")
        return vide


def _tempo_de_la_grille(intervalles) -> float:
    """Deduit le BPM des ecarts entre temps, sans se laisser piper.

    Deux ecueils, et un remede pour chacun.

    La **quantification en trames** d'abord : librosa place les temps sur des
    trames de 512 echantillons, soit 23 ms a 22 050 Hz. A 120 BPM un temps dure
    21,5 trames, donc les ecarts alternent entre 21 et 22 — dont la mediane
    vaut 22, soit 117 BPM. Une erreur de 2,5 BPM sur un metronome parfait. La
    moyenne, elle, retombe sur 21,5 : c'est elle qu'on veut.

    Les **temps manques ou dedoubles** ensuite : un seul ecart double suffit a
    tirer une moyenne, la ou une mediane n'aurait pas bronche. D'ou l'ordre
    retenu — la mediane sert de reference pour ecarter les intrus, la moyenne
    fait la precision sur ce qui reste.
    """
    import numpy as np

    reference = float(np.median(intervalles))
    if reference <= 0:
        return 0.0

    reguliers = intervalles[np.abs(intervalles - reference) <= 0.25 * reference]
    moyen = float(reguliers.mean()) if len(reguliers) else reference
    return 60.0 / moyen


def _detect_downbeat_phase(force, beat_frames) -> tuple[int, int]:
    """Choisit la metrique et la phase du premier temps fort.

    Le principe : un temps fort porte plus d'energie d'attaque que les autres.
    Pour chaque metrique candidate et chaque phase possible, on compare
    l'energie moyenne des temps ainsi designes a celle de tous les temps. Le
    meilleur rapport gagne.

    Retourne `(metrique, phase)` — la phase etant l'indice, dans la liste des
    temps, du premier temps fort.
    """
    import numpy as np

    energie = np.asarray(force)[np.asarray(beat_frames)]
    moyenne = float(energie.mean())
    if moyenne <= 0:
        return 4, 0

    meilleur = (4, 0, -1.0)
    for metrique in _METRIQUES_CANDIDATES:
        if len(energie) < metrique * 2:
            continue
        for phase in range(metrique):
            score = float(energie[phase::metrique].mean()) / moyenne
            if metrique == 4:
                score *= _PREFERENCE_QUATRE_TEMPS
            if score > meilleur[2]:
                meilleur = (metrique, phase, score)

    return meilleur[0], meilleur[1]


def detect_chords(stem_paths: Sequence[Path], beats: Sequence[float]) -> dict:
    """Détecte une grille d'accords majeur/mineur sur la somme des stems donnés.

    **Exploration (Lot D, `docs/transcription.md`) — pas encore branché au
    pipeline d'import.** Prototype testable isolément, pensé pour servir de
    filet de sécurité à la basse sur les stems inexploitables (voir
    `bass_notes_from_chords` dans `transcriber.py`), pas seulement pour
    l'affichage prévu par le Lot D d'origine.

    `stem_paths` : typiquement `piano + guitar + other + bass`, sommés avant
    l'analyse — un accord se lit sur l'harmonie complète, pas sur un seul
    stem. `beats` : la grille rythmique (`detect_beatgrid`), au moins deux
    temps ; le chroma s'agrège **entre deux temps**, jamais par trames fixes,
    parce qu'un accord change sur un temps et presque jamais entre deux.

    Corrélation contre les 24 gabarits majeur/mineur de Krumhansl-Kessler déjà
    utilisés par `_detect_key` (même profils, mêmes noms de note), puis
    lissage par `librosa.sequence.viterbi_discriminative` avec un fort biais
    d'auto-transition — sans lui, les accords papillonnent d'un temps à
    l'autre.

    Retourne `{"chords": [[début, fin, label], ...]}`, intervalles fusionnés
    quand deux temps consécutifs portent le même accord. `label` vaut par
    exemple `"C"` ou `"Am"`. Ne lève jamais.

    Rend un accord partout où la grille passe, y compris là où le groupe s'est
    tu : le chroma est normalisé par trame et ne dit rien du niveau sonore.
    C'est à l'appelant de décider où ces accords doivent s'entendre — voir
    `detect_stem_activity`, que le filet de sécurité utilise pour ne pas jouer
    de basse là où le bassiste n'en jouait pas.

    Honnêteté, comme le reste de ce module : viser 70-80% de justesse
    majeur/mineur est l'état de l'art d'une approche sans réseau dédié,
    insuffisant pour être cru aveuglément — voir `docs/transcription.md`.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call(
            "detect_chords",
            {"stem_paths": [str(p) for p in stem_paths], "beats": list(beats)},
        )

    import librosa
    import numpy as np

    vide: dict = {"chords": []}

    if len(beats) < 2:
        log.info("Grille trop courte pour détecter des accords (%d temps)", len(beats))
        return vide

    try:
        y_sum = None
        for chemin in stem_paths:
            y, sr = librosa.load(str(chemin), sr=22050, mono=True)
            if y_sum is None:
                y_sum = y
            else:
                longueur = min(len(y_sum), len(y))
                y_sum = y_sum[:longueur] + y[:longueur]

        if y_sum is None or y_sum.size == 0:
            return vide

        chroma = librosa.feature.chroma_cens(y=y_sum, sr=sr)
        temps_trames = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr)

        # Un vecteur chroma moyen par intervalle entre deux temps.
        vecteurs = []
        for debut, fin in itertools.pairwise(beats):
            masque = (temps_trames >= debut) & (temps_trames < fin)
            if masque.any():
                vecteurs.append(chroma[:, masque].mean(axis=1))
            else:
                trame = int(np.argmin(np.abs(temps_trames - debut)))
                vecteurs.append(chroma[:, trame])

        gabarits = _gabarits_accords(np)
        probabilites = _probabilites_accords(np.stack(vecteurs, axis=1), gabarits, np)

        transition = _transition_forte_auto(len(gabarits), np)
        etats = librosa.sequence.viterbi_discriminative(probabilites, transition)

        labels = [_LABELS_ACCORDS[e] for e in etats]
        chords = _fusionner_intervalles(labels, list(beats))

        log.info("Accords : %d intervalles détectés", len(chords))
        return {"chords": chords}

    except Exception:
        log.exception("Détection des accords impossible")
        return vide


#: Noms des 24 gabarits, dans l'ordre où `_gabarits_accords` les construit :
#: douze majeurs (C..B) puis douze mineurs (Cm..Bm).
_LABELS_ACCORDS = [n for n in _NOTE_NAMES] + [f"{n}m" for n in _NOTE_NAMES]

#: Sous combien de décibels, rapporté au 90ᵉ centile du stem lui-même, un
#: intervalle compte comme muet. Mesuré sur deux chants réels : les intervalles
#: où le bassiste joue tiennent entre 0 et -10 dB, ceux où il se tait tombent
#: entre -33 et -77 dB. Le fossé fait quarante décibels de large, ce qui est
#: exactement pourquoi ce seuil-ci peut se poser alors que celui de la
#: détection automatique (voir `forcer_filet_accords`) ne le pouvait pas :
#: -20 dB est au milieu du vide, pas au bord d'une frontière.
_SILENCE_STEM_DB = -20.0


def detect_stem_activity(stem_path: Path, beats: Sequence[float]) -> dict:
    """Les intervalles où ce stem joue vraiment, mesurés sur son propre niveau.

    Retourne `{"active": [[début, fin], ...]}`, intervalles contigus fusionnés,
    bornés par les temps de `beats`. Ne lève jamais : un stem illisible rend
    une liste vide, ce que l'appelant doit lire comme « on ne sait pas », pas
    comme « il ne joue nulle part » — d'où le contrat de
    `bass_notes_from_chords`, qui ne filtre rien quand on ne lui donne rien.

    Sert au filet de sécurité de la basse : `detect_chords` rend un accord sur
    toute la longueur du chant, y compris l'intro où seuls le piano et la voix
    sonnent, et jouer la fondamentale là où le bassiste ne jouait pas
    s'entend immédiatement. Le stem de basse répond à cette question-là mieux
    qu'aucun indicateur dérivé : mesuré sur *Way Maker* et *Holy Forever*, ses
    intervalles joués et ses silences sont séparés par quarante décibels.

    Le seuil est relatif au stem lui-même (`_SILENCE_STEM_DB` sous son 90ᵉ
    centile), jamais absolu : un chant capté doucement ne doit pas passer pour
    muet d'un bout à l'autre.
    """
    from .core import engine

    if engine.should_delegate():
        return engine.call(
            "detect_stem_activity",
            {"stem_path": str(stem_path), "beats": list(beats)},
        )

    import librosa
    import numpy as np

    vide: dict = {"active": []}

    if len(beats) < 2:
        return vide

    try:
        y, sr = librosa.load(str(stem_path), sr=22050, mono=True)
        if y.size == 0:
            return vide

        niveaux = []
        for debut, fin in itertools.pairwise(beats):
            segment = y[int(debut * sr):int(fin * sr)]
            niveaux.append(float(np.sqrt(np.mean(segment ** 2))) if segment.size else 0.0)

        etalon = max(float(np.percentile(niveaux, 90)), 1e-12)
        plancher = etalon * 10 ** (_SILENCE_STEM_DB / 20)
        joue = [niveau >= plancher for niveau in niveaux]

        active: list[list[float]] = []
        for i, actif in enumerate(joue):
            if not actif:
                continue
            if active and active[-1][1] == beats[i]:
                active[-1][1] = beats[i + 1]
            else:
                active.append([beats[i], beats[i + 1]])

        arrondis = [[round(d, 4), round(f, 4)] for d, f in active]
        log.info(
            "%s : %d intervalles joués sur %d",
            stem_path.name, len(arrondis), len(joue),
        )
        return {"active": arrondis}

    except Exception:
        log.exception("Mesure d'activité impossible pour %s", stem_path)
        return vide


def _gabarits_accords(np):
    """Les 24 rotations majeur/mineur du profil de Krumhansl-Kessler, en
    lignes — même profils que `_detect_key`, pour ne pas juger la tonalité et
    les accords sur deux échelles différentes."""
    major = np.array(_MAJOR_PROFILE)
    minor = np.array(_MINOR_PROFILE)
    return np.stack(
        [np.roll(major, i) for i in range(12)] + [np.roll(minor, i) for i in range(12)]
    )


def _probabilites_accords(chroma_vecteurs, gabarits, np):
    """Corrélation gabarit×trame normalisée en pseudo-probabilités par colonne
    (softmax), format qu'exige `viterbi_discriminative` : chaque colonne doit
    sommer à 1 sur les états."""
    normes = chroma_vecteurs / (np.linalg.norm(chroma_vecteurs, axis=0, keepdims=True) + 1e-8)
    gabarits_normes = gabarits / (np.linalg.norm(gabarits, axis=1, keepdims=True) + 1e-8)
    correlation = gabarits_normes @ normes  # (24, n_intervalles)

    # Facteur 40, choisi empiriquement sur un motif de synthèse de deux
    # accords tenus (C puis G, C puis Am) : à 8, les probabilités restent trop
    # plates (le meilleur gabarit ne l'emporte que d'un facteur ~1,4 sur le
    # suivant) pour franchir le biais d'auto-transition de
    # `_transition_forte_auto`, et le motif entier ressort sur un seul accord.
    # À 40, les deux accords sont retrouvés. Non re-testé sur un chant réel.
    exp = np.exp((correlation - correlation.max(axis=0, keepdims=True)) * 40)
    return exp / exp.sum(axis=0, keepdims=True)


def _transition_forte_auto(n_etats: int, np):
    """Matrice de transition à fort biais d'auto-transition : un accord qui
    reste en place est bien plus probable qu'un changement, à chaque temps."""
    hors_diagonale = 0.02 / (n_etats - 1)
    transition = np.full((n_etats, n_etats), hors_diagonale)
    np.fill_diagonal(transition, 0.98)
    return transition


def _fusionner_intervalles(labels: list[str], beats: list[float]) -> list[list]:
    """Fusionne les temps consécutifs qui portent le même accord en un seul
    intervalle `[début, fin, label]`."""
    if not labels:
        return []
    intervalles = []
    debut = beats[0]
    courant = labels[0]
    for i in range(1, len(labels)):
        if labels[i] != courant:
            intervalles.append([round(debut, 4), round(beats[i], 4), courant])
            debut = beats[i]
            courant = labels[i]
    intervalles.append([round(debut, 4), round(beats[-1], 4), courant])
    return intervalles


def analyze(wav_path: Path) -> dict:
    """Analyse un fichier WAV et retourne les metadonnees audio."""
    from .core import engine

    if engine.should_delegate():
        return engine.call("analyze", {"wav_path": str(wav_path)})

    import librosa

    log.info("Analyse audio de %s...", wav_path)

    try:
        y, sr = librosa.load(str(wav_path), sr=None, mono=True)
        duration = librosa.get_duration(y=y, sr=sr)
        log.info("Duree : %.1f s", duration)

        tempo, _ = librosa.beat.beat_track(y=y, sr=sr)
        bpm = float(tempo) if not hasattr(tempo, '__len__') else float(tempo[0])
        log.info("BPM : %.1f", bpm)

        key = _detect_key(y, sr)
        log.info("Tonalite : %s", key)

        return {
            "bpm": round(bpm, 1),
            "key": key,
            "duration": round(duration, 2),
        }
    except Exception:
        log.exception("Erreur critique lors de l'analyse (fichier potentiellement invalide)")
        # Fallback gracieux
        duration = 0.0
        try:
            duration = librosa.get_duration(path=str(wav_path))
        except Exception:
            log.warning("Durée illisible pour %s", wav_path.name, exc_info=True)
        return {
            "bpm": 0.0,
            "key": "-",
            "duration": round(duration, 2),
        }
