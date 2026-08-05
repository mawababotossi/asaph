"""Parcours complet : import → séparation → analyse → lecture → suppression.

C'est le test qui répond à la seule question qui compte avant la refonte :
« est-ce que l'application, prise dans son ensemble, fonctionne encore ? »

Il traverse le vrai serveur, la vraie base SQLite sur disque, la vraie tâche de
fond, la vraie analyse librosa et le vrai transcodage ffmpeg. Seule la
séparation IA est simulée (voir conftest).
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from asaph.repositories.job_repo import MAX_ATTEMPTS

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


def _traiter_le_job(
    client: TestClient, separer: Callable[..., int], job_id: str
) -> dict:
    """Fait tourner l'ouvrier jusqu'à ce que le job aboutisse, et le retourne.

    Plusieurs tours parce qu'un job qui échoue retourne en file : depuis le
    Lot 6, une panne passagère donne droit à trois tentatives avant l'abandon.
    Un test qui n'en ferait qu'une observerait un job « en attente » et
    conclurait à tort qu'il ne s'est rien passé.
    """
    for _ in range(MAX_ATTEMPTS + 1):
        separer(1)
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in {"done", "error", "cancelled"}:
            return job
    pytest.fail(f"Le job n'a pas abouti après {MAX_ATTEMPTS} tentatives : {job}")


# ---------------------------------------------------------------------------
# Le parcours nominal
# ---------------------------------------------------------------------------


def test_import_analyse_lecture_suppression(
    client: TestClient,
    audio_file: Path,
    asaph_home: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    # -- 1. Import ----------------------------------------------------------
    imported = _import_song(client, audio_file, title="Amazing Grace")
    song_id = imported["song_id"]

    # L'import ne sépare plus rien lui-même : il empile. Le chant est en file,
    # pas en cours — c'est ce découplage qui rend l'import survivable.
    en_file = client.get("/api/jobs").json()
    assert [j["id"] for j in en_file] == [imported["job_id"]]
    assert en_file[0]["status"] == "queued"

    job = _traiter_le_job(client, separer, imported["job_id"])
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
    # La grille rythmique est posée à l'import, dans la fenêtre où l'original
    # est encore sur le disque. Sur cinq secondes de bruit rose elle n'a aucun
    # sens musical — ce qui compte ici, c'est qu'elle existe et soit cohérente.
    grille = song["beatgrid"]
    assert grille is not None, "la grille rythmique devrait être détectée à l'import"
    assert grille["source"] == "auto"
    assert grille["time_signature"] in (3, 4)
    assert set(grille["downbeats"]) <= set(grille["beats"])

    # -- 3. Les fichiers sont bien sur le disque ----------------------------
    song_dir = asaph_home / "stems" / song_id
    assert song_dir.is_dir()
    for stem in EXPECTED_STEMS:
        # L'import laisse l'Opus et la forme d'onde, rien d'autre : ce sont les
        # deux seuls fichiers dont la lecture a besoin.
        assert (song_dir / f"{stem}.opus").exists(), f"{stem}.opus manquant"
        assert (song_dir / f"{stem}_peaks_800.json").exists(), f"peaks de {stem} manquants"
        assert not (song_dir / f"{stem}.wav").exists(), f"{stem}.wav aurait dû être purgé"
    # L'original est supprimé après analyse (~130 Mo économisés par chant).
    assert not (song_dir / "original.wav").exists()

    # -- 4. Les stems sont servis dans les deux codecs ----------------------
    for stem in sorted(EXPECTED_STEMS):
        for codec in ("opus", "ogg"):
            response = client.get(f"/api/songs/{song_id}/stems/{stem}.{codec}")
            assert response.status_code == 200, f"{stem}.{codec} : {response.text}"
            assert response.headers["content-type"] == "audio/ogg"
            assert len(response.content) > 500, f"{stem}.{codec} est vide"
            assert (song_dir / f"{stem}.{codec}").exists(), "l'encodage devrait être caché sur disque"

    # -- 5. Les peaks de forme d'onde, y compris sans WAV -------------------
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
    client: TestClient,
    audio_file: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    imported = _import_song(client, audio_file)
    _traiter_le_job(client, separer, imported["job_id"])

    response = client.get(f"/api/songs/{imported['song_id']}/stems/trompette.ogg")

    assert response.status_code == 404


def test_un_echec_de_separation_marque_le_chant_en_erreur(
    client: TestClient,
    audio_file: Path,
    separer: Callable[..., int],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Le pire scénario du samedi soir : la séparation plante en cours de route."""
    from asaph import stem_separator

    def _explode(*_args: object, **_kwargs: object) -> list[str]:
        raise RuntimeError("GPU indisponible")

    monkeypatch.setattr(stem_separator, "separate", _explode)

    imported = _import_song(client, audio_file)
    job = _traiter_le_job(client, separer, imported["job_id"])

    assert job["status"] == "error"
    # Trois tentatives avant l'abandon : une panne passagère ne doit pas coûter
    # l'import, une panne franche ne doit pas boucler indéfiniment.
    assert job["attempts"] == MAX_ATTEMPTS

    song = client.get(f"/api/songs/{imported['song_id']}").json()
    assert song["status"] == "error"
    # Le chant reste visible : l'utilisateur doit pouvoir constater l'échec et
    # relancer, pas voir sa bibliothèque amputée en silence.
    assert len(client.get("/api/songs").json()) == 1


