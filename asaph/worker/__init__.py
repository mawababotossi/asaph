"""L'ouvrier de séparation : un processus, une file, un job à la fois.

Avant le Lot 6, séparer un chant était une tâche de fond du serveur web. Trois
défauts venaient de là, et un seul remède les corrige tous : sortir le travail
du serveur et le confier à un processus qui ne fait que ça.

**Un import ne se perdait plus discrètement, il se perdait franchement.** Tuer
le serveur pendant une séparation laissait le job en `processing` pour
toujours, et le chant en `separating` : rien ne le reprenait, rien ne le
signalait. La file persistée et le battement de cœur transforment ce silence en
reprise automatique.

**Deux imports lancés coup sur coup saturaient la machine.** Rien ne les
sérialisait : deux modèles de séparation partaient ensemble sur le même GPU. La
file impose l'ordre, et la concurrence vaut un par défaut.

**Le serveur portait le poids du travail.** Le découplage rend au serveur web
son seul métier — répondre vite.

Le module s'utilise de deux façons, et c'est voulu :

    python -m asaph.worker        # à la main, ou lancé par le serveur

    from asaph.worker import run  # dans les tests, sans processus
    await run(max_jobs=1)
"""

from .runner import run, run_once

__all__ = ["run", "run_once"]
