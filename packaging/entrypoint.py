"""Point d'entrée de l'exécutable Asaph.

Volontairement distinct de `asaph/__main__.py` : celui-ci utilise des imports
relatifs, qui n'ont pas de sens pour un script exécuté comme `__main__`.
Ce fichier n'existe que pour être le premier appelé par PyInstaller.
"""

from __future__ import annotations

import multiprocessing

from asaph.server import main

if __name__ == "__main__":
    # Sous Windows, un processus enfant créé par une bibliothèque tierce
    # relancerait l'exécutable entier — donc un second serveur Asaph — au lieu
    # de démarrer un worker. Sans effet ailleurs, indispensable ici.
    multiprocessing.freeze_support()
    main()
