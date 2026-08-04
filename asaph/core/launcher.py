"""Démarrage d'Asaph pour un utilisateur qui ne connaît pas de terminal.

Trois problèmes à régler avant qu'un double-clic soit une expérience honnête :

1. **le port peut être pris** — 8000 est l'un des ports les plus disputés d'un
   poste de développement ; échouer là-dessus serait incompréhensible pour
   quelqu'un qui voulait juste ouvrir sa bibliothèque ;
2. **rien ne s'ouvre tout seul** — il faut lancer le navigateur, mais seulement
   quand le serveur répond vraiment, sinon l'onglet affiche une erreur de
   connexion et l'utilisateur conclut que ça ne marche pas ;
3. **on double-clique deux fois** — la deuxième instance doit rejoindre la
   première, pas démarrer un second serveur sur un autre port avec la même
   base SQLite derrière.

Tout se fait avec la bibliothèque standard : ce module est embarqué dans
l'exécutable, il ne peut rien exiger de plus.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import socket
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from contextlib import contextmanager
from dataclasses import dataclass
from collections.abc import Iterator
from pathlib import Path

from ..config import Settings

log = logging.getLogger(__name__)

LOCK_NAME = "asaph.lock"

# Signature renvoyée par /api/health. Elle distingue « le port est occupé par
# une autre instance d'Asaph » de « le port est occupé par autre chose ».
HEALTH_MARKER = "asaph"

# Nombre de ports essayés après le port préféré avant de laisser le système en
# choisir un. Assez pour absorber quelques instances concurrentes, assez peu
# pour ne pas balayer la machine.
PORT_ATTEMPTS = 10


@dataclass(frozen=True)
class Instance:
    """Une instance d'Asaph déjà en cours d'exécution."""

    pid: int
    port: int

    @property
    def url(self) -> str:
        return local_url(self.port)


def local_url(port: int) -> str:
    """URL à ouvrir dans le navigateur.

    Toujours `127.0.0.1`, jamais `settings.host` : celui-ci vaut `0.0.0.0`,
    qui est une adresse d'écoute et non une adresse joignable.
    """
    return f"http://127.0.0.1:{port}"


# ---------------------------------------------------------------------------
# Port
# ---------------------------------------------------------------------------


def _is_bindable(host: str, port: int) -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind((host, port))
        return True
    except OSError:
        return False


def find_free_port(host: str, preferred: int, attempts: int = PORT_ATTEMPTS) -> int:
    """Retourne un port libre, en privilégiant `preferred`.

    Il reste une fenêtre entre ce test et l'écoute réelle d'uvicorn pendant
    laquelle un autre processus peut rafler le port. La refermer demanderait de
    passer la socket à uvicorn ; le jeu n'en vaut pas la chandelle pour une
    application de bureau mono-utilisateur.
    """
    for port in range(preferred, preferred + attempts):
        if _is_bindable(host, port):
            return port

    # Aucun port de la plage : on laisse le système en attribuer un.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        port = sock.getsockname()[1]
    log.warning("Ports %d-%d occupés, repli sur %d", preferred, preferred + attempts - 1, port)
    return port


# ---------------------------------------------------------------------------
# Instance déjà lancée
# ---------------------------------------------------------------------------


def lock_path(settings: Settings) -> Path:
    return settings.data_dir / LOCK_NAME


def probe_health(port: int, timeout: float = 1.0) -> dict | None:
    """Interroge `/api/health`. Retourne la réponse, ou None si ce n'est pas Asaph."""
    try:
        with urllib.request.urlopen(f"{local_url(port)}/api/health", timeout=timeout) as reponse:
            charge = json.load(reponse)
    except (urllib.error.URLError, OSError, ValueError, json.JSONDecodeError):
        return None

    return charge if isinstance(charge, dict) and charge.get("app") == HEALTH_MARKER else None


def existing_instance(settings: Settings) -> Instance | None:
    """L'instance déjà lancée, si le verrou en désigne une qui répond encore.

    Un verrou est déclaré périmé — et supprimé — dès qu'il n'aboutit pas à un
    serveur Asaph vivant. C'est le cas normal après une coupure de courant ou
    un `kill -9` : l'utilisateur ne doit pas rester bloqué par un fichier.
    """
    chemin = lock_path(settings)
    try:
        contenu = json.loads(chemin.read_text())
        port = int(contenu["port"])
        pid = int(contenu["pid"])
    except (OSError, ValueError, KeyError, TypeError):
        chemin.unlink(missing_ok=True)
        return None

    if probe_health(port) is None:
        log.info("Verrou périmé (port %d ne répond plus), suppression", port)
        chemin.unlink(missing_ok=True)
        return None

    return Instance(pid=pid, port=port)


@contextmanager
def graceful_termination() -> Iterator[None]:
    """Fait de SIGTERM une sortie ordinaire plutôt qu'une mort instantanée.

    À l'arrêt, uvicorn restaure les gestionnaires de signaux d'origine puis se
    renvoie le signal qu'il a intercepté. Avec le gestionnaire par défaut, le
    processus meurt sur-le-champ : aucun bloc `finally` ne s'exécute, et le
    verrou d'instance survit à son serveur. Le démarrage suivant s'en remet,
    puisqu'il vérifie qu'un verrou correspond à un serveur vivant — mais un
    fichier qui ment n'a pas à exister.

    Lever `SystemExit` à la place laisse le déroulement normal reprendre la
    main et les nettoyages se faire.
    """

    def _stop(signum: int, _frame: object) -> None:
        raise SystemExit(0)

    try:
        precedent = signal.signal(signal.SIGTERM, _stop)
    except ValueError:
        # Hors du fil principal : poser un gestionnaire est interdit, et sans
        # objet — ce n'est pas ce fil qui recevra le signal.
        yield
        return

    try:
        yield
    finally:
        signal.signal(signal.SIGTERM, precedent)


@contextmanager
def instance_lock(settings: Settings, port: int) -> Iterator[Path]:
    """Publie le verrou de cette instance, et le retire quoi qu'il arrive."""
    chemin = lock_path(settings)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"pid": os.getpid(), "port": port}))
    try:
        yield chemin
    finally:
        chemin.unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Navigateur
# ---------------------------------------------------------------------------


def open_browser_when_ready(
    port: int, timeout: float = 30.0, interval: float = 0.15
) -> threading.Thread:
    """Ouvre le navigateur dès que le serveur répond, dans un fil séparé.

    Attendre une réponse plutôt qu'un délai fixe : sur un poste lent, une
    temporisation arbitraire ouvre un onglet « connexion refusée » qui fait
    conclure à une panne. Le fil est marqué `daemon` pour qu'un serveur qui ne
    démarre jamais n'empêche pas le processus de s'arrêter.
    """

    def _attendre() -> None:
        limite = time.monotonic() + timeout
        while time.monotonic() < limite:
            if probe_health(port, timeout=0.5) is not None:
                webbrowser.open(local_url(port))
                return
            time.sleep(interval)
        log.warning(
            "Le serveur n'a pas répondu en %.0f s : ouvrez %s manuellement",
            timeout, local_url(port),
        )

    fil = threading.Thread(target=_attendre, name="asaph-open-browser", daemon=True)
    fil.start()
    return fil
