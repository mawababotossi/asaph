# Asaph

**Lecteur de stems intelligent pour le worship spontané.**

Asaph est une application d'accompagnement musical conçue pour les petites églises. Elle permet d'importer n'importe quel chant, d'en séparer les instruments (stems) par IA, et de les jouer de manière non-linéaire pour s'adapter à l'atmosphère du culte.

## Documentation principale

- [**Stratégie Produit**](docs/STRATEGIE.md) : Vision, UX et positionnement.
- [**Plan Technique**](docs/PLAN.md) : Architecture, stack technique et phases de développement.
- [**Méthodologie**](docs/METHODOLOGIE.md) : Processus de travail, tests et qualité.
- [**Plan de refonte v1.0**](docs/REFONTE.md) : Diagnostic, architecture cible et lots d'implémentation.

## Recherche et Études

- [Étude comparative](docs/etude_comparative.md) : Analyse des concurrents (Prime, Playback, BandLab).
- [Séparation de stems](docs/research/recherche_stem_separation.md) : État de l'art des modèles IA de séparation.
- [Magenta RT](docs/research/Magenta_RT.md) : Recherche sur le modèle de génération musicale en temps réel.
- [Model Card Magenta RT](docs/research/model_card.md) : Détails techniques du modèle.

## Structure du projet

- `docs/` : Documentation de conception.
- `docs/research/` : Notes de recherche technique.
- `experiment/` : Prototypes et expérimentations MagentaRT.
- `notebooks/` : Notebooks Jupyter d'exploration.
- `screenshots/` : Captures d'écran de l'interface.

---

## 🎁 Installer Asaph (utilisateurs)

Téléchargez l'archive de votre système, décompressez-la, double-cliquez sur
`asaph`. Le navigateur s'ouvre tout seul sur la bibliothèque. Aucun terminal,
aucun Python à installer.

Un seul prérequis : **ffmpeg** doit être présent sur le poste.

Le lecteur (~64 Mo) contient tout ce qu'il faut pour **lire** vos chants déjà
séparés : bibliothèque, mixage, setlists, formes d'onde. Le **moteur de
séparation** (~2,5 Go), lui, n'est nécessaire que pour *importer* un nouveau
chant : Asaph propose de l'installer le jour où vous en avez besoin.

Détails et limites connues (macOS, SmartScreen) : [`packaging/README.md`](packaging/README.md).

---

## 🚀 Démarrage rapide (développement)

### Scripts de lancement (depuis la racine du projet)

**Mode développement** (avec hot-reload) :
```bash
./dev.sh
```
- Backend : http://localhost:8000 (reload automatique)
- Frontend : http://localhost:5173 (HMR Vite)
- Les modifications de code sont détectées automatiquement

**Mode production** :
```bash
./start.sh
```
- Backend : http://localhost:8000
- Frontend : http://localhost:5173

**Arrêter tous les serveurs** :
```bash
./stop.sh
```

### Lancement manuel

<details>
<summary>Si vous préférez lancer les serveurs manuellement</summary>

#### Backend (FastAPI — port 8000)

```bash
source venv/bin/activate && python -m asaph
```

### 2. Frontend (Vite dev — port 5173)

```bash
cd asaph/web && npm run dev

NODE_ENV=development npm run dev 
```

L'application est accessible sur `http://localhost:5173`.

</details>

### Installer les dépendances

```bash
pip install -e ".[dev]"              # lecteur + outillage de test
pip install -e ".[dev,separation]"   # + moteur IA (~2,5 Go) pour importer des chants
```

Depuis la v0.3, la pile d'apprentissage automatique (`torch`, `demucs`,
`librosa`) est un **extra optionnel** : c'est ce qui permet de distribuer un
exécutable de 64 Mo au lieu de 2,5 Go. Sans elle, les tests de bout en bout qui
importent un chant se sautent proprement.

### Construire l'exécutable

```bash
cd asaph/web && npm ci && npm run build && cd ../..
pip install -e ".[packaging]"
pyinstaller packaging/asaph.spec --noconfirm
```

---

*Asaph — Chef des musiciens du roi David (1 Chroniques 16:5).*
