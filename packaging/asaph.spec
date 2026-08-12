# -*- mode: python ; coding: utf-8 -*-
"""Recette PyInstaller de l'exécutable Asaph.

**`--onedir`, pas `--onefile`.** Un exécutable unique se décompresse dans un
répertoire temporaire à *chaque* lancement : plusieurs secondes d'attente
avant même que le serveur démarre, et un antivirus qui s'énerve à chaque fois.
Un dossier coûte une ligne d'explication à l'installation, et rien ensuite.

**Ce qui est exclu compte plus que ce qui est inclus.** `torch` et ses
compagnons pèsent une quarantaine de fois le reste du lecteur. Les exclure est
tout l'intérêt du découplage fait en amont : ce qui est bâti ici est le
lecteur, et lui seul. Le moteur de séparation s'installe séparément, à la
demande (`asaph/core/engine.py`).

Construction :

    cd asaph/web && npm ci && npm run build
    pip install -e ".[packaging]"
    pyinstaller packaging/asaph.spec --noconfirm
"""

import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules

ROOT = Path(SPECPATH).parent  # noqa: F821 — SPECPATH est fourni par PyInstaller
WEB_DIST = ROOT / "asaph" / "web" / "dist"
WHEELS = ROOT / "packaging" / "wheels"

if not (WEB_DIST / "index.html").is_file():
    raise SystemExit(
        f"Front non compilé : {WEB_DIST / 'index.html'} est absent.\n"
        "Lancez `cd asaph/web && npm ci && npm run build` avant de packager."
    )

# --- Données embarquées ------------------------------------------------------
# Les chemins de destination reproduisent l'arborescence du paquet, car
# `Settings.base_dir` vaut `Path(asaph/config.py).parent` : dans le bundle,
# `<_internal>/asaph`. `web_dist_dir` et `engine_source` retombent donc sur
# leurs pieds sans code particulier au cas gelé.
datas = [(str(WEB_DIST), "asaph/web/dist")]

# Roue d'Asaph installée dans l'environnement du moteur. Facultative : sans
# elle, `engine_source` se rabat sur l'index public.
if WHEELS.is_dir() and any(WHEELS.glob("asaph-*.whl")):
    datas.append((str(WHEELS), "asaph/wheels"))

# --- Les migrations, telles que le migrateur les nommera ---------------------
# Importé plutôt que recopié : c'est la seule façon que la recette de build ne
# prenne pas silencieusement du retard sur le schéma.
sys.path.insert(0, str(ROOT))
from asaph.db.migrator import _MIGRATION_MODULES as _MIGRATIONS  # noqa: E402

if not _MIGRATIONS:
    raise SystemExit("Aucune migration trouvée : le migrateur a-t-il changé de forme ?")

# --- Imports invisibles à l'analyse statique ---------------------------------
hiddenimports = [
    # `migrator.py` importe ces modules depuis une liste de chaînes : rien dans
    # le code ne les référence, et sans eux le serveur meurt au démarrage sur
    # la première migration.
    #
    # La liste est **lue chez le migrateur**, pas recopiée ici. Elle l'a été,
    # et la v008 a été oubliée : le binaire se construisait sans une plainte et
    # mourait au premier lancement sur `ModuleNotFoundError`. Une duplication
    # qu'aucun test ne garde finit toujours par diverger — celle-ci ne peut
    # plus, puisqu'il n'y en a plus qu'une.
    *_MIGRATIONS,
    # Importés dans le corps des fonctions (découplage de la pile ML) : leur
    # code doit être embarqué même si leurs dépendances, elles, ne le sont pas.
    "asaph.audio_analyzer",
    "asaph.stem_separator",
    "asaph.core.engine",
    # uvicorn choisit ses boucles et protocoles par nom, à l'exécution.
    *collect_submodules("uvicorn"),
]

# --- Ce qu'on refuse d'embarquer ---------------------------------------------
# La raison d'être de ce lot. Toute entrée retirée d'ici doit être justifiée :
# la taille du binaire est un critère d'acceptation, pas un effet de bord.
excludes = [
    # Pile de séparation et d'analyse (~2,5 Go) : composant optionnel.
    "torch", "torchaudio", "torchvision", "demucs", "audio_separator",
    "librosa", "soundfile", "numba", "llvmlite", "resampy", "audioread",
    "scipy", "numpy", "sklearn", "pandas",
    # Outillage et interfaces graphiques sans rapport avec le lecteur.
    "matplotlib", "IPython", "jupyter", "notebook", "tkinter", "PIL",
    "pytest", "setuptools", "pip",
    # Cython est tiré par les extensions compilées d'uvloop/httptools, qui
    # n'ont besoin de lui que pour être *construites*, jamais exécutées.
    "Cython", "pyximport",
]


a = Analysis(  # noqa: F821
    [str(ROOT / "packaging" / "entrypoint.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)  # noqa: F821

exe = EXE(  # noqa: F821
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="asaph",
    debug=False,
    strip=False,
    upx=False,  # UPX déclenche des faux positifs antivirus, pour ~15 Mo gagnés
    # Console visible volontairement : quand un lancement échoue (port, droits,
    # ffmpeg absent), le message est la seule chose qui permette d'aider
    # quelqu'un à distance. Une fenêtre masquée transformerait chaque incident
    # en « ça ne fait rien quand je double-clique ».
    console=True,
)

coll = COLLECT(  # noqa: F821
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="asaph",
)
