# Construction de l'exécutable Asaph

L'objectif de ce répertoire tient en une phrase : quelqu'un qui n'a jamais
ouvert un terminal télécharge une archive, la décompresse, double-clique, et
Asaph s'ouvre dans son navigateur.

## Construire

```bash
# 1. Le front (obligatoire : le spec refuse de packager sans lui)
cd asaph/web && npm ci && npm run build && cd ../..

# 2. Les dépendances de construction
pip install -e ".[packaging]"

# 3. Le binaire
pyinstaller packaging/asaph.spec --noconfirm
```

Résultat dans `dist/asaph/` : un exécutable `asaph` et un dossier `_internal`.
Les deux voyagent ensemble.

## Ce qui est dedans, et ce qui n'y est pas

| | |
|---|---|
| Embarqué | Python, FastAPI, uvicorn, SQLite, le front compilé |
| **Non** embarqué | `torch`, `demucs`, `audio_separator`, `librosa`, `numpy`, `scipy` |
| Requis sur le poste | `ffmpeg` |

~64 Mo sous Linux. Avec la pile d'apprentissage automatique, ce serait environ
2,5 Go — c'est-à-dire un téléchargement que personne ne finit. Le moteur de
séparation s'installe donc séparément, depuis l'application elle-même, et
uniquement pour qui importe de nouveaux chants (voir `asaph/core/engine.py`).

Sans ce moteur, tout le reste fonctionne : bibliothèque, mixage, setlists,
lecture, formes d'onde. C'est la propriété que vérifient les tests
`tests/integration/test_engine_routes.py::TestLectureSansMoteur`.

## La roue pour le moteur (optionnel)

L'installation du moteur crée un environnement virtuel et y installe
`asaph[separation]`. Par défaut, `pip` ira le chercher sur l'index public.
Pour livrer une version qui n'y est pas encore, déposez la roue avant de
packager :

```bash
python -m build --wheel --outdir packaging/wheels
```

Le spec la détecte et l'embarque ; `engine_source()` la préférera à l'index.

## Limites connues

- **macOS n'est pas une cible v1.0.** Un binaire non signé et non notarisé y est
  bloqué par Gatekeeper avec un message qui décourage n'importe qui. La
  signature demande un compte développeur payant et une chaîne de build
  dédiée : hors périmètre pour l'instant.
- **Windows affichera un avertissement SmartScreen** au premier lancement, le
  binaire n'étant pas signé. C'est le prix d'une distribution gratuite ; le
  mode `--onedir` (plutôt que `--onefile`) limite au moins les faux positifs
  antivirus liés à l'auto-extraction.
- **L'installation du moteur exige un Python 3.10+ sur le poste.** L'exécutable
  ne peut pas créer d'environnement virtuel avec lui-même. L'application le
  détecte et le dit clairement (`can_install` dans `GET /api/engine`) plutôt
  que de proposer un bouton qui échouerait. Remplacer cette dépendance par un
  `uv` embarqué, capable de télécharger son propre interpréteur, est la suite
  logique.
