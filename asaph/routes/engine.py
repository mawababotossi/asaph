"""Routes du moteur de séparation optionnel.

L'interface a besoin de savoir trois choses : le moteur est-il là, comment
l'installer, et où en est l'installation. La dernière question impose un flux :
télécharger 2,5 Go prend de longues minutes, et une barre figée fait fermer la
fenêtre.

SSE plutôt que WebSocket, conformément à l'ADR-05 : la communication est à sens
unique, et un flux HTTP ordinaire traverse tout ce qui pourrait se trouver
entre le navigateur et le serveur.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..config import get_settings
from ..core import capabilities, engine

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/engine", tags=["engine"])

# Une installation à la fois : deux `pip install` concurrents dans le même
# environnement le laisseraient dans un état imprévisible.
_installation = asyncio.Lock()

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    # Neutralise la mise en tampon d'un éventuel proxy, qui retiendrait les
    # événements jusqu'à la fin et annulerait tout l'intérêt du flux.
    "X-Accel-Buffering": "no",
}


@router.get("")
async def engine_status() -> dict:
    """État du moteur, tel que l'interface l'affiche au démarrage."""
    settings = get_settings()
    etat = capabilities.describe(settings)
    etat["installing"] = _installation.locked()
    # Sans interpréteur hôte, le bouton « Installer » ne peut rien faire : mieux
    # vaut que l'interface le sache avant de le proposer.
    etat["can_install"] = engine.find_host_python() is not None
    return etat


@router.post("/install")
async def install_engine(request: Request) -> StreamingResponse:
    """Installe le moteur, en diffusant sa progression en SSE."""
    if _installation.locked():
        raise HTTPException(status_code=409, detail="Une installation est déjà en cours.")

    async def flux() -> AsyncIterator[str]:
        async with _installation:
            try:
                async for evenement in engine.install():
                    yield f"data: {json.dumps(evenement)}\n\n"
                    if evenement.get("done"):
                        # Le moteur vient de devenir disponible : sans ceci,
                        # la file d'import resterait muette jusqu'au prochain
                        # démarrage du serveur (WorkerSupervisor ne se relance
                        # pas de lui-même).
                        request.app.state.worker.start()
            except Exception as exc:  # noqa: BLE001
                # Le flux est déjà commencé : on ne peut plus renvoyer de code
                # d'erreur HTTP, seulement un dernier événement lisible.
                log.exception("Installation du moteur interrompue")
                yield f"data: {json.dumps({'error': f'{type(exc).__name__}: {exc}'})}\n\n"

    return StreamingResponse(flux(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.delete("")
async def uninstall_engine() -> dict:
    """Supprime l'environnement du moteur pour récupérer l'espace disque."""
    if _installation.locked():
        raise HTTPException(status_code=409, detail="Une installation est en cours.")

    supprime = await asyncio.to_thread(engine.uninstall, get_settings())
    return {"removed": supprime}
