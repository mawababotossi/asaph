# Asaph

**Lecteur de stems intelligent pour le worship spontané.**

Asaph est une application d'accompagnement musical conçue pour les petites églises. Elle permet d'importer n'importe quel chant, d'en séparer les instruments (stems) par IA, et de les jouer de manière non-linéaire pour s'adapter à l'atmosphère du culte.

## Documentation principale

- [**Stratégie Produit**](docs/STRATEGIE.md) : Vision, UX et positionnement.
- [**Plan Technique**](docs/PLAN.md) : Architecture, stack technique et phases de développement.
- [**Méthodologie**](docs/METHODOLOGIE.md) : Processus de travail, tests et qualité.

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

## 🚀 Démarrage rapide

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
# Production
python -m asaph

# Développement (hot-reload)
uvicorn asaph.server:app --reload --host 0.0.0.0 --port 8000
```

#### Frontend (Vite dev — port 5173)

```bash
cd asaph/web
npm install  # première fois uniquement
npm run dev
```

</details>

### 📋 Logs

Les logs sont disponibles dans `/tmp/` :
- Backend (prod) : `/tmp/asaph-backend.log`
- Frontend (prod) : `/tmp/asaph-frontend.log`
- Backend (dev) : `/tmp/asaph-backend-dev.log`
- Frontend (dev) : `/tmp/asaph-frontend-dev.log`

```bash
# Suivre les logs en temps réel
tail -f /tmp/asaph-backend-dev.log
tail -f /tmp/asaph-frontend-dev.log
```

---

*Asaph — Chef des musiciens du roi David (1 Chroniques 16:5).*
