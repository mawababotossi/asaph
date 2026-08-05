"""Télécommande : le serveur n'est qu'un fil entre deux appareils.

Asaph joue le son sur le poste principal. Le téléphone posé sur l'ampli ne
joue rien, ne charge rien, ne sait rien du mixage : il envoie « section
suivante » et reçoit « on est dans le refrain ». Tout le reste — les stems, le
Transport, la grille rythmique — reste où il était.

C'est le point de conception le plus important du lot, et il tient en une
phrase : **couper le Wi-Fi du téléphone ne doit rien interrompre**. Un relais
sans état à retenir, c'est un relais dont la disparition ne coûte rien.

Le serveur garde tout de même la dernière photo de l'état publiée par le poste,
pour qu'une télécommande qui arrive au milieu du culte sache immédiatement où
l'on en est plutôt que d'attendre le prochain changement.

WebSocket et non SSE, contrairement au flux d'imports du Lot 6 : ici le trafic
va dans les deux sens, et l'aller — la commande — est celui dont la latence
s'entend.
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
from typing import Any

import segno
from fastapi import APIRouter, Query, Request, WebSocket, WebSocketDisconnect

from ..config import get_settings
from ..core.reseau import adresse_lan, ecoute_le_reseau

log = logging.getLogger(__name__)

router = APIRouter(tags=["remote"])

#: Version du protocole, portée par chaque message.
#:
#: Le poste et la télécommande sont servis par le même serveur et donc toujours
#: de la même version — sauf le jour où un onglet resté ouvert depuis la veille
#: parle à un serveur mis à jour entre-temps. Le champ coûte quatre octets et
#: permet de le dire au lieu de planter.
PROTOCOLE = 1

ROLE_HOTE = "hote"
ROLE_TELECOMMANDE = "telecommande"

#: Codes de fermeture applicatifs (plage 4000-4999 réservée par la RFC 6455).
CODE_ROLE_INCONNU = 4000
CODE_APPAIRAGE_REFUSE = 4001
CODE_POSTE_REMPLACE = 4002

#: Actions qu'une télécommande a le droit de demander.
#:
#: La liste est fermée côté serveur, et pas seulement côté interface : le relais
#: transmet au poste principal, qui exécute sans discuter. Ce qui traverse doit
#: donc être vérifié ici.
ACTIONS = frozenset({
    "lecture",
    "section_suivante",
    "section_precedente",
    "doux_plein",
    "boucle",
    "pad",
    "priere",
    "chant_suivant",
})

#: Attente imposée après un code d'appairage refusé, en secondes.
#:
#: Quatre chiffres font dix mille combinaisons : sans ce délai, un appareil du
#: réseau les épuise en quelques secondes. Avec, il lui faut plus d'une heure —
#: assez pour que personne n'essaie, et assez peu pour qu'une faute de frappe ne
#: se remarque pas.
DELAI_ECHEC_SECONDES = 0.5

#: Taille maximale d'un message entrant, en octets.
#:
#: Une commande fait quatre-vingts octets, un état trois cents. Tout ce qui
#: dépasse largement n'est pas de la télécommande.
TAILLE_MAX = 8192


# ---------------------------------------------------------------------------
# Appairage
# ---------------------------------------------------------------------------

def _nouveau_code() -> str:
    return f"{secrets.randbelow(10_000):04d}"


class Appairage:
    """Le code à quatre chiffres, et le compte des tentatives ratées.

    Quatre chiffres et non un jeton de trente-deux caractères : il se lit à voix
    haute et se tape d'une main sur un téléphone. La sécurité visée n'est pas
    celle d'Internet — le relais n'est joignable que depuis le réseau local, et
    le pire qu'un intrus puisse faire est de changer de section.
    """

    def __init__(self) -> None:
        self._code = _nouveau_code()
        self.echecs = 0

    @property
    def code(self) -> str:
        return self._code

    def renouveler(self) -> str:
        self._code = _nouveau_code()
        self.echecs = 0
        return self._code

    def valide(self, propose: str) -> bool:
        return secrets.compare_digest(propose or "", self._code)


_appairage = Appairage()


def appairage() -> Appairage:
    """Accès au code courant — pour les tests, et pour qui en aurait besoin."""
    return _appairage


# ---------------------------------------------------------------------------
# Le salon : un poste, plusieurs télécommandes
# ---------------------------------------------------------------------------

def _enveloppe(type_: str, **champs: Any) -> str:
    return json.dumps({"v": PROTOCOLE, "type": type_, **champs})


async def _fermer(ws: WebSocket, code: int, raison: str) -> None:
    """Ferme en disant pourquoi, sans jamais lever sur une socket déjà partie."""
    try:
        await ws.close(code=code, reason=raison)
    except (RuntimeError, WebSocketDisconnect):
        pass


class Salon:
    """L'unique salon d'appairage : un poste principal, N télécommandes.

    Un seul salon parce qu'il n'y a qu'un poste : Asaph tourne sur l'ordinateur
    de la salle, pas sur un serveur partagé entre plusieurs églises. Un
    dictionnaire de salons indexé par code serait une généralité gratuite.
    """

    def __init__(self) -> None:
        self.hote: WebSocket | None = None
        self.telecommandes: set[WebSocket] = set()
        #: Dernier état publié par le poste, servi tel quel aux arrivants.
        self.dernier_etat: dict[str, Any] | None = None

    # -- Poste principal ---------------------------------------------------

    async def prendre_la_main(self, ws: WebSocket) -> None:
        """Installe `ws` comme poste principal, en évinçant le précédent.

        Le dernier arrivé gagne, et ce sens-là n'est pas arbitraire : une socket
        fantôme — onglet fermé sans que le serveur l'ait encore appris — tiendrait
        la place indéfiniment si l'on refusait le nouveau venu. Le vrai poste ne
        pourrait plus jamais se connecter, et personne ne comprendrait pourquoi.
        """
        ancien = self.hote
        self.hote = ws
        if ancien is not None and ancien is not ws:
            log.info("Un nouveau poste principal remplace le précédent")
            await _fermer(ancien, CODE_POSTE_REMPLACE, "Un autre poste a pris la main")
        await self.diffuser(_enveloppe("poste", present=True))

    async def rendre_la_main(self, ws: WebSocket) -> None:
        if self.hote is not ws:
            return
        self.hote = None
        self.dernier_etat = None
        await self.diffuser(_enveloppe("poste", present=False))

    # -- Télécommandes -----------------------------------------------------

    def accueillir(self, ws: WebSocket) -> None:
        self.telecommandes.add(ws)

    def congedier(self, ws: WebSocket) -> None:
        self.telecommandes.discard(ws)

    # -- Transmission ------------------------------------------------------

    async def diffuser(self, message: str) -> None:
        """Envoie à toutes les télécommandes, sans se soucier des absentes."""
        for ws in list(self.telecommandes):
            try:
                await ws.send_text(message)
            except (RuntimeError, WebSocketDisconnect):
                # Une télécommande partie sans prévenir : elle sera retirée par
                # sa propre boucle. Ne pas la laisser interrompre les autres.
                self.telecommandes.discard(ws)

    async def vers_le_poste(self, message: str) -> bool:
        """Transmet au poste principal. Faux s'il n'y en a pas — ou plus."""
        hote = self.hote
        if hote is None:
            return False
        try:
            await hote.send_text(message)
        except (RuntimeError, WebSocketDisconnect):
            return False
        return True


_salon = Salon()


def salon() -> Salon:
    return _salon


# ---------------------------------------------------------------------------
# Appairage : ce que l'écran PRÉPARER affiche
# ---------------------------------------------------------------------------

def _port_reel(request: Request) -> int:
    """Le port sur lequel Asaph répond vraiment.

    `settings.port` est un souhait : au démarrage, le lanceur en choisit un
    autre s'il est occupé. La requête, elle, est arrivée quelque part.
    """
    return request.url.port or get_settings().port


@router.get("/api/remote/pairing")
async def appairage_courant(request: Request) -> dict[str, Any]:
    """Tout ce qu'il faut pour appairer un téléphone, y compris les mauvaises nouvelles.

    Le QR code est produit ici plutôt que dans le navigateur parce que ce qu'il
    encode — l'adresse de cette machine sur son réseau — n'est connu que du
    serveur. Le front n'a aucun moyen de deviner qu'il est joignable en
    192.168.1.42.
    """
    reglages = get_settings()
    port = _port_reel(request)
    adresse = adresse_lan()
    ouvert = ecoute_le_reseau(reglages.host)

    if adresse is None:
        obstacle = "Aucune adresse réseau : cette machine n'est pas connectée au Wi-Fi."
    elif not ouvert:
        obstacle = (
            f"Asaph n'écoute que sur {reglages.host} : aucun autre appareil ne peut "
            "l'atteindre. Relancez avec ASAPH_HOST=0.0.0.0."
        )
    else:
        obstacle = None

    url = f"http://{adresse}:{port}/remote?c={_appairage.code}" if adresse else None

    return {
        "code": _appairage.code,
        "url": url,
        # Data URI plutôt que SVG brut : le front l'affiche en `<img src>` sans
        # jamais injecter de balisage venu du serveur.
        "qr": segno.make(url, error="m").svg_data_uri(scale=5, border=2)
        if url
        else None,
        "adresse": adresse,
        "port": port,
        "obstacle": obstacle,
        "poste_connecte": _salon.hote is not None,
        "telecommandes": len(_salon.telecommandes),
    }


@router.post("/api/remote/pairing/rotate")
async def renouveler_appairage() -> dict[str, str]:
    """Change le code. Les télécommandes déjà connectées le restent.

    Les évincer serait plus rigoureux et beaucoup plus dangereux : on renouvelle
    typiquement le code parce qu'il a été vu par quelqu'un, pas parce qu'on veut
    couper la télécommande qui pilote le culte en cours.
    """
    return {"code": _appairage.renouveler()}


# ---------------------------------------------------------------------------
# Le relais
# ---------------------------------------------------------------------------

def _lire(brut: str) -> dict[str, Any] | None:
    if len(brut) > TAILLE_MAX:
        return None
    try:
        message = json.loads(brut)
    except json.JSONDecodeError:
        return None
    return message if isinstance(message, dict) else None


async def _boucle_poste(ws: WebSocket) -> None:
    """Le poste publie son état et accuse réception des commandes."""
    while True:
        message = _lire(await ws.receive_text())
        if message is None:
            continue

        type_ = message.get("type")
        if type_ == "etat":
            etat = {k: v for k, v in message.items() if k not in ("v", "type")}
            _salon.dernier_etat = etat
            await _salon.diffuser(_enveloppe("etat", **etat))
        elif type_ == "accuse":
            # L'accusé fait l'aller-retour complet : c'est lui qui permet à la
            # télécommande de mesurer la latence réelle, celle du critère.
            await _salon.diffuser(_enveloppe("accuse", id=message.get("id")))


async def _boucle_telecommande(ws: WebSocket) -> None:
    """La télécommande envoie des commandes, et sait toujours ce qu'elles deviennent."""
    while True:
        message = _lire(await ws.receive_text())
        if message is None:
            continue

        type_ = message.get("type")
        identifiant = message.get("id")

        if type_ == "ping":
            await ws.send_text(_enveloppe("pong", id=identifiant))
            continue

        if type_ != "commande":
            continue

        action = message.get("action")
        if action not in ACTIONS:
            await ws.send_text(
                _enveloppe("refus", id=identifiant, raison="Action inconnue")
            )
            continue

        transmise = await _salon.vers_le_poste(
            _enveloppe("commande", id=identifiant, action=action)
        )
        if not transmise:
            # Une commande qui n'arrive nulle part doit se voir. Le silence
            # ferait croire à une pédale morte, et on appuierait plus fort.
            await ws.send_text(
                _enveloppe("refus", id=identifiant, raison="Poste principal absent")
            )


