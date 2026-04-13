"""Analyse audio : detection BPM, tonalite et duree."""

from __future__ import annotations

import logging
from pathlib import Path

import librosa
import numpy as np

log = logging.getLogger(__name__)

# Templates de profils chroma pour la detection de tonalite
# Profil majeur et mineur de Krumhansl-Kessler
_MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
_MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def _detect_key(y: np.ndarray, sr: int) -> str:
    """Detecte la tonalite d'un signal audio via correlation avec les profils chroma."""
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
    chroma_mean = chroma.mean(axis=1)

    # Normaliser
    chroma_mean = chroma_mean / (chroma_mean.max() + 1e-8)

    best_corr = -1.0
    best_key = "C"

    for shift in range(12):
        # Profil majeur
        rolled_major = np.roll(_MAJOR_PROFILE, shift)
        corr_major = np.corrcoef(chroma_mean, rolled_major)[0, 1]
        if corr_major > best_corr:
            best_corr = corr_major
            best_key = f"{_NOTE_NAMES[shift]}"

        # Profil mineur
        rolled_minor = np.roll(_MINOR_PROFILE, shift)
        corr_minor = np.corrcoef(chroma_mean, rolled_minor)[0, 1]
        if corr_minor > best_corr:
            best_corr = corr_minor
            best_key = f"{_NOTE_NAMES[shift]}m"

    return best_key


def detect_sections(wav_path: Path) -> list[dict]:
    """Detecte les sections d'un morceau via segmentation agglomerative."""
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
            log.warning("Segmentation echouee, fallback decoupage uniforme")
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

        # Construire les sections
        sections = []
        labels = "ABCDEFGHIJKLMNOP"
        for i in range(len(bound_times) - 1):
            start = bound_times[i]
            end = bound_times[i + 1]
            sections.append({
                "id": f"section_{i}",
                "label": f"Section {labels[i % len(labels)]}",
                "start": round(float(start), 2),
                "end": round(float(end), 2),
            })

        log.info("Sections detectees : %d", len(sections))
        return sections
    
    except Exception as e:
        log.error("Erreur critique lors de la detection des sections: %s", e)
        # Fallback minimal
        duration = 0.0
        try:
            duration = librosa.get_duration(path=str(wav_path))
        except:
            pass
        return [{
            "id": "section_0",
            "label": "Full Track",
            "start": 0.0,
            "end": round(float(duration), 2) if duration else 300.0,
        }]


def analyze(wav_path: Path) -> dict:
    """Analyse un fichier WAV et retourne les metadonnees audio."""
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
    except Exception as e:
        log.error("Erreur critique lors de l'analyse (fichier potentiellement invalide) : %s", e)
        # Fallback gracieux
        duration = 0.0
        try:
            duration = librosa.get_duration(path=str(wav_path))
        except:
            pass
        return {
            "bpm": 0.0,
            "key": "-",
            "duration": round(duration, 2),
        }

def extract_peaks(wav_path: Path, samples: int = 1000) -> list[float]:
    """Extrait un tableau de peaks (max amplitude) pour affichage statique (WaveSurfer/Canvas)."""
    log.info("Extraction des peaks (%d samples) pour %s", samples, wav_path.name)
    try:
        y, sr = librosa.load(str(wav_path), sr=22050, mono=True)
        if len(y) == 0:
            return [0.0] * samples
        frames = np.array_split(y, samples)
        peaks = [float(np.max(np.abs(f))) if len(f) > 0 else 0.0 for f in frames]
        # Normalisation optionnelle, mais librosa sort deja entre -1 et 1
        return peaks
    except Exception as e:
        log.error("Erreur lors de l'extraction des peaks : %s", e)
        return [0.0] * samples
