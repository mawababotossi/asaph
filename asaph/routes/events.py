"""Flux d'évènements : la progression des imports, poussée au lieu d'être tirée.

Le front demandait `GET /api/jobs/{id}` toutes les trois secondes, par job, du
début à la fin de la séparation — soit une bonne centaine de requêtes pour un
import de huit minutes, dont la quasi-totalité n'apprenaient rien.

Ce flux inverse le sens : le client ouvre une connexion, le serveur y écrit
quand quelque chose bouge. Le serveur, lui, interroge toujours la base — mais
en local, sur une table indexée, entre deux processus qui partagent le même
disque. Ce n'est pas la même dépense, et surtout ce n'est plus le réseau.

`text/event-stream` plutôt qu'un WebSocket : le flux est unidirectionnel, et
`EventSource` reconnecte tout seul là où un WebSocket demanderait qu'on écrive
cette reconnexion à la main.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from ..db.connection import get_db
from ..repositories.job_repo import JobRepository

router = APIRouter(prefix="/api", tags=["events"])

log = logging.getLogger(__name__)

#: Intervalle de relecture de la file, en secondes.
#:
#: Une séparation dure des minutes et sa progression avance par paliers de
#: quelques pour cent : une seconde de retard sur une barre de progression ne
#: se voit pas. C'est le compromis entre la fluidité perçue et le nombre de
#: réveils sur une machine qui fait déjà tourner un modèle.
INTERVALLE_SECONDES = 1.0

#: Silence maximal avant d'envoyer un commentaire de maintien.
#:
#: Sans trafic, un mandataire ou un antivirus local coupe volontiers une
#: connexion inactive. Un commentaire SSE — une ligne commençant par `:` — ne
#: déclenche aucun évènement côté client et suffit à tenir le tuyau ouvert.
MAINTIEN_SECONDES = 20

#: Délai de reconnexion suggéré au client, en millisecondes.
RECONNEXION_MS = 3000


def _evenement(nom: str, charge: object) -> str:
    return f"event: {nom}\ndata: {json.dumps(charge, default=str)}\n\n"


async def _flux(request: Request) -> AsyncIterator[str]:
    """Émet l'état de la file à chaque changement, et rien entre-temps."""
    yield f"retry: {RECONNEXION_MS}\n\n"

    dernier: str | None = None
    silence = 0.0

    while True:
        if await request.is_disconnected():
            return

        try:
            async with get_db() as db:
                jobs = await JobRepository(db).list_active()
        except Exception:
            # Une base momentanément verrouillée ne doit pas fermer le flux :
            # le client reconnecterait en boucle pendant l'incident.
            log.warning("Lecture de la file impossible", exc_info=True)
            await asyncio.sleep(INTERVALLE_SECONDES)
            continue

        charge = [job.model_dump(mode="json") for job in jobs]
        empreinte = json.dumps(charge, sort_keys=True, default=str)

        if empreinte != dernier:
            dernier = empreinte
            silence = 0.0
            yield _evenement("jobs", charge)
        else:
            silence += INTERVALLE_SECONDES
            if silence >= MAINTIEN_SECONDES:
                silence = 0.0
                yield ": maintien\n\n"

        await asyncio.sleep(INTERVALLE_SECONDES)


@router.get("/events/jobs")
async def stream_jobs(request: Request) -> StreamingResponse:
    """Flux SSE de la file d'import.

    Chaque évènement `jobs` porte la file complète — attente et cours — dans
    l'ordre de service. Envoyer la liste entière plutôt que des deltas simplifie
    le client : il remplace son état, sans avoir à reconstituer une séquence
    dont il a pu manquer un morceau pendant une reconnexion.

    Un premier évènement part dès l'ouverture, y compris si la file est vide :
    le client sait ainsi tout de suite qu'il n'y a rien en cours, au lieu de
    l'apprendre par un silence.
    """
    return StreamingResponse(
        _flux(request),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            # Neutralise la mise en tampon de nginx, qui retiendrait chaque
            # évènement jusqu'à remplir son buffer — et rendrait le flux inutile
            # derrière un reverse proxy.
            "X-Accel-Buffering": "no",
        },
    )
