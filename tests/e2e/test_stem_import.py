"""Parcours complet d'un pack de stems : archive → file → chant jouable.

Ce module se distingue de `test_full_journey` sur un point qui est toute la
raison d'être de la fonctionnalité : **il ne demande pas le moteur de
séparation**. Un poste sans GPU, sans `torch` et sans modèle de deux gigaoctets
doit pouvoir importer un pack de multitracks — c'est le cas d'usage d'une
équipe qui n'a pas les moyens des tracks du commerce et se rabat sur les packs
distribués gratuitement.

Seul ffmpeg est requis, et il est déjà une dépendance de base.
"""

from __future__ import annotations

import json
import zipfile
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from asaph.repositories.job_repo import MAX_ATTEMPTS

from .conftest import _bruit_rose, requires_ffmpeg

pytestmark = [pytest.mark.e2e, pytest.mark.slow, requires_ffmpeg]


#: Un pack tel qu'on le télécharge : des pistes par micro, et du guidage.
PACK_TYPE = [
    "01 Click.wav",
    "02 Guide.wav",
    "03 Kick In.wav",
    "04 Snare Top.wav",
    "07 Bass DI.wav",
    "08 Acoustic Gtr.wav",
    "11 Keys Pad.wav",
    "14 Lead Vox.wav",
    "15 BGV 1.wav",
]


def _pistes(tmp_path: Path, noms: list[str]) -> list[Path]:
    """Fabrique un WAV distinct par nom demandé."""
    dossier = tmp_path / "pack"
    dossier.mkdir(exist_ok=True)
    return [
        _bruit_rose(dossier / nom, graine=200 + i) for i, nom in enumerate(noms)
    ]


def _archive(tmp_path: Path, noms: list[str], *, sous_dossier: str = "") -> Path:
    """Emballe un pack dans un ZIP, éventuellement sous un dossier interne."""
    chemin = tmp_path / "pack.zip"
    with zipfile.ZipFile(chemin, "w", zipfile.ZIP_DEFLATED) as zf:
        for piste in _pistes(tmp_path, noms):
            zf.write(piste, f"{sous_dossier}{piste.name}")
    return chemin


def _poster(client: TestClient, archive: Path, titre: str = "Pack de test") -> dict:
    with archive.open("rb") as handle:
        reponse = client.post(
            "/api/songs/import-stems",
            files={"files": (archive.name, handle, "application/zip")},
            data={"title": titre, "artist": "Équipe"},
        )
    assert reponse.status_code == 200, reponse.text
    return reponse.json()


def _traiter(client: TestClient, separer: Callable[..., int], job_id: str) -> dict:
    """Fait tourner l'ouvrier jusqu'à ce que le job aboutisse."""
    for _ in range(MAX_ATTEMPTS + 1):
        separer(1)
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in {"done", "error", "cancelled"}:
            return job
    pytest.fail(f"Le job n'a pas abouti : {job}")


# ---------------------------------------------------------------------------
# Le parcours nominal
# ---------------------------------------------------------------------------