def test_deux_imports_successifs_coexistent(
    client: TestClient,
    audio_file: Path,
    autre_audio_file: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    first = _import_song(client, audio_file, title="Premier")
    _traiter_le_job(client, separer, first["job_id"])
    second = _import_song(client, autre_audio_file, title="Second")
    _traiter_le_job(client, separer, second["job_id"])

    titles = {song["title"] for song in client.get("/api/songs").json()}
    assert titles == {"Premier", "Second"}
    assert fake_separation() == 2


# ---------------------------------------------------------------------------
# La file d'attente
# ---------------------------------------------------------------------------


def test_reimporter_le_meme_fichier_ne_separe_pas_deux_fois(
    client: TestClient,
    audio_file: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    """Huit minutes de GPU sont un prix trop élevé pour un double-clic."""
    premier = _import_song(client, audio_file, title="Grand Dieu")
    _traiter_le_job(client, separer, premier["job_id"])

    with audio_file.open("rb") as handle:
        response = client.post(
            "/api/songs/import",
            files={"file": (audio_file.name, handle, "audio/wav")},
            data={"title": "Grand Dieu (encore)"},
        )

    corps = response.json()
    assert corps["duplicate"] is True
    assert corps["song_id"] == premier["song_id"]
    assert corps["job_id"] is None
    assert corps["title"] == "Grand Dieu", "le chant déjà là doit être nommé"

    # Ni second chant, ni second job, ni seconde séparation.
    assert len(client.get("/api/songs").json()) == 1
    assert client.get("/api/jobs").json() == []
    assert fake_separation() == 1


def test_cinq_imports_sont_traites_l_un_apres_l_autre(
    client: TestClient,
    fichiers_audio: Callable[[int], list[Path]],
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    """La file sérialise : cinq imports d'un coup ne lancent pas cinq modèles."""
    fichiers = fichiers_audio(5)
    jobs = [_import_song(client, f, title=f"Chant {i}") for i, f in enumerate(fichiers)]

    file = client.get("/api/jobs").json()
    assert len(file) == 5
    # L'ordre de service est celui de l'arrivée : c'est ce qui rend la position
    # affichée dans la file crédible.
    assert [j["id"] for j in file] == [j["job_id"] for j in jobs]
    assert all(j["status"] == "queued" for j in file)

    separer(5)

    assert client.get("/api/jobs").json() == [], "la file devrait être vide"
    assert fake_separation() == 5
    titres = {s["title"] for s in client.get("/api/songs").json()}
    assert titres == {f"Chant {i}" for i in range(5)}


def test_annuler_un_import_en_attente_le_retire_de_la_file(
    client: TestClient,
    audio_file: Path,
    autre_audio_file: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
    asaph_home: Path,
) -> None:
    garde = _import_song(client, audio_file, title="À garder")
    annule = _import_song(client, autre_audio_file, title="À annuler")

    reponse = client.delete(f"/api/jobs/{annule['job_id']}")
    assert reponse.status_code == 200
    assert reponse.json() == {"cancelled": True, "was": "queued"}

    # Le chant à moitié créé disparaît avec son job : un import annulé ne
    # laisse rien derrière lui, pas même une ligne « en cours d'import ».
    assert [j["id"] for j in client.get("/api/jobs").json()] == [garde["job_id"]]
    assert client.get(f"/api/songs/{annule['song_id']}").status_code == 404
    assert list((asaph_home / "incoming").glob("*")) == [
        asaph_home / "incoming" / f"{garde['song_id']}.wav"
    ]

    separer(1)
    assert fake_separation() == 1, "seul le chant conservé a été séparé"


def test_un_import_interrompu_est_repris_au_demarrage(
    client: TestClient,
    audio_file: Path,
    fake_separation: Callable[[], int],
    separer: Callable[..., int],
) -> None:
    """Le scénario du samedi soir : la machine s'éteint pendant la séparation.

    On le reproduit en marquant le job « en cours » avec un battement de cœur
    vieux de deux minutes — exactement ce que laisse derrière lui un serveur
    tué net.
    """
    import asyncio
    from datetime import datetime, timedelta, timezone

    from asaph.db.connection import get_db
    from asaph.repositories.job_repo import JobRepository

    imported = _import_song(client, audio_file, title="Interrompu")
    vieux = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat()

    async def _simuler_une_mort_brutale() -> None:
        async with get_db() as db:
            await db.execute(
                "UPDATE jobs SET status = 'processing', heartbeat_at = ?, attempts = 1"
                " WHERE id = ?",
                (vieux, imported["job_id"]),
            )
            await db.commit()

    asyncio.run(_simuler_une_mort_brutale())

    # La reprise est ce que fait le serveur à son démarrage, et l'ouvrier à
    # chaque tour à vide.
    async def _reprendre() -> tuple[list[str], list[str]]:
        async with get_db() as db:
            return await JobRepository(db).recover_stale()

    repris, abandonnes = asyncio.run(_reprendre())
    assert repris == [imported["job_id"]]
    assert abandonnes == []

    job = _traiter_le_job(client, separer, imported["job_id"])
    assert job["status"] == "done"
    assert job["attempts"] == 2, "la reprise compte comme une seconde tentative"
    assert client.get(f"/api/songs/{imported['song_id']}").json()["status"] == "ready"
