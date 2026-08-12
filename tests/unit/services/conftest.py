"""Fixtures pour les tests de services.

Fournit des mocks pour les opérations I/O lourdes :
- Séparation stems (évite chargement modèles 2GB)
- Analyse audio (évite librosa CPU-intensif)
- ffmpeg (subprocess)
"""

from __future__ import annotations

from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import Mock

import aiosqlite
import pytest


@pytest.fixture
def mock_stem_separator(monkeypatch):
    """Mock pour asaph.stem_separator.separate().

    Simule la séparation de stems sans charger les modèles AI (2GB+).
    Crée des fichiers WAV factices dans output_dir.
    """
    def fake_separate(
        input_path: Path,
        output_dir: Path,
        model_name: str | None = None,
        shifts: int = 0,
        overlap: float = 0.25,
        start_time: float | None = None,
        duration: float | None = None,
        on_progress: Callable[[float], None] | None = None,
        should_stop: Callable[[], bool] | None = None,
    ) -> list[str]:
        """Fake stem separation qui crée des fichiers factices."""
        output_dir.mkdir(parents=True, exist_ok=True)

        # Simuler progression
        if on_progress:
            on_progress(0.0)
            on_progress(0.5)

        # Créer fichiers factices pour chaque stem
        stems = ["vocals", "drums", "bass", "guitar", "piano", "other"]
        for stem in stems:
            stem_path = output_dir / f"{stem}.wav"
            stem_path.write_text(f"fake {stem} audio data")

        # Créer original.wav
        (output_dir / "original.wav").write_text("fake original audio")

        if on_progress:
            on_progress(1.0)

        return stems

    # Le point de définition suffit : depuis le Lot 1, `song_service` importe
    # `separate` dans le corps de `process_song`, donc au moment de l'appel.
    # C'est l'attribut du module qui est résolu à cet instant, et non une
    # référence figée à l'import. Importer `asaph.stem_separator` ici ne coûte
    # rien : le module ne charge plus `torch`.
    monkeypatch.setattr("asaph.stem_separator.separate", fake_separate)
    return fake_separate


@pytest.fixture
def mock_audio_analyzer(monkeypatch):
    """Mock pour asaph.audio_analyzer.

    Simule l'analyse audio sans utiliser librosa (CPU-intensif).
    Retourne des métadonnées factices cohérentes.
    """
    def fake_analyze(wav_path: Path) -> dict:
        """Fake audio analysis retournant métadonnées fixes."""
        return {
            "bpm": 120.0,
            "key": "C",
            "duration": 180.5,
        }

    def fake_detect_sections(wav_path: Path) -> list[dict]:
        """Fake section detection retournant sections prédéfinies."""
        return [
            {
                "id": "s1",
                "label": "Intro",
                "start": 0.0,
                "end": 30.0,
                "type": "auto",
            },
            {
                "id": "s2",
                "label": "Verse",
                "start": 30.0,
                "end": 90.0,
                "type": "auto",
            },
            {
                "id": "s3",
                "label": "Chorus",
                "start": 90.0,
                "end": 150.0,
                "type": "auto",
            },
            {
                "id": "s4",
                "label": "Outro",
                "start": 150.0,
                "end": 180.5,
                "type": "auto",
            },
        ]

    # Même raison que pour `mock_stem_separator` : les consommateurs importent
    # ces fonctions au moment de l'appel, le point de définition suffit donc.
    monkeypatch.setattr("asaph.audio_analyzer.analyze", fake_analyze)
    monkeypatch.setattr("asaph.audio_analyzer.detect_sections", fake_detect_sections)

    return {
        "analyze": fake_analyze,
        "detect_sections": fake_detect_sections,
    }


@pytest.fixture
def mock_ffmpeg(monkeypatch):
    """Mock pour subprocess.run() utilisé par ffmpeg.

    Simule les appels ffmpeg sans exécution réelle.
    Utile pour tester transcode et export services.
    """
    mock = Mock()
    mock.returncode = 0
    mock.stdout = ""
    mock.stderr = ""

    def fake_run(*args, **kwargs):
        """Fake subprocess.run qui réussit toujours."""
        # Simuler création fichier output si détecté dans args
        if args and len(args) > 0:
            cmd = args[0]
            if isinstance(cmd, list):
                # Chercher fichier output (dernier argument souvent)
                for arg in cmd:
                    if isinstance(arg, (str, Path)) and str(arg).endswith(('.wav', '.ogg', '.mp3')):
                        output_path = Path(arg)
                        if not output_path.exists():
                            output_path.parent.mkdir(parents=True, exist_ok=True)
                            output_path.write_text("fake audio")
        return mock

    monkeypatch.setattr("subprocess.run", fake_run)
    return mock


@pytest.fixture
def sample_audio_file(tmp_path: Path) -> Path:
    """Crée un fichier audio WAV factice pour les tests.

    Returns:
        Path vers un fichier sample.wav temporaire
    """
    audio_file = tmp_path / "sample.wav"
    audio_file.write_text("RIFF fake WAV file")
    return audio_file


@pytest.fixture
def sample_mp3_file(tmp_path: Path) -> Path:
    """Crée un fichier MP3 factice pour les tests.

    Returns:
        Path vers un fichier sample.mp3 temporaire
    """
    mp3_file = tmp_path / "sample.mp3"
    mp3_file.write_text("fake MP3 data")
    return mp3_file


@pytest.fixture(autouse=True)
def mock_settings_in_services(settings_override, monkeypatch):
    """Mock automatique de get_settings() dans tous les tests de services.

    Utilise settings_override avec chemins temporaires au lieu des settings réels.
    """
    monkeypatch.setattr("asaph.services.song_service.get_settings", lambda: settings_override)
    monkeypatch.setattr(
        "asaph.services.transcription_service.get_settings", lambda: settings_override
    )
    return settings_override


@pytest.fixture(autouse=True)
def db_in_services(db_connection: aiosqlite.Connection, monkeypatch) -> aiosqlite.Connection:
    """Branche `song_service.get_db()` sur la base in-memory du test.

    `process_song` gère son propre cycle de vie DB : il appelle `get_db()`, qui
    ouvre la base *sur disque* désignée par la configuration. Les assertions,
    elles, interrogent le repository branché sur une base in-memory — deux
    bases différentes, donc des tests qui ne voyaient jamais les écritures du
    service. C'est ce qui les faisait échouer sur « statut resté à importing ».

    Ce couplage est une vraie limite de conception : le Lot 6 (worker) devra
    faire remonter la connexion en paramètre plutôt que de la fabriquer.
    """

    @asynccontextmanager
    async def _get_db():
        # Surtout ne pas fermer la connexion : elle appartient à la fixture,
        # et un `:memory:` fermé perd toutes ses données.
        yield db_connection

    monkeypatch.setattr("asaph.services.song_service.get_db", _get_db)
    # Même raison, et une conséquence plus fâcheuse encore si on l'oublie : la
    # transcription est appelée depuis l'import, et sa connexion non détournée
    # écrirait dans la bibliothèque réelle de la personne qui lance les tests.
    monkeypatch.setattr("asaph.services.transcription_service.get_db", _get_db)
    return db_connection
