"""Le carnet d'un pack de stems : ce qu'on accepte, et ce qu'on refuse.

Ces tests portent tous sur `lire`, jamais sur `construire` — l'un tourne sur le
poste le plus nu, l'autre demande `librosa` et un GPU. C'est aussi le partage
des risques : `construire` échoue bruyamment sur la machine de calcul, où
quelqu'un regarde ; `lire` reçoit un fichier venu d'ailleurs, et doit survivre à
tout ce qu'on lui donne.
"""

from __future__ import annotations

import json

from asaph.core import sidecar
from asaph.models import TranscriptionKind


def _carnet(**remplacements) -> bytes:
    """Un carnet complet et valide, dont on abîme une pièce à la demande."""
    charge = {
        "version": sidecar.VERSION,
        "analyse": {
            "duration": 210.0,
            "bpm": 72.5,
            "key": "G",
            "sections": [
                {"id": "s1", "label": "Couplet", "start": 0.0, "end": 30.0},
            ],
            "beatgrid": {
                "bpm": 72.5,
                "time_signature": 4,
                "beats": [0.0, 0.83, 1.66],
                "downbeats": [0.0],
            },
        },
        "transcriptions": {
            "drums": {"data": {"hits": [[0.0, "kick", 1.0]]}, "confidence": 0.62},
            "bass": {"data": {"notes": [[0.0, 0.5, 40, 0.9]]}, "confidence": None},
        },
    }
    charge.update(remplacements)
    return json.dumps(charge).encode("utf-8")


# --- Le cas nominal -----------------------------------------------------------

def test_un_carnet_complet_se_lit_en_objets_du_domaine() -> None:
    lu = sidecar.lire(_carnet())
    assert lu is not None

    analyse = lu["analyse"]
    assert analyse["bpm"] == 72.5
    assert analyse["key"] == "G"
    assert [s.label for s in analyse["sections"]] == ["Couplet"]
    assert analyse["beatgrid"].downbeats == [0.0]

    assert set(lu["transcriptions"]) == {TranscriptionKind.drums, TranscriptionKind.bass}
    assert lu["transcriptions"][TranscriptionKind.drums]["confidence"] == 0.62


def test_la_duree_du_carnet_nest_pas_reprise() -> None:
    """La seule mesure dont dépend la jouabilité se relit sur les fichiers.

    `probe_duration` la donne pour rien et sur les WAV qu'on vient d'écrire ;
    l'accepter du carnet ferait dépendre le chant de la parole d'un tiers sans
    rien économiser.
    """
    assert "duration" not in sidecar.lire(_carnet())["analyse"]


def test_une_grille_du_carnet_reste_une_grille_detectee() -> None:
    """`source` vient de nous : seule une correction humaine vaut `manual`.

    Sinon un carnet pourrait se déclarer corrigé à la main et se rendre
    indéboulonnable par une redétection.
    """
    charge = json.loads(_carnet())
    charge["analyse"]["beatgrid"]["source"] = "manual"
    lu = sidecar.lire(json.dumps(charge).encode())
    assert lu["analyse"]["beatgrid"].source == "auto"


# --- Ce qu'on refuse en bloc --------------------------------------------------

def test_un_carnet_illisible_ne_leve_pas() -> None:
    assert sidecar.lire(b"{ceci n'est pas du json") is None
    assert sidecar.lire(b"\xff\xfe\x00binaire") is None
    assert sidecar.lire(b'"une chaine"') is None


def test_une_version_inconnue_est_refusee_dans_les_deux_sens() -> None:
    """Y compris plus récente : un format qu'on ne connaît pas se recalcule.

    Le lire de travers donnerait une grille fausse, et une grille fausse
    s'entend — contrairement à une grille absente.
    """
    assert sidecar.lire(_carnet(version=sidecar.VERSION + 1)) is None
    assert sidecar.lire(_carnet(version=0)) is None
    assert sidecar.lire(_carnet(version="1")) is None


def test_un_carnet_sans_rien_dexploitable_vaut_absence() -> None:
    assert sidecar.lire(_carnet(analyse={}, transcriptions={})) is None


# --- Ce qu'on rattrape pièce par pièce ----------------------------------------

def test_une_grille_fausse_nemporte_pas_les_sections() -> None:
    charge = json.loads(_carnet())
    charge["analyse"]["beatgrid"] = {"beats": "pas une liste"}
    lu = sidecar.lire(json.dumps(charge).encode())

    assert lu["analyse"].get("beatgrid") is None
    assert [s.label for s in lu["analyse"]["sections"]] == ["Couplet"]
    assert lu["analyse"]["bpm"] == 72.5


def test_des_sections_fausses_nemportent_pas_la_grille() -> None:
    charge = json.loads(_carnet())
    charge["analyse"]["sections"] = [{"label": "sans identifiant"}]
    lu = sidecar.lire(json.dumps(charge).encode())

    assert lu["analyse"].get("sections") is None or lu["analyse"]["sections"] == []
    assert lu["analyse"]["beatgrid"].bpm == 72.5


def test_une_transcription_vide_ou_inconnue_est_ecartee() -> None:
    charge = json.loads(_carnet())
    charge["transcriptions"] = {
        "drums": {"data": {}},                      # rien à rejouer
        "bass": {"data": {"notes": [[0.0, 0.5, 40, 0.9]]}},  # confiance absente
        "melody": {"data": {"notes": []}},          # nature pas encore produite
        "chords": "pas un objet",
    }
    lu = sidecar.lire(json.dumps(charge).encode())

    assert set(lu["transcriptions"]) == {TranscriptionKind.bass}
    # Confiance absente n'est pas confiance nulle : c'est « pas mesurable »,
    # l'état du filet d'accords.
    assert lu["transcriptions"][TranscriptionKind.bass]["confidence"] is None


def test_un_carnet_sans_analyse_garde_ses_transcriptions() -> None:
    lu = sidecar.lire(_carnet(analyse="pas un objet"))
    assert lu["analyse"] == {}
    assert set(lu["transcriptions"]) == {TranscriptionKind.drums, TranscriptionKind.bass}
