"""Santé du serveur, et pré-vol du culte.

Deux routes, deux destinataires.

``/api/health`` sert au lanceur, pas à l'interface : c'est elle qui permet de
distinguer « le port 8000 est occupé par une autre instance d'Asaph » de « le
port 8000 est occupé par le serveur de développement de quelqu'un d'autre », et
de savoir quand le serveur est réellement prêt à recevoir le navigateur. Elle
doit rester la route la moins coûteuse de l'application : aucun accès à la
base, aucune lecture de disque.

``/api/preflight`` répond à une question posée samedi soir : *est-ce que ça
tiendra demain matin ?* Elle ne traite que la part de la question dont le
serveur est seul juge — ce qu'il y a réellement sur le disque, et combien il
reste de place. Le navigateur, lui, sait des choses que le serveur ignore : sa
sortie audio, son cache OPFS, sa batterie. Le pré-vol complet est l'assemblage
des deux, et il se fait côté client.

Le point important est que cette route regarde **le disque**, pas la base. Un
chant peut être marqué ``ready`` depuis six mois et avoir perdu un fichier dans
une copie de sauvegarde ratée : la base ne le sait pas, et le navigateur ne le
saura qu'au moment de charger le chant — c'est-à-dire dimanche à 10 h 32.
"""

from __future__ import annotations

import asyncio
import os
import shutil
from pathlib import Path

import aiosqlite
from fastapi import APIRouter, Depends

from .. import __version__
from ..config import Settings, get_settings
from ..core.launcher import HEALTH_MARKER
from ..db.connection import db_dependency
from ..repositories.song_repo import SongRepository

router = APIRouter(prefix="/api", tags=["system"])

#: Extensions sous lesquelles un stem peut légitimement se trouver.
#:
#: L'ordre n'a pas d'importance : la question posée est « ce stem est-il
#: servable ? », et il l'est dès qu'une seule de ces formes existe — le
#: transcodage à la volée sait fabriquer les autres à partir du WAV, et
#: l'inverse n'a pas besoin d'être vrai.
FORMES_DE_STEM = ("opus", "ogg", "wav")


@router.get("/health")
async def health() -> dict:
    """Signature minimale permettant d'identifier une instance d'Asaph."""
    return {"app": HEALTH_MARKER, "version": __version__, "pid": os.getpid()}


@router.get("/preflight")
async def preflight(db: aiosqlite.Connection = Depends(db_dependency)) -> dict:
    """État du disque et intégrité des chants, vus du serveur.

    Le parcours du disque part dans un fil d'exécution séparé : quelques
    centaines d'appels à ``stat`` sur une bibliothèque de cinquante chants ne
    justifient pas de bloquer la boucle d'évènements, qui a une WebSocket de
    télécommande à servir pendant ce temps.
    """
    settings = get_settings()
    chants = await SongRepository(db).list_all()
    resume = [(c.id, c.title, c.status.value, list(c.stems)) for c in chants]

    inventaire = await asyncio.get_running_loop().run_in_executor(
        None, _inventorier, settings, resume
    )

    return {
        "version": __version__,
        "disque": _disque(settings.data_dir),
        "chants": inventaire,
    }


# ---------------------------------------------------------------------------


def _disque(chemin: Path) -> dict:
    """Place restante sur le volume qui porte les données.

    Le répertoire peut ne pas exister encore — première exécution, données
    déplacées à la main — auquel cas on remonte jusqu'au premier parent réel.
    Un volume qu'on n'arrive pas à interroger rend ``None`` plutôt que zéro :
    « je ne sais pas » et « il ne reste rien » n'appellent pas la même réaction,
    et afficher la seconde à la place de la première serait un mensonge.
    """
    sonde = chemin
    while not sonde.exists() and sonde != sonde.parent:
        sonde = sonde.parent

    try:
        usage = shutil.disk_usage(sonde)
    except OSError:
        return {"libre": None, "total": None, "chemin": str(chemin)}

    return {"libre": usage.free, "total": usage.total, "chemin": str(chemin)}


def _inventorier(
    settings: Settings, chants: list[tuple[str, str, str, list[str]]]
) -> list[dict]:
    """Pour chaque chant, ce que la base annonce et ce que le disque contient.

    ``manquants`` est la seule information que rien d'autre ne produit : les
    stems annoncés par la base dont aucun fichier n'existe. Un chant sans stems
    annoncés — un import en cours — n'a rien de manquant, il n'a rien du tout,
    et c'est son statut qui le dit.
    """
    return [
        {
            "id": song_id,
            "titre": titre,
            "statut": statut,
            "stems": stems,
            "manquants": [
                nom
                for nom in stems
                if not _stem_present(settings.stems_dir / song_id, nom)
            ],
        }
        for song_id, titre, statut, stems in chants
    ]


def _stem_present(dossier: Path, nom: str) -> bool:
    return any((dossier / f"{nom}.{forme}").is_file() for forme in FORMES_DE_STEM)
