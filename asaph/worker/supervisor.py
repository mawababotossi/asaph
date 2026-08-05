"""Démarrage et arrêt de l'ouvrier par le serveur.

Le risque identifié au plan est ici : un ouvrier en sous-processus se marie mal
avec un exécutable gelé par PyInstaller, qui n'a pas d'interpréteur Python à
relancer. La parade tient en une ligne de code et deux constats.

Quand le moteur de séparation vit dans son propre environnement — le cas de
l'exécutable distribué — l'ouvrier est lancé avec **l'interpréteur de cet
environnement**, jamais avec le binaire gelé. C'est déjà ainsi que
`core.engine.call` fait tourner la séparation ; l'ouvrier ne fait que garder ce
processus vivant plus longtemps.

Quand le moteur est importable ici — développement, ou installation par pip —
il n'y a pas d'environnement à côté, et `sys.executable` est un vrai
interpréteur qui sait faire le travail.

Reste un troisième cas : aucun moteur du tout. Le lecteur fonctionne, mais rien
n'est séparable, donc aucun ouvrier n'est lancé. La file reste vide et l'import
est refusé en amont par la route, avec l'invitation à installer le moteur.
"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import sys

from ..config import Settings, get_settings
from ..core import capabilities

log = logging.getLogger(__name__)

#: Délai laissé à l'ouvrier pour finir proprement à l'arrêt du serveur.
#:
#: Il n'a rien de long à terminer — écrire une ligne, fermer une connexion.
#: Au-delà, c'est qu'il est bloqué dans une séparation, et l'attendre
#: retiendrait l'arrêt du serveur pendant plusieurs minutes.
ARRET_GRACIEUX_SECONDES = 5


def interpreteur_ouvrier(settings: Settings | None = None) -> str | None:
    """L'interpréteur qui doit faire tourner l'ouvrier, ou `None` s'il n'y en a pas.

    L'environnement dédié passe en premier : c'est le seul qui existe dans
    l'exécutable distribué, et c'est aussi celui qui porte les modèles quand
    les deux sont disponibles.
    """
    settings = settings or get_settings()
    dedie = capabilities.engine_python(settings)
    if dedie is not None:
        return str(dedie)
    if capabilities.has_inprocess_engine():
        return sys.executable
    return None


class WorkerSupervisor:
    """Tient un ouvrier en vie pour la durée du serveur.

    Volontairement simple : il démarre le processus, il l'arrête. Il ne le
    relance **pas** s'il meurt — non par paresse, mais parce que la reprise
    passe par la file : un job dont le battement s'arrête revient en attente au
    bout d'une minute, et le prochain démarrage du serveur relance un ouvrier
    qui le reprendra. Ajouter ici une seconde logique de reprise ferait deux
    mécanismes à garder d'accord.
    """

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._processus: subprocess.Popen | None = None

    @property
    def running(self) -> bool:
        return self._processus is not None and self._processus.poll() is None

    def start(self) -> bool:
        """Démarre l'ouvrier. Rend faux si aucun interpréteur ne convient."""
        if self.running:
            return True
        if not self._settings.worker_autostart:
            log.info("Démarrage de l'ouvrier désactivé par configuration")
            return False

        python = interpreteur_ouvrier(self._settings)
        if python is None:
            log.info("Pas de moteur de séparation : aucun ouvrier démarré")
            return False

        environnement = dict(os.environ)
        # L'ouvrier doit lire exactement la même base que le serveur. Sans
        # cela, il travaillerait sur la bibliothèque par défaut de
        # l'utilisateur pendant que le serveur en sert une autre.
        environnement["ASAPH_DATA_DIR"] = str(self._settings.data_dir)

        try:
            self._processus = subprocess.Popen(
                [python, "-m", "asaph.worker"], env=environnement
            )
        except OSError:
            log.exception("Ouvrier de séparation impossible à démarrer")
            return False

        log.info("Ouvrier de séparation démarré (pid %d)", self._processus.pid)
        return True

    async def stop(self) -> None:
        """Arrête l'ouvrier, poliment puis fermement. Idempotent."""
        processus = self._processus
        self._processus = None
        if processus is None or processus.poll() is not None:
            return

        processus.terminate()
        try:
            await asyncio.to_thread(processus.wait, ARRET_GRACIEUX_SECONDES)
        except subprocess.TimeoutExpired:
            log.warning("Ouvrier récalcitrant : arrêt forcé")
            processus.kill()
            await asyncio.to_thread(processus.wait)
        log.info("Ouvrier de séparation arrêté")