def test_pack_importe_sans_moteur_de_separation(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Neuf pistes entrent, cinq stems jouables sortent, sans rien séparer."""
    importe = _poster(client, _archive(tmp_path, PACK_TYPE), titre="Cantique")
    assert importe["job_id"] and not importe["duplicate"]

    job = _traiter(client, separer, importe["job_id"])
    assert job["status"] == "done", job

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert chant["status"] == "ready"
    assert chant["title"] == "Cantique"

    # Les neuf pistes se sont rangées dans cinq bacs ; le click et le guide
    # n'en font pas partie — un métronome n'a rien à faire dans le mix.
    assert set(chant["stems"]) == {"vocals", "drums", "bass", "guitar", "piano"}

    # La durée ne dépend pas de librosa : elle vient de ffprobe, toujours là.
    assert chant["duration"] == pytest.approx(5.0, abs=0.5)


def test_la_route_naccepte_pas_le_moteur_comme_condition(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """La promesse de la fonctionnalité, épinglée.

    Moteur absent : `/songs/import` refuse — c'est son droit, il n'a rien pour
    séparer. `/songs/import-stems` accepte, parce qu'il n'a justement rien à
    séparer. Si ce test tombe, la fonctionnalité a perdu sa raison d'être.
    """
    import asaph.routes.songs as routes_songs

    monkeypatch.setattr(routes_songs, "has_separation_engine", lambda: False)

    piste = _pistes(tmp_path, ["Kick.wav"])[0]
    with piste.open("rb") as handle:
        refus = client.post(
            "/api/songs/import",
            files={"file": (piste.name, handle, "audio/wav")},
        )
    assert refus.status_code == 503, refus.text

    assert _poster(client, _archive(tmp_path, ["Kick.wav", "Bass DI.wav"]))["job_id"]


def test_les_stems_produites_sont_servies_et_lisibles(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Un stem importé se télécharge comme un stem séparé : même contrat."""
    importe = _poster(client, _archive(tmp_path, PACK_TYPE))
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    reponse = client.get(f"/api/songs/{importe['song_id']}/stems/drums.opus")
    assert reponse.status_code == 200, reponse.text
    assert len(reponse.content) > 0


def test_un_mixage_de_reference_nentre_pas_dans_les_stems(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Régression trouvée sur un vrai pack, vérifiée de bout en bout.

    Presque tout pack distribue un mix complet à côté des pistes. S'il entrait
    dans un bac, la somme compterait chaque instrument deux fois et le mixeur
    deviendrait inopérant — un symptôme qui ne désigne pas sa cause.
    """
    pack = ["Kick.wav", "Bass DI.wav", "Lead Vox.wav", "mix.wav", "MixDown.wav"]
    importe = _poster(client, _archive(tmp_path, pack))
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert set(chant["stems"]) == {"drums", "bass", "vocals"}


@pytest.mark.parametrize(
    "content_type",
    ["application/zip", "application/octet-stream", "application/x-zip-compressed"],
)
def test_archive_acceptee_quel_que_soit_le_type_declare(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    content_type: str,
) -> None:
    """Régression trouvée en lançant l'app pour de vrai.

    Les tests précédents passaient tous par `TestClient`, qui déclare
    poliment `application/zip`. Les vrais clients — curl, plusieurs
    navigateurs sous Linux, la plupart des bibliothèques HTTP — envoient
    `application/octet-stream`, et l'archive était refusée. Le type déclaré
    par l'expéditeur ne prouve rien ; l'ouverture par `zipfile`, si.
    """
    archive = _archive(tmp_path, ["Kick.wav", "Bass DI.wav"])
    with archive.open("rb") as handle:
        reponse = client.post(
            "/api/songs/import-stems",
            files={"files": (archive.name, handle, content_type)},
            data={"title": f"Type {content_type}"},
        )
    assert reponse.status_code == 200, reponse.text
    assert reponse.json()["job_id"]


def test_pistes_en_vrac_sans_archive(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Poster les fichiers un à un doit valoir poster l'archive."""
    pistes = _pistes(tmp_path, ["Kick.wav", "Bass DI.wav", "Lead Vox.wav"])
    handles = [p.open("rb") for p in pistes]
    try:
        reponse = client.post(
            "/api/songs/import-stems",
            files=[("files", (p.name, h, "audio/wav")) for p, h in zip(pistes, handles)],
            data={"title": "En vrac"},
        )
    finally:
        for h in handles:
            h.close()

    assert reponse.status_code == 200, reponse.text
    importe = reponse.json()
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert set(chant["stems"]) == {"drums", "bass", "vocals"}


def test_archive_avec_sous_dossier(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Les packs téléchargés rangent souvent les pistes dans un dossier."""
    archive = _archive(tmp_path, ["Kick.wav", "Bass.wav"], sous_dossier="Way/Stems/")
    importe = _poster(client, archive)
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert set(chant["stems"]) == {"drums", "bass"}


# ---------------------------------------------------------------------------
# Ce qui doit être refusé, et ce qui ne doit pas se répéter
# ---------------------------------------------------------------------------


def test_le_meme_pack_nest_pas_importe_deux_fois(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    archive = _archive(tmp_path, PACK_TYPE)
    premier = _poster(client, archive)
    assert _traiter(client, separer, premier["job_id"])["status"] == "done"

    second = _poster(client, archive)
    assert second["duplicate"] is True
    assert second["song_id"] == premier["song_id"]
    assert second["job_id"] is None


def test_archive_sans_piste_audio(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Un ZIP de partitions PDF n'est pas un pack de stems."""
    chemin = tmp_path / "pack.zip"
    with zipfile.ZipFile(chemin, "w") as zf:
        zf.writestr("partition.pdf", b"%PDF-1.4 pas de l'audio")
        zf.writestr("lisezmoi.txt", b"notes")

    importe = _poster(client, chemin)
    job = _traiter(client, separer, importe["job_id"])
    assert job["status"] == "error"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert chant["status"] == "error"


def test_archive_entierement_de_guidage(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Click + guide seuls : il ne resterait rien à jouer une fois écartés."""
    importe = _poster(client, _archive(tmp_path, ["Click.wav", "Guide.wav"]))
    assert _traiter(client, separer, importe["job_id"])["status"] == "error"


def test_le_carnet_dispense_le_poste_de_toute_detection(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Un pack séparé ailleurs arrive analysé et transcrit — sans `librosa` ici.

    C'est la raison d'être du carnet (`core.sidecar`) : le poste qui a le plus
    besoin de l'import de pack est celui qui n'a pas l'extra `[separation]`, et
    qui obtenait donc un chant jouable mais aveugle. On coupe ici les deux voies
    de calcul local pour que le test échoue si l'import se remet à détecter.
    """
    import asaph.services.stem_import as service

    def _interdit(*args, **kwargs):
        pytest.fail("le carnet devait dispenser de toute détection locale")

    monkeypatch.setattr(service, "transcrire_batterie", _interdit)
    monkeypatch.setattr(service, "transcrire_basse", _interdit)

    carnet = {
        "version": 1,
        "analyse": {
            "bpm": 68.0,
            "key": "D",
            "sections": [
                {"id": "s1", "label": "Couplet", "start": 0.0, "end": 2.5},
                {"id": "s2", "label": "Refrain", "start": 2.5, "end": 5.0},
            ],
            "beatgrid": {
                "bpm": 68.0, "time_signature": 4,
                "beats": [0.0, 0.88, 1.76], "downbeats": [0.0],
            },
        },
        "transcriptions": {
            "drums": {"data": {"hits": [[0.0, "kick", 1.0]]}, "confidence": 0.7},
            "bass": {"data": {"notes": [[0.0, 0.5, 40, 0.9]]}, "confidence": None},
        },
    }

    chemin = tmp_path / "avec-carnet.zip"
    with zipfile.ZipFile(chemin, "w", zipfile.ZIP_DEFLATED) as zf:
        for piste in _pistes(tmp_path, ["03 Kick In.wav", "07 Bass DI.wav"]):
            zf.write(piste, piste.name)
        zf.writestr("asaph.json", json.dumps(carnet))

    importe = _poster(client, chemin, titre="Depuis Colab")
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert chant["status"] == "ready"
    assert chant["bpm"] == 68.0
    assert chant["key"] == "D"
    assert [s["label"] for s in chant["sections"]] == ["Couplet", "Refrain"]
    assert chant["beatgrid"]["downbeats"] == [0.0]

    # La durée reste mesurée ici, sur les fichiers qu'on vient d'écrire.
    assert chant["duration"] == pytest.approx(5.0, abs=0.5)

    for nature, attendu in (("drums", 1), ("bass", 1)):
        transcription = client.get(
            f"/api/songs/{importe['song_id']}/transcriptions/{nature}"
        )
        assert transcription.status_code == 200, transcription.text
        charge = transcription.json()
        assert charge["source"] == "auto"
        assert len(charge["data"]["hits" if nature == "drums" else "notes"]) == attendu


def test_un_carnet_illisible_ne_coute_pas_limport(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Les pistes sont là, c'est elles qu'on est venu chercher."""
    chemin = tmp_path / "carnet-casse.zip"
    with zipfile.ZipFile(chemin, "w", zipfile.ZIP_DEFLATED) as zf:
        for piste in _pistes(tmp_path, ["03 Kick In.wav", "07 Bass DI.wav"]):
            zf.write(piste, piste.name)
        zf.writestr("asaph.json", "{ceci n'est pas du json")

    importe = _poster(client, chemin)
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert chant["status"] == "ready"
    assert set(chant["stems"]) == {"drums", "bass"}


def test_le_carnet_nentre_pas_dans_les_stems(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """`asaph.json` n'a pas d'extension audio : il ne doit pas devenir un bac."""
    chemin = tmp_path / "carnet.zip"
    with zipfile.ZipFile(chemin, "w", zipfile.ZIP_DEFLATED) as zf:
        for piste in _pistes(tmp_path, ["03 Kick In.wav"]):
            zf.write(piste, piste.name)
        zf.writestr("asaph.json", json.dumps({"version": 1, "analyse": {"bpm": 90.0}}))

    importe = _poster(client, chemin)
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert set(chant["stems"]) == {"drums"}
    assert chant["bpm"] == 90.0


def test_une_entree_qui_remonte_larborescence_nechappe_pas(
    client: TestClient,
    tmp_path: Path,
    asaph_home: Path,
    separer: Callable[..., int],
) -> None:
    """Zip slip : le nom d'entrée vient de l'archive, jamais le chemin d'écriture."""
    piste = _pistes(tmp_path, ["Kick.wav"])[0]
    chemin = tmp_path / "piege.zip"
    with zipfile.ZipFile(chemin, "w") as zf:
        zf.write(piste, "../../../../evade-kick.wav")
        zf.write(piste, "Bass DI.wav")

    temoin = asaph_home.parent / "evade-kick.wav"
    importe = _poster(client, chemin)
    assert _traiter(client, separer, importe["job_id"])["status"] == "done"

    assert not temoin.exists(), "une entrée d'archive a écrit hors du répertoire cible"
    # La piste piégée reste classée normalement : seul son chemin est ignoré.
    chant = client.get(f"/api/songs/{importe['song_id']}").json()
    assert set(chant["stems"]) == {"drums", "bass"}
