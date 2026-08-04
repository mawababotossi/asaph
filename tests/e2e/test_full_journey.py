"""Parcours complet : import → séparation → analyse → lecture → suppression.

C'est le test qui répond à la seule question qui compte avant la refonte :
« est-ce que l'application, prise dans son ensemble, fonctionne encore ? »

Il traverse le vrai serveur, la vraie base SQLite sur disque, la vraie tâche de
fond, la vraie analyse librosa et le vrai transcodage ffmpeg. Seule la
séparation IA est simulée (voir conftest).
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Callable

import pytest
from fastapi.testclient import TestClient

from .conftest import requires_ffmpeg, requires_separation_engine

# `requires_separation_engine` s'applique à tout le module : même le test de
# refus d'extension passe par la route d'import, qui exige désormais le moteur.
pytestmark = [
    pytest.mark.e2e,
    pytest.mark.slow,
    requires_ffmpeg,
    requires_separation_engine,
]

EXPECTED_STEMS = {"vocals", "drums", "bass", "guitar", "piano", "other"}


def _import_song(client: TestClient, audio_file: Path, title: str = "Chant de test") -> dict:
    """Poste le fichier et retourne la réponse d'import (song_id + job_id)."""
    with audio_file.open("rb") as handle:
        response = client.post(
            "/api/songs/import",
            files={"file": (audio_file.name, handle, "audio/wav")},
            data={"title": title, "artist": "Test"},
        )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["song_id"] and payload["job_id"]
    return payload


def _wait_for_job(client: TestClient, job_id: str, timeout: float = 90.0) -> dict:
    """Attend la fin du job. Échoue avec le détail du job en cas de dépassement."""
    deadline = time.monotonic() + timeout
    job: dict = {}
    while time.monotonic() < deadline:
        response = client.get(f"/api/jobs/{job_id}")
        assert response.status_code == 200, response.text
        job = response.json()
        if job["status"] in {"done", "error"}:
            return job
        time.sleep(0.2)
    pytest.fail(f"Le job n'a pas abouti en {timeout} s. Dernier état : {job}")


# ---------------------------------------------------------------------------
# Le parcours nominal
# ---------------------------------------------------------------------------


def test_import_analyse_lecture_suppression(
    client: TestClient,
    audio_file: Path,
    asaph_home: Path,
    fake_separation: Callable[[], int],
) -> None:
    # -- 1. Import ----------------------------------------------------------
    imported = _import_song(client, audio_file, title="Amazing Grace")
    song_id = imported["song_id"]

    job = _wait_for_job(client, imported["job_id"])
    assert job["status"] == "done", f"séparation en échec : {job.get('error')}"
    assert job["progress"] == pytest.approx(1.0)
    assert fake_separation() == 1, "la séparation a été lancée plus d'une fois"

    # -- 2. Le chant apparaît dans la bibliothèque, analysé ------------------
    listing = client.get("/api/songs")
    assert listing.status_code == 200
    songs = listing.json()
    assert len(songs) == 1

    song = songs[0]
    assert song["id"] == song_id
    assert song["title"] == "Amazing Grace"
    assert song["status"] == "ready"
    assert set(song["stems"]) == EXPECTED_STEMS
    # L'analyse librosa a réellement tourné sur les 5 s de bruit rose.
    assert song["duration"] == pytest.approx(5.0, abs=0.5)
    assert song["key"], "la tonalité devrait être détectée"
    assert song["bpm"] is not None
    assert len(song["sections"]) >= 1, "au moins une section devrait être détectée"

    # -- 3. Les fichiers sont bien sur le disque ----------------------------
    song_dir = asaph_home / "stems" / song_id
    assert song_dir.is_dir()
    for stem in EXPECTED_STEMS:
        assert (song_dir / f"{stem}.wav").exists(), f"{stem}.wav manquant"
    # L'original est supprimé après analyse (~130 Mo économisés par chant).
    assert not (song_dir / "original.wav").exists()

    # -- 4. Les stems sont servis, transcodés à la volée --------------------
    for stem in sorted(EXPECTED_STEMS):
        response = client.get(f"/api/songs/{song_id}/stems/{stem}.ogg")
        assert response.status_code == 200, f"{stem}.ogg : {response.text}"
        assert response.headers["content-type"] == "audio/ogg"
        assert len(response.content) > 1000, f"{stem}.ogg est vide"
        assert (song_dir / f"{stem}.ogg").exists(), "le OGG devrait être caché sur disque"

    # -- 5. Les peaks de forme d'onde --------------------------------------
    peaks = client.get(f"/api/songs/{song_id}/stems/drums.json?samples=200")
    assert peaks.status_code == 200
    values = peaks.json()
    assert len(values) == 200
    assert max(values) > 0, "la forme d'onde ne devrait pas être plate"

    # -- 6. Le détail du chant ---------------------------------------------
    detail = client.get(f"/api/songs/{song_id}")
    assert detail.status_code == 200
    assert detail.json()["id"] == song_id

    # -- 7. Suppression : base ET disque ------------------------------------
    deleted = client.delete(f"/api/songs/{song_id}")
    assert deleted.status_code == 200, deleted.text

    assert client.get("/api/songs").json() == []
    assert client.get(f"/api/songs/{song_id}").status_code == 404
    assert not song_dir.exists(), "le répertoire de stems survit à la suppression"


# ---------------------------------------------------------------------------
# Chemins d'erreur
# ---------------------------------------------------------------------------


def test_import_refuse_une_extension_non_audio(client: TestClient, tmp_path: Path) -> None:
    intrus = tmp_path / "malware.exe"
    intrus.write_bytes(b"MZ\x90\x00")

    with intrus.open("rb") as handle:
        response = client.post(
            "/api/songs/import",
            files={"file": (intrus.name, handle, "application/octet-stream")},
        )

    assert response.status_code == 400
    assert "non autorisée" in response.json()["detail"]
    assert client.get("/api/songs").json() == []


def test_un_stem_inexistant_renvoie_404(
    client: TestClient, audio_file: Path, fake_separation: Callable[[], int]
) -> None:
    imported = _import_song(client, audio_file)
    _wait_for_job(client, imported["job_id"])

    response = client.get(f"/api/songs/{imported['song_id']}/stems/trompette.ogg")

    assert response.status_code == 404


def test_un_echec_de_separation_marque_le_chant_en_erreur(
    client: TestClient, audio_file: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Le pire scénario du samedi soir : la séparation plante en cours de route."""
    from asaph import stem_separator

    def _explode(*_args: object, **_kwargs: object) -> list[str]:
        raise RuntimeError("GPU indisponible")

    monkeypatch.setattr(stem_separator, "separate", _explode)

    imported = _import_song(client, audio_file)
    job = _wait_for_job(client, imported["job_id"])

    assert job["status"] == "error"

    song = client.get(f"/api/songs/{imported['song_id']}").json()
    assert song["status"] == "error"
    # Le chant reste visible : l'utilisateur doit pouvoir constater l'échec et
    # relancer, pas voir sa bibliothèque amputée en silence.
    assert len(client.get("/api/songs").json()) == 1


def test_deux_imports_successifs_coexistent(
    client: TestClient,
    audio_file: Path,
    fake_separation: Callable[[], int],
) -> None:
    first = _import_song(client, audio_file, title="Premier")
    _wait_for_job(client, first["job_id"])
    second = _import_song(client, audio_file, title="Second")
    _wait_for_job(client, second["job_id"])

    titles = {song["title"] for song in client.get("/api/songs").json()}
    assert titles == {"Premier", "Second"}
    assert fake_separation() == 2