@router.websocket("/api/remote/ws")
async def relais(
    websocket: WebSocket,
    role: str = Query(ROLE_TELECOMMANDE),
    code: str = Query(""),
) -> None:
    """Le fil. Un rôle, un code, puis on transmet.

    On accepte avant de refuser : une fermeture négociée porte un code et une
    raison que le navigateur transmet au script, là où un refus de poignée de
    main ne laisse qu'une erreur générique. Le téléphone peut donc afficher
    « code refusé » plutôt que « échec de connexion ».
    """
    await websocket.accept()

    if role not in (ROLE_HOTE, ROLE_TELECOMMANDE):
        await _fermer(websocket, CODE_ROLE_INCONNU, "Rôle inconnu")
        return

    if not _appairage.valide(code):
        _appairage.echecs += 1
        log.warning("Appairage refusé (%d tentative(s) depuis le dernier code)",
                    _appairage.echecs)
        await asyncio.sleep(DELAI_ECHEC_SECONDES)
        await _fermer(websocket, CODE_APPAIRAGE_REFUSE, "Code d'appairage invalide")
        return

    est_poste = role == ROLE_HOTE
    await websocket.send_text(
        _enveloppe(
            "bienvenue",
            role=role,
            poste_present=_salon.hote is not None or est_poste,
        )
    )

    try:
        if est_poste:
            await _salon.prendre_la_main(websocket)
            await _boucle_poste(websocket)
        else:
            _salon.accueillir(websocket)
            if _salon.dernier_etat is not None:
                # Une télécommande qui arrive au milieu d'un chant doit voir le
                # chant, pas un écran vide en attendant le prochain changement.
                await websocket.send_text(_enveloppe("etat", **_salon.dernier_etat))
            await _boucle_telecommande(websocket)
    except WebSocketDisconnect:
        pass
    finally:
        if est_poste:
            await _salon.rendre_la_main(websocket)
        else:
            _salon.congedier(websocket)
