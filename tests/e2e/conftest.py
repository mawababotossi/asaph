"""Fixtures des tests de bout en bout.

Ces tests montent l'application réelle, lifespan compris (migrations,
sauvegarde, réconciliation). Deux garde-fous rendent l'opération sûre :

1. ``ASAPH_DATA_DIR`` pointe sur un répertoire temporaire — la bibliothèque
   réelle de l'utilisateur n'est jamais touchée ;
2. la séparation de stems est remplacée par un faux : pas de GPU, pas de
   modèle de 2 Go, pas de huit minutes d'attente en CI.

Tout le reste est authentique : routes, base SQLite sur disque, tâche de fond,
analyse librosa, transcodage ffmpeg.
"""

from __future__ import annotations

import shutil
import subprocess
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from asaph.config import get_settings

pytestmark = pytest.mark.e2e


def _ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


requires_ffmpeg = pytest.mark.skipif(
    not _ffmpeg_available(), reason="ffmpeg est requis pour les tests e2e"
)


def _separation_engine_available() -> bool:
    from asaph.core.capabilities import has_inprocess_engine

    return has_inprocess_engine()


# Depuis le Lot 1, la pile d'analyse (`librosa`) est un extra optionnel, et la
# route d'import refuse de travailler sans elle. Un dépôt installé en
# `pip install -e ".[dev]"` doit donc *sauter* ces tests, pas les voir échouer
# sur un 503 parfaitement légitime. La CI, elle, installe `[dev,separation]`.
requires_separation_engine = pytest.mark.skipif(
    not _separation_engine_available(),
    reason='moteur de séparation absent (pip install -e ".[dev,separation]")',
)


@pytest.fixture
def asaph_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """Isole complètement les données de l'application dans un tmp_path.

    ``get_settings`` est mis en cache par ``lru_cache`` : on le vide avant et
    après, sinon la configuration temporaire fuiterait vers les autres tests.
    """
    data_dir = tmp_path / "asaph-data"
    monkeypatch.setenv("ASAPH_DATA_DIR", str(data_dir))
    # L'ouvrier de séparation ne doit pas partir en sous-processus ici : il y
    # ferait une *vraie* séparation, la simulation de `fake_separation` ne
    # valant que dans ce processus-ci. Les tests le font tourner eux-mêmes, via
    # la fixture `separer`.
    monkeypatch.setenv("ASAPH_WORKER_AUTOSTART", "0")
    get_settings.cache_clear()

    settings = get_settings()
    assert settings.data_dir == data_dir, "l'isolation du répertoire de données a échoué"

    # Le lifespan appelle `migrate_legacy_data_dir`, qui DÉPLACE l'ancien
    # répertoire s'il existe. On refuse de démarrer si c'est le cas : un test ne
    # doit jamais déplacer des données réelles.
    assert not settings.legacy_data_dir.exists(), (
        f"{settings.legacy_data_dir} existe : le lifespan le déplacerait. "
        "Migrez-le manuellement avant de lancer les tests e2e."
    )

    yield data_dir

    get_settings.cache_clear()


@pytest.fixture
def audio_file(tmp_path: Path) -> Path:
    """Un WAV de 5 s généré par ffmpeg — aucun binaire versionné dans le dépôt.

    Du bruit rose plutôt qu'une sinusoïde pure : librosa a besoin de contenu
    spectral pour que MFCC, chroma et détection de tempo produisent un résultat
    plutôt qu'un cas dégénéré.
    """
    return _bruit_rose(tmp_path / "chant-test.wav")


