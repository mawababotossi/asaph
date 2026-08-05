"""Où se trouve cette machine sur le réseau local.

La télécommande du Lot 7 est un téléphone posé sur l'ampli : pour l'appairer,
il faut lui donner une adresse joignable depuis le Wi-Fi de la salle, et
`localhost` n'en est pas une. Ce module répond à la seule question qui compte —
« par quelle adresse un autre appareil du réseau atteint-il Asaph ? » — et sait
dire quand la réponse est *aucune*.

Aucune dépendance : ni `netifaces`, ni `psutil`, ni appel à `ip addr`. Une
socket UDP suffit, et se comporte pareil sur les trois systèmes.
"""

from __future__ import annotations

import socket

#: Adresse de la plage TEST-NET-1 (RFC 5737), réservée à la documentation.
#:
#: On ne lui envoie rien : `connect` sur une socket UDP ne fait que choisir
#: l'interface de sortie, sans le moindre paquet. Une adresse réservée garantit
#: qu'aucun équipement réel ne sera dérangé, même si le comportement changeait.
_SONDE = ("192.0.2.1", 9)


def adresse_lan() -> str | None:
    """L'adresse IPv4 par laquelle cette machine sort sur son réseau.

    Renvoie ``None`` quand la machine n'a pas de réseau — cas d'un poste hors
    ligne, où la télécommande n'a de toute façon rien à joindre.
    """
    sonde = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sonde.connect(_SONDE)
        adresse = sonde.getsockname()[0]
    except OSError:
        return None
    finally:
        sonde.close()

    # Une machine sans route par défaut renvoie parfois la boucle locale :
    # techniquement une adresse, pratiquement rien du tout.
    if not adresse or adresse.startswith("127."):
        return None
    return adresse


def ecoute_le_reseau(host: str) -> bool:
    """Vrai si le serveur accepte les connexions venues d'ailleurs.

    C'est la panne d'appairage la plus bête et la plus fréquente : un serveur
    lié à ``127.0.0.1`` est parfaitement joignable depuis le poste et
    parfaitement injoignable depuis le téléphone, sans qu'aucune erreur ne le
    dise. Autant le vérifier avant d'afficher un QR code qui ne marchera pas.
    """
    return host in ("0.0.0.0", "::", "")


def url_lan(port: int) -> str | None:
    """URL de base d'Asaph sur le réseau local, ou ``None`` faute d'adresse."""
    adresse = adresse_lan()
    return f"http://{adresse}:{port}" if adresse else None
