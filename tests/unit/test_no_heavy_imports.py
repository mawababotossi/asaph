"""Le serveur doit être importable sans la pile d'apprentissage automatique.

C'est la contrainte qui rend l'exécutable distribuable : `torch` seul pèse plus
de 2 Go une fois embarqué, contre ~40 Mo pour le lecteur complet. Tant que
`asaph.server` tire `torch` ou `librosa`, aucun binaire raisonnable n'est
possible, et un poste sans compilateur ni GPU ne peut pas lancer Asaph.

La vérification passe par un sous-processus : dans la session pytest courante,
`torch` et `librosa` sont déjà chargés par d'autres tests, donc `sys.modules`
n'y prouverait rien.
"""

from __future__ import annotations

import json
import subprocess
import sys

import pytest

# Les modules dont la présence trahirait un import non paresseux. `numpy` et
# `scipy` y figurent parce qu'ils sont exclus du binaire au même titre : ils
# n'arrivent qu'avec l'analyse audio.
HEAVY_MODULES = [
    "torch",
    "torchaudio",
    "librosa",
    "demucs",
    "audio_separator",
    "numba",
    "scipy",
    "numpy",
    "soundfile",
    # Basse via crepe_notes (extra optionnel `bass_crepe`, voir
    # capabilities.CREPE_BASS_MODULES) — mêmes règles d'import paresseux.
    "crepe",
    "madmom",
    "tensorflow",
    "pretty_midi",
]

_PROBE = """
import json, sys
import {module}
loaded = sorted(m for m in {heavy!r} if m in sys.modules)
print(json.dumps(loaded))
"""


def _modules_loaded_by(module: str) -> list[str]:
    """Modules lourds présents dans `sys.modules` après import de `module`."""
    result = subprocess.run(
        [sys.executable, "-c", _PROBE.format(module=module, heavy=HEAVY_MODULES)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, f"import de {module} impossible :\n{result.stderr}"
    return json.loads(result.stdout.strip().splitlines()[-1])


@pytest.mark.unit
def test_le_serveur_nimporte_pas_la_pile_ml():
    """`import asaph.server` ne doit charger aucune dépendance de séparation."""
    assert _modules_loaded_by("asaph.server") == []


@pytest.mark.unit
@pytest.mark.parametrize(
    "module",
    [
        "asaph.stem_separator",
        "asaph.audio_analyzer",
        "asaph.transcriber",
        "asaph.transcriber_bass_crepe",
    ],
)
def test_les_modules_moteur_sont_importables_a_vide(module: str):
    """Importer le moteur ne doit pas encore charger ses dépendances.

    Les tests doivent pouvoir remplacer `separate` ou `analyze` par un double
    sans payer le chargement de `torch`, et `capabilities` doit pouvoir décrire
    le moteur sans l'instancier.
    """
    assert _modules_loaded_by(module) == []