@pytest.fixture
def fake_separation(monkeypatch: pytest.MonkeyPatch) -> Callable[[], int]:
    """Remplace la séparation IA par une copie du fichier source.

    Reproduit fidèlement le contrat de `stem_separator.separate` :
    ``original.wav`` plus un ``{stem}.wav`` par stem, et la liste des noms en
    valeur de retour. La progression est notifiée pour exercer le pont
    thread → boucle asyncio de `_update_job_progress`.

    Retourne un compteur d'appels, pour vérifier qu'on ne sépare pas deux fois.
    """
    from asaph import stem_separator

    calls = {"n": 0}
    stem_names = ["vocals", "drums", "bass", "guitar", "piano", "other"]

    def _fake_separate(
        input_path: Path,
        output_dir: Path,
        model_name: str | None = None,
        on_progress: Callable[[float], None] | None = None,
        **_kwargs: object,
    ) -> list[str]:
        calls["n"] += 1
        output_dir.mkdir(parents=True, exist_ok=True)

        if on_progress:
            on_progress(0.1)

        shutil.copy2(input_path, output_dir / "original.wav")
        for index, name in enumerate(stem_names):
            shutil.copy2(input_path, output_dir / f"{name}.wav")
            if on_progress:
                on_progress(0.1 + 0.9 * (index + 1) / len(stem_names))

        return stem_names

    # Patché au point de définition : `song_service` importe `separate` dans le
    # corps de `process_song`, donc au moment de l'appel — c'est bien l'attribut
    # du module `stem_separator` qui sera résolu.
    monkeypatch.setattr(stem_separator, "separate", _fake_separate)
    return lambda: calls["n"]


def _bruit_rose(path: Path, *, graine: int = 0) -> Path:
    """Écrit cinq secondes de bruit rose. La graine change l'empreinte du fichier."""
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi",
            "-i", f"anoisesrc=duration=5:color=pink:amplitude=0.4:seed={graine}",
            "-ac", "2", "-ar", "44100",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    assert path.stat().st_size > 0
    return path


@pytest.fixture
def autre_audio_file(tmp_path: Path) -> Path:
    """Un second WAV, différent du premier.

    Nécessaire depuis que l'import déduplique par empreinte : réimporter deux
    fois le même fichier ne crée plus deux chants, ce qui est précisément le
    but — mais rend inutilisable un test qui comptait là-dessus.
    """
    return _bruit_rose(tmp_path / "autre-chant.wav", graine=1)


@pytest.fixture
def fichiers_audio(tmp_path: Path) -> Callable[[int], list[Path]]:
    """Fabrique N fichiers audio distincts, pour les tests d'import par lot."""

    def _fabriquer(combien: int) -> list[Path]:
        return [
            _bruit_rose(tmp_path / f"lot-{i}.wav", graine=100 + i) for i in range(combien)
        ]

    return _fabriquer


@pytest.fixture
def separer() -> Callable[..., int]:
    """Fait tourner l'ouvrier de séparation dans ce processus, à la demande.

    Le serveur n'en démarre pas ici (voir `asaph_home`) : c'est le test qui
    décide quand la file avance. Deux bénéfices — la séparation simulée
    s'applique, et le test n'attend jamais un ouvrier au lieu d'un résultat.

    `asyncio.run` ouvre sa propre boucle et ses propres connexions sur le même
    fichier SQLite : exactement la situation de production, deux acteurs autour
    d'une base partagée.
    """
    import asyncio

    from asaph.worker import run

    async def _boucle(jobs: int, timeout: float) -> int:
        # Borne de sécurité : `run` attendrait indéfiniment une file qui ne se
        # remplit jamais. Un test qui échoue doit le dire, pas se figer.
        return await asyncio.wait_for(run(max_jobs=jobs, idle_poll=0.01), timeout)

    def _travailler(jobs: int = 1, timeout: float = 120.0) -> int:
        return asyncio.run(_boucle(jobs, timeout))

    return _travailler


@pytest.fixture
def client(asaph_home: Path) -> Iterator[TestClient]:
    """Client HTTP sur l'application réelle, lifespan inclus.

    Le context manager est indispensable ici, contrairement aux tests
    d'intégration : il exécute les migrations et maintient une boucle asyncio
    vivante entre les requêtes, sans quoi la tâche de fond d'import serait
    annulée dès la fin du POST.
    """
    from asaph.server import app

    with TestClient(app) as test_client:
        yield test_client
