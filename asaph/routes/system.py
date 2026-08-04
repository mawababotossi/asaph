"""Route de santé du serveur.

Sert au lanceur, pas à l'interface : c'est elle qui permet de distinguer « le
port 8000 est occupé par une autre instance d'Asaph » de « le port 8000 est
occupé par le serveur de développement de quelqu'un d'autre », et de savoir
quand le serveur est réellement prêt à recevoir le navigateur.

Elle doit rester la route la moins coûteuse de l'application : aucun accès à
la base, aucune lecture de disque.
"""

from __future__ import annotations

import os

from fastapi import APIRouter

from .. import __version__
from ..core.launcher import HEALTH_MARKER

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
async def health() -> dict:
    """Signature minimale permettant d'identifier une instance d'Asaph."""
    return {"app": HEALTH_MARKER, "version": __version__, "pid": os.getpid()}
