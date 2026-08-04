"""Service des fichiers statiques d'une application monopage.

Le front d'Asaph est une application React : ses URL (`/bibliotheque`,
`/chant/abc`) n'existent que dans le navigateur, aucun fichier ne leur
correspond sur disque. Servis par un `StaticFiles` ordinaire, un rechargement
de page ou un lien partagé sur l'une de ces URL renvoie 404.

La correction habituelle est de renvoyer `index.html` sur tout 404. Appliquée
sans discernement, elle en crée deux autres :

* une route d'API inconnue répondrait 200 avec du HTML, et le client
  interpréterait un mur de balises comme une réponse JSON malformée ;
* un fichier de build manquant (`/assets/index-a1b2c3.js`) répondrait du HTML
  avec un type MIME de script, ce que les navigateurs refusent d'exécuter
  depuis longtemps — avec un message qui ne dit rien du vrai problème.

D'où les deux garde-fous ci-dessous : jamais pour `/api`, jamais pour ce qui
ressemble à un fichier.
"""

from __future__ import annotations

import logging

from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

log = logging.getLogger(__name__)

INDEX = "index.html"


def is_client_route(path: str) -> bool:
    """Vrai si `path` doit être traité comme une route de l'application.

    `path` est relatif au point de montage, sans barre oblique initiale.
    """
    if path.startswith("api/") or path == "api":
        return False

    # Un dernier segment contenant un point désigne un fichier
    # (`favicon.ico`, `assets/index-a1b2c3.js`) : son absence est une vraie
    # erreur, pas une route à réécrire.
    dernier_segment = path.rsplit("/", 1)[-1]
    return "." not in dernier_segment


class SPAStaticFiles(StaticFiles):
    """`StaticFiles` qui renvoie `index.html` sur les routes clientes inconnues."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code != 404 or not is_client_route(path):
                raise
            return await super().get_response(INDEX, scope)
