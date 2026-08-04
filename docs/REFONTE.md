# Asaph — Plan de refonte v1.0 « Dimanche matin »

> Document de référence pour la refonte. Il remplace aucune doc existante :
> [STRATEGIE.md](STRATEGIE.md) reste la vision produit, [PLAN.md](PLAN.md) l'architecture
> historique, [METHODOLOGIE.md](METHODOLOGIE.md) le processus. Ce document dit **quoi
> faire, dans quel ordre, et comment savoir que c'est fait**.

- **Version de départ** : 0.2.0
- **Version cible** : 1.0.0
- **Charge estimée** : ~28 jours-homme, 10 lots
- **Invariant** : à la fin de chaque lot, l'application est utilisable en culte réel.

---

## 0. Résumé exécutif

Asaph a un backend propre, un moteur audio fonctionnel et une vision produit claire.
Il a un problème unique et fatal : **son utilisateur cible ne peut pas l'installer, et
s'il le pouvait, l'interface qu'il trouverait n'est pas celle décrite dans la stratégie.**

La refonte ne réécrit pas le backend. Elle corrige quatre écarts :

| # | Écart | Conséquence | Lot |
|---|---|---|---|
| 1 | Lancement = terminal + venv + 2 serveurs | 0 utilisateur réel possible | 1 |
| 2 | UI mono-écran type DAW vs « 2 écrans, 3 clics » | Stress le dimanche matin | 3 |
| 3 | Chargement bloquant de 6 stems complets | Objectif « < 3 s » inatteignable | 4 |
| 4 | Moteur audio noyé dans le store Zustand | Bugs de cycle de vie, non testable | 2 |

Les lots 5 à 8 construisent ensuite ce qui rend Asaph **meilleur que la concurrence**
plutôt que simplement fonctionnel : navigation musicale quantifiée, pipeline de
séparation robuste, contrôle sans écran, garantie anti-panne.

---

## 1. Diagnostic

### 1.1 Ce qui est sain — à conserver sans y toucher

| Élément | Verdict |
|---|---|
| Découpage `routes/ → services/ → repositories/ → db/` | Exemplaire. Conservé à 100 %. |
| Migrations versionnées (`db/migrations/v001…v004`) | Conservé. |
| Erreurs typées + handlers globaux (`core/errors.py`, `server.py:78-96`) | Conservé. |
| Config Pydantic + `data_dir` hors dépôt (`config.py:14-34`) | Excellent choix. Conservé. |
| Backup au démarrage + réconciliation des orphelins (`core/backup.py`, `core/reconcile.py`) | Conservé. |
| Suite de tests backend (10 fichiers, seuil de couverture à 80 %) | Conservé et étendue. |
| Modèle de données (sections, cues, mixer_state, pad packs) | Conservé. |

**Aucune réécriture du backend n'est prévue.** Le plan y ajoute un worker et rend
deux imports paresseux. C'est tout.

### 1.2 Les défauts structurants, avec preuves

#### D1 — L'application n'est pas distribuable
`server.py:121-125` monte `settings.web_dir` = `asaph/web/`, c'est-à-dire le **répertoire
source Vite**, pas un bundle construit. Il n'existe pas de `web/dist` servi. Le mode
« production » de `start.sh` lance en réalité un second serveur Node sur le port 5173.
Conséquence : il n'existe aucun artefact installable. Samuel doit disposer de Python,
Node, npm, d'un venv et de deux terminaux.

#### D2 — Le serveur ne démarre pas sans la stack ML complète
Chaîne d'import au démarrage :
`server.py` → `routes/songs.py` → `services/song_service.py:23` → `stem_separator.py:14 (import torch)`
et `song_service.py:22` → `audio_analyzer.py:8 (import librosa)`.
Torch et librosa sont donc chargés même pour un usage purement lecture. Coût :
plusieurs secondes de démarrage, ~2 Go de dépendances obligatoires, et **impossibilité
de packager un binaire léger**.

#### D3 — Le chargement d'un chant est bloquant et coûteux
`audioSlice.ts:658-676` : `new Tone.Players({urls})` sur les 6 stems, puis attente
active (`setTimeout(check, 30)`) jusqu'à `allPlayers.loaded` avant de passer `isReady`.
Rien ne joue tant que **tout** n'est pas téléchargé *et* décodé.

Coût mémoire réel (PCM décodé, 44,1 kHz stéréo float32 = 352,8 Ko/s) :

| Durée | 1 stem | 6 stems |
|---|---|---|
| 3 min | 63 Mo | **381 Mo** |
| 4 min | 85 Mo | **508 Mo** |
| 6 min | 127 Mo | **762 Mo** |

Sur le portable d'une petite église, c'est la limite. Sur tablette Android, c'est un
crash. Et l'objectif affiché de STRATEGIE.md est « < 3 secondes pour lancer un chant ».

#### D4 — Le moteur audio est dans le store
`audioSlice.ts` fait 818 lignes qui mêlent état d'UI sérialisable et cycle de vie de
ressources impératives Tone.js. Symptômes visibles dans le code :
- `audioSlice.ts:99` — `pendingPhase2Players` déclaré, disposé, **jamais assigné** : vestige d'un chargement progressif abandonné ;
- `audioSlice.ts:581` et `padSlice.ts:414` — attente par `setInterval(…, 50)` avec timeout de sécurité à 10 s ;
- `audioSlice.ts:672` — attente par `setTimeout(check, 30)` ;
- trois variables de module mutables (`animationFrameId`, `currentLoadId`, `mixerSaveTimeout`) servant de garde-fous manuels contre les courses.

Aucun de ces mécanismes n'est testable. Zéro test frontend n'existe.

#### D5 — L'UI contredit la stratégie
STRATEGIE.md : « deux écrans », « ≤ 2 clics pour jouer », « pas de menus, pas de popups ».
Réalité : `App.tsx` expose deux onglets (`library` / `player`) dans une seule vue dense,
avec `SettingsModal.tsx` (593 lignes), `CueEditor`, `SectionEditor`, `PanKnob` par stem,
`PadPanel`, `AppSettings` à 20 champs. C'est un outil de préparation présenté comme un
outil de scène.

#### D6 — Le pipeline de séparation n'a ni file d'attente ni reprise
`routes/songs.py:112` lance `create_safe_task(process_song(...))` sur le thread pool par
défaut. Trois imports simultanés se disputent le GPU sans backpressure. Le job est
persisté en base, mais **le lifespan (`server.py:33-64`) ne reprend aucun job au
démarrage** : un redémarrage pendant une séparation laisse un job `processing` orphelin
pour toujours. La progression est lue par polling HTTP toutes les 2 s
(`ImportPanel.tsx:116`).

#### D7 — Stockage doublé et codec sous-optimal
Chaque chant conserve 6 WAV 44,1 kHz/32-bit (`config.py:81` : `stem_format = "wav"`)
**plus** 6 OGG Vorbis transcodés à la demande (`transcode.py:120-147`, `-q:a 6` ≈ 192 kbps).
Soit ~350 Mo de WAV + ~35 Mo d'OGG par chant de 4 minutes. Les WAV ne servent plus
qu'aux peaks et à l'export.

#### D8 — Couverture de test asymétrique
`tests/e2e/` ne contient qu'un `__init__.py`. Il n'existe aucun test frontend
(pas de vitest dans `package.json`). La seule partie dont une panne se voit devant
l'assemblée — le moteur audio — n'est pas testée.

### 1.3 Le défaut racine

> **Asaph a été développé comme un projet de R&D audio, pas comme un produit installé
> sur l'ordinateur d'une église.** Chaque défaut ci-dessus découle de cette posture.

Le plan inverse la posture : on part de « Samuel double-clique sur une icône le samedi
soir » et on remonte jusqu'au code.

---

## 2. Principes directeurs (invariants non négociables)

1. **P1 — Rien ne casse un dimanche.** Toute fonctionnalité de l'écran JOUER doit
   fonctionner hors ligne, sans réseau, sans backend joignable. Un backend mort =
   dégradation, jamais écran blanc.
2. **P2 — Deux contextes, deux interfaces.** Ce qui demande de la réflexion vit dans
   PRÉPARER. L'écran JOUER n'expose que des gestes que l'on peut faire une guitare
   à la main, sans lire.
3. **P3 — Le moteur audio ne connaît pas React.** Classe impérative, testable en Node,
   sans dépendance au store.
4. **P4 — Aucun ajout de fonctionnalité sans suppression compensatoire dans JOUER.**
   La surface de l'écran de scène est un budget fermé.
5. **P5 — Chaque lot est livrable seul.** À la fin d'un lot : `main` est verte, l'app
   se lance, et le lot apporte une valeur perceptible.
6. **P6 — On mesure.** Chaque lot déclare une métrique chiffrée avant/après.
   Pas de « c'est plus rapide » sans nombre.

---

## 3. Architecture cible

### 3.1 Vue d'ensemble

```
┌────────────────────────────────────────────────────────────────────┐
│  ASAPH.exe / Asaph.AppImage / Asaph.app        (Lot 1)             │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │  FastAPI (uvicorn embarqué, port libre auto-détecté)          │  │
│  │  ├── /api/…            routes existantes (inchangées)         │  │
│  │  ├── /api/events/…     SSE : progression, télécommande (L6/L7)│  │
│  │  └── /                 SPA buildée (web/dist)                 │  │
│  └───────────────┬──────────────────────────────┬───────────────┘  │
│                  │                              │                  │
│      ┌───────────▼──────────┐      ┌────────────▼──────────────┐   │
│      │ SQLite + fichiers    │      │ Worker de séparation      │   │
│      │ ~/.local/share/asaph │      │ processus séparé (Lot 6)  │   │
│      └──────────────────────┘      │ torch/demucs chargés ici   │   │
│                                     │ UNIQUEMENT                │   │
│                                     └───────────────────────────┘   │
└────────────────────────────────────────────────────────────────────┘
                  ▲                                  ▲
                  │ HTTP/SSE                         │ WebSocket
      ┌───────────┴────────────┐        ┌────────────┴─────────────┐
      │ Navigateur (SPA)       │        │ Téléphone = télécommande │
      │ ├── AudioEngine (L2)   │        │ /remote  (Lot 7)         │
      │ ├── OPFS cache (L4)    │        └──────────────────────────┘
      │ └── PWA offline (L8)   │
      └────────────────────────┘
```

### 3.2 Frontend — la séparation en trois couches

```
web/src/
  audio/                        ← NOUVEAU (Lot 2). Zéro import React/Zustand.
    AudioEngine.ts              Orchestrateur : charge, joue, seek, dispose
    StemGraph.ts                Graphe Tone : Player → PanVol → master
    SongLoader.ts               Résolution d'URL, cache OPFS, priorité stems
    BeatGrid.ts                 Grille de mesures, quantification (Lot 5)
    types.ts                    Contrat public de l'engine
    __tests__/                  vitest, avec Tone.js mocké
  store/
    audioSlice.ts               ← RÉDUIT : état sérialisable + délégation à l'engine
    …
  screens/                      ← NOUVEAU (Lot 3)
    PrepareScreen.tsx           Samedi : hérite de tout l'existant
    PlayScreen.tsx              Dimanche : budget fermé (P4)
    play/                       15 fichiers, aucun au-dessus de 90 lignes
    prepare/                    les 25 composants d'origine, déplacés tels quels
      settings/                 SettingsModal éclaté en 7 fichiers
    __tests__/                  rendu + contrôle du budget fermé
  components/                   ce qui sert aux deux écrans : ui/, ErrorBoundary
tests/ui/                       Playwright : tailles réelles, débordement
```

Contrat public de l'engine (stable, testé) :

```ts
interface AudioEngine {
  load(song: SongAssets, opts: LoadOptions): Promise<LoadResult>
  play(): Promise<void>
  pause(fadeSeconds?: number): void
  seek(seconds: number): void
  jumpToSection(id: string, mode: 'immediate' | 'next-bar'): void
  setStem(name: StemName, patch: Partial<StemState>): void
  setMasterVolume(v: number): void
  prefetch(song: SongAssets): Promise<void>
  dispose(): void
  on(event: EngineEvent, cb: Handler): Unsubscribe
}
```

Le store s'abonne aux événements et ne fait plus que refléter. Il ne détient plus
aucun `Tone.Player`.

### 3.3 Backend — le worker

Le serveur web ne doit plus jamais importer torch. Deux mesures :

1. **Imports paresseux** : `stem_separator.separate()` importe torch/demucs à
   l'intérieur du corps de fonction ; idem pour librosa dans `audio_analyzer`.
2. **Processus séparé** : le worker est un module `asaph.worker` lancé en
   sous-processus, communiquant par la base SQLite (table `jobs` déjà existante) et
   reportant sa progression par écriture en base. Le serveur relaie par SSE.

Bénéfice direct : le binaire « lecteur » pèse ~40 Mo au lieu de ~2,5 Go, et la
séparation devient un composant optionnel (installable, ou distant — ce que
PLAN.md prévoyait déjà pour Android).

### 3.4 Format d'assets et cache

| Usage | Format | Où |
|---|---|---|
| Playback | Opus 128 kbps stéréo (conteneur `.ogg`), fallback Vorbis pour Safari < 17.5 | disque serveur + OPFS client |
| Peaks | JSON, 800 points, déjà en place | disque serveur |
| Grille de mesures | JSON `{bpm, beats[], downbeats[]}` | base, généré à l'import (Lot 5) |
| Archive/export | WAV conservés **optionnellement**, purge configurable | disque serveur |

---

## 4. Les lots

Chaque lot suit le même gabarit : **Objectif → Périmètre → Étapes → Critères
d'acceptation → Tests → Risques**. Les critères sont rédigés pour être vérifiables
sans interprétation.

---

### Lot 0 — Filet de sécurité ✅ **TERMINÉ**

**Objectif.** Ne rien casser pendant les lots suivants. On ne refactorise pas un
moteur audio sans harnais.

**Périmètre.** `web/package.json`, `web/vitest.config.ts`, `web/src/test/`,
`web/src/store/__tests__/`, `tests/e2e/`, `tests/conftest.py`,
`tests/unit/services/conftest.py`, `.github/workflows/test.yml`.

**Étapes.**
1. ✅ Ajouter vitest + `jsdom` au frontend ; scripts `npm test`, `test:watch`, `test:coverage`.
2. ✅ Écrire un mock Tone.js (`web/src/test/mocks/tone.ts`) : `Player`, `Players`,
   `PanVol`, `Volume`, `Transport`, nœuds de pad, avec registre d'instances et
   compteurs de `dispose()`, plus un contrôle du moment de chargement des buffers.
3. ✅ **Tests de caractérisation** du comportement actuel de `audioSlice` :
   `loadSong`, `togglePlay`, `seek`/sections, `toggleMute`, `toggleSolo`,
   changement de chant. 32 tests.
4. ✅ Test e2e backend « parcours complet » : import → job → `GET /api/songs` →
   stems `.ogg` → peaks → suppression, plus quatre chemins d'erreur.
5. ✅ CI étendue : `pytest` + `npm run lint` + `npm test` + `npm run build`.

**Critères d'acceptation.**
- [x] `npm test` passe et couvre les 6 scénarios de caractérisation — **32 tests, 4,1 s**.
- [x] `pytest -m e2e` passe en < 60 s sans GPU (séparation mockée) — **5 tests, 9,3 s**.
- [x] La CI échoue si l'un des quatre jobs échoue.

**Écarts assumés par rapport au plan initial.**
- `@testing-library/react` **n'est pas installé** : aucun test de composant
  n'existe encore, et une dépendance inutilisée est un faux signal. Elle sera
  ajoutée au Lot 3, quand l'écran JOUER aura des composants à tester.
- Le mock vit dans `web/src/test/mocks/tone.ts`, pas `web/src/audio/__mocks__/`,
  et il est branché par un **alias** dans `vitest.config.ts` plutôt que par
  `vi.mock('tone')` : pas de hoisting à surveiller, et aucun module ne peut
  atteindre la vraie bibliothèque par un chemin détourné. Le répertoire
  `web/src/audio/` reste vierge pour le Lot 2.

**Travaux imprévus, nécessaires pour rendre le harnais réellement vert.**
| Constat | Correction |
|---|---|
| `npm run build` cassé : `src/index.css:91` déclarait `.text-[10px]`, lu comme un sélecteur d'attribut par le minificateur | Crochets échappés (`.text-\[10px\]`) |
| `npm run lint` rouge sur 17 fichiers (41 `no-explicit-any`, 3 `react-hooks`, 1 `react-refresh`), dette antérieure | Gel via `eslint-suppressions.json` (ESLint 9) : la CI bloque toute **nouvelle** violation, la dette reste visible et sera purgée au Lot 9 |
| 8 tests de `tests/unit/services/` en erreur permanente : les fixtures `song_repo`/`job_repo` vivaient dans `tests/unit/repositories/conftest.py`, invisibles depuis un autre répertoire | Fixtures DB et repositories remontées dans `tests/conftest.py` |
| 2 tests en échec : les mocks patchaient `asaph.stem_separator.separate`, alors que `song_service` importe le symbole par nom — la vraie séparation (donc ffmpeg) tournait dans des tests unitaires | Patch au point d'usage (`asaph.services.song_service.separate`) |
| Tests de `process_song` invérifiables : le service ouvre sa propre connexion via `get_db()`, différente de la base in-memory des assertions | Fixture autouse `db_in_services`. Le couplage lui-même est à corriger au Lot 6 |

**Résultat.** Backend **144 tests verts, couverture 89,7 %** (contre 134 verts /
2 échecs / 8 erreurs et 87,3 % avant). `song_service` passe de 79 % à 98 %.

**Défaut découvert par le harnais — à corriger au Lot 2.**
`loadSong` (`audioSlice.ts:660`) crée un conteneur `Tone.Players` qu'il ne
conserve nulle part : seuls les `Player` enfants sont mémorisés et disposés au
chant suivant. `Players.dispose()` — qui appelle `this._buffers.dispose()`, seul
chemin de libération **déterministe** des `AudioBuffer` décodés — n'est donc
jamais exécuté. Les centaines de Mo de PCM d'un chant ne sont rendus que si le
ramasse-miettes collecte le conteneur devenu inaccessible. Pendant un culte,
sous pression mémoire, ce pari n'est pas acceptable. Verrouillé par le test
`CARACTÉRISATION : le conteneur Players n'est jamais disposé (fuite)`, qui
échouera — volontairement — le jour où le Lot 2 corrigera le défaut.

**Risque (levé).** Mocker Tone.js peut dériver vers un faux-semblant. *Parade
appliquée* : le mock ne simule pas l'audio, seulement le cycle de vie des objets
(créé / connecté / disposé) et les commandes envoyées au Transport.

---

### Lot 1 — Exécutable double-clic ✅ **TERMINÉ**

**Objectif.** Samuel télécharge un fichier, double-clique, Asaph s'ouvre. Zéro terminal.

**Pourquoi maintenant.** Tant que ce lot n'est pas fait, tout autre travail bénéficie à
zéro utilisateur.

**Périmètre.** `asaph/config.py`, `asaph/server.py`, `asaph/stem_separator.py`,
`asaph/audio_analyzer.py`, `asaph/services/song_service.py`, `pyproject.toml`,
`packaging/` (nouveau), `.github/workflows/release.yml`.

**Étapes.**
1. **Découpler la stack ML.**
   - Déplacer `import torch` de `stem_separator.py:14` dans le corps de `separate()`.
   - Idem `import librosa` dans `audio_analyzer.py` → à l'intérieur des fonctions.
   - Dans `song_service.py`, importer `separate`, `analyze`, `detect_sections` à
     l'intérieur de `process_song()`.
   - Ajouter `asaph/core/capabilities.py` : `has_separation_engine() -> bool` qui teste
     l'importabilité sans importer réellement (`importlib.util.find_spec`).
   - Déplacer `demucs`, `librosa`, `audio-separator`, `soundfile` de `dependencies`
     vers un extra `[project.optional-dependencies] separation`.
2. **Servir le front buildé.**
   - `settings.web_dist_dir` = `base_dir / "web" / "dist"`, avec repli sur `web_dir`.
   - Monter un `SPAStaticFiles` (sous-classe de `StaticFiles`) renvoyant `index.html`
     sur 404 non-`/api`, pour que le routage client fonctionne (nécessaire au Lot 3).
   - `vite.config.ts` : `base: './'`, sortie `dist/`.
3. **Port libre et ouverture navigateur.**
   - `find_free_port(preferred=8000)` : tente 8000, sinon 8001…8010, sinon éphémère.
   - `webbrowser.open()` après le démarrage effectif d'uvicorn (hook `startup`).
   - Fichier de verrou `~/.local/share/asaph/asaph.lock` (PID) : une seconde
     instance ouvre l'onglet de la première au lieu de démarrer.
4. **Packaging.**
   - `packaging/asaph.spec` (PyInstaller, mode `--onedir`, plus rapide au démarrage
     que `--onefile` et évite l'extraction temporaire à chaque lancement).
   - Inclure `web/dist` en donnée ; **exclure** torch, demucs, librosa, numba, scipy.
   - Cibles CI : Linux (AppImage ou tar.gz), Windows (`.exe` + dossier).
     macOS déclaré hors scope v1.0 (signature/notarisation ≠ effort raisonnable ici).
5. **Moteur IA en composant optionnel.**
   - Écran d'onboarding : « Pour importer un nouveau chant, Asaph a besoin du moteur
     de séparation (≈ 2 Go). [Installer] / [Utiliser un serveur distant] ».
   - `POST /api/engine/install` → sous-processus `pip install "asaph[separation]"`
     dans un venv dédié sous `data_dir/engine/`, progression en SSE.
   - Si absent : la bibliothèque, la lecture et les setlists fonctionnent normalement ;
     seul l'import est désactivé avec un message explicite.

**Critères d'acceptation.** ✅ **TERMINÉ** (2026-08-04)
- [x] L'artefact décompressé se lance et sert la bibliothèque. Mesuré : serveur
      opérationnel **~50 ms** après le lancement du binaire (contrainte : < 5 s).
- [x] `du -sh dist/asaph` → **64 Mo** (contrainte : < 120 Mo).
- [x] Avec le port occupé, l'app démarre quand même — vérifié sur le binaire :
      « Port 8769 occupé, Asaph écoute sur 8770 ».
- [x] Un second double-clic n'ouvre pas de second serveur — vérifié sur le
      binaire : « Asaph tourne déjà (PID …) », zéro serveur démarré.
- [x] `import asaph.server` n'importe ni `torch` ni `librosa`
      (`tests/unit/test_no_heavy_imports.py`, en sous-processus).
- [x] Sans le moteur IA, la lecture d'un chant existant fonctionne à 100 %
      (`tests/integration/test_engine_routes.py::TestLectureSansMoteur`).

**Tests livrés.** `tests/unit/test_no_heavy_imports.py`,
`tests/unit/core/test_capabilities.py` (14), `tests/unit/core/test_engine.py` (37),
`tests/unit/core/test_launcher.py` (13), `tests/unit/services/test_peaks.py` (7),
`tests/integration/test_spa_routing.py` (17),
`tests/integration/test_engine_routes.py` (12), `engineSlice.test.ts` (10).
Job CI `Exécutable` : construction Linux + Windows, contrôle d'absence de la
pile ML dans l'artefact, puis démarrage réel du binaire et interrogation de
`/api/health`, `/api/songs`, `/api/engine` et du routage SPA.

**Écarts assumés par rapport au plan.**

| Point du plan | Ce qui a été fait | Pourquoi |
|---|---|---|
| `vite.config.ts` : `base: './'` | Laissé à `/` | Des chemins relatifs et un repli SPA sont contradictoires : sur `/chant/abc`, `./assets/x.js` se résout en `/chant/assets/x.js`, tombe sur le repli, et le navigateur reçoit du HTML avec un type MIME de script. |
| `static_dir` : repli sur `web_dir` | Pas de repli ; page d'explication | L'`index.html` des sources référence `/src/main.tsx` : le repli aurait produit une page blanche là où il faut dire « lancez `npm run build` ». |
| `extract_peaks` reste dans `audio_analyzer` | Déplacé dans `services/peaks.py`, réécrit sur ffmpeg | C'était le dernier lien entre l'affichage d'un chant et `librosa`. Sans ce changement, « la lecture fonctionne à 100 % sans moteur » était faux : plus de forme d'onde. |
| Installation du moteur = `pip install` | Idem, **mais** conditionnée à un Python 3.10+ présent sur le poste | Un binaire PyInstaller ne peut pas créer d'environnement virtuel avec lui-même. `GET /api/engine` expose `can_install` pour que l'interface ne propose pas un bouton sans effet. Piste de suite : embarquer `uv`, qui sait télécharger son propre interpréteur. |

**Travaux non prévus, rendus nécessaires.**

| Sujet | Détail |
|---|---|
| Délégation au moteur | Une fois le moteur dans un environnement séparé, il n'est plus importable. `asaph/core/engine.py` ajoute un protocole parent ↔ enfant (une ligne JSON par événement) et `stem_separator` / `audio_analyzer` s'y délèguent d'eux-mêmes. |
| Version unique | `asaph.__version__` devient la source unique ; `pyproject.toml` la lit dynamiquement. Il y en avait deux, déjà divergentes. |
| `UnavailableError` → 503 | Un composant absent n'est pas une erreur de traitement. Sans ce code, l'interface ne pouvait pas distinguer « installe-moi » de « quelque chose a cassé ». |
| Marqueur `requires_separation_engine` | La pile ML étant devenue optionnelle, les tests e2e d'import se sautent proprement sur une installation `[dev]` seule au lieu d'échouer sur un 503 légitime. |

**Défaut découvert en exécutant le binaire.** À l'arrêt, uvicorn restaure les
gestionnaires de signaux d'origine puis **se renvoie** le signal intercepté.
Avec le gestionnaire par défaut de SIGTERM, le processus meurt sur-le-champ :
aucun `finally` ne s'exécute, et le verrou d'instance survivait à son serveur.
Corrigé par `launcher.graceful_termination()`, verrouillé par un test. Aucun
test unitaire n'aurait pu le trouver — il fallait lancer l'exécutable.

**Risques.**
| Risque | Parade |
|---|---|
| PyInstaller + FastAPI/uvicorn : imports dynamiques manquants | Confirmé réel : les migrations `asaph.db.migrations.v00*` sont importées depuis une liste de chaînes et invisibles à l'analyse statique. Déclarées en `hiddenimports`, et le smoke-test CI les couvre. |
| Antivirus Windows bloque un `.exe` non signé | `--onedir` + `upx=False` + documentation ; signature repoussée post-v1.0 |
| L'install du moteur IA échoue (pas de réseau, pas de compilateur) | Message d'erreur actionnable + `can_install` évalué avant de proposer le bouton |

---

### Lot 2 — Extraction de l'AudioEngine ✅ **TERMINÉ**

**Objectif.** Sortir 100 % de Tone.js du store. Rendre le moteur testable.

**Périmètre.** `web/src/audio/**` (nouveau), `web/src/store/audioSlice.ts` (818 → ~250 l.),
`web/src/store/padSlice.ts` (545 → ~200 l.).

**Étapes.**
1. ✅ `audio/types.ts` : `SongAssets`, `LoadOptions`, `LoadResult`, `EngineEvent`.
2. ✅ `StemGraph.ts` : possède le graphe `Players → PanVol[] → masterFade → destination`.
   Une seule méthode `dispose()` qui garantit l'absence de fuite (testée par compteur).
3. ✅ `SongLoader.ts` : résolution d'URL et chargement. Remplace l'attente active
   (`setTimeout` de 30 ms sondant `players.loaded`) par une promesse sur les callbacks
   `onload`/`onerror` de Tone, avec `AbortSignal` à la place de `currentLoadId`.
4. ✅ `AudioEngine.ts` : machine à états `idle → loading → ready → playing → paused`,
   émetteur d'évènements typé.
5. ✅ `audioSlice` réécrit en couche mince. Toute variable de module mutable a disparu.
6. ✅ `padSlice` migré sur `audio/PadEngine.ts`, `setInterval(checkLoaded, 50)` supprimé.
7. ✅ `pendingPhase2Players` supprimé — son intention revient au Lot 4.

**Critères d'acceptation.**
- [x] `grep -r "from 'tone'" web/src --include=*.tsx` ne retourne **rien** — et plus
      largement, `grep -r "from 'tone'" web/src/store/` non plus.
- [x] `grep -rn "^let " web/src/store/audioSlice.ts` ne retourne rien.
- [~] Les tests de caractérisation du Lot 0 passent — **assertions inchangées**, chemin
      d'accès aux nœuds modifié (voir « écart » ci-dessous).
- [x] Après 10 `load()` successifs : 1 conteneur `Players`, 6 `Player`, 6 `PanVol`,
      1 `Volume` vivants — exactement les objets du chant courant.
- [~] `audioSlice.ts` : 818 → **475 lignes** (−42 %), dont 58 de déclaration d'interface
      et 102 de commentaires. La cible de 300 n'est pas atteinte.

**Écart assumé — les tests de caractérisation ont dû être touchés.**
Le critère « passent sans modification » est **incompatible** avec l'objectif du lot :
ces tests ont été écrits contre les internes du store (`state.stems[x].panVolNode`,
`state.masterFadeNode`), or c'est précisément ce que le lot fait disparaître. Parade
appliquée : **aucune assertion de comportement n'a changé**, seul le chemin d'accès aux
nœuds (`graph().channel(x)`, `master()`). Le seul test dont le sens a été inversé est
celui qui verrouillait la fuite du conteneur `Players`, désormais corrigée.

**Écart assumé — `audioSlice.ts` fait 475 lignes, pas 300.**
Ce qui restait après extraction du moteur : la persistance du mixage, la dérivation de
la position en sections et cues, et `loadSong`. Les CRUD de sections et de cues, qui
n'ont rien d'audio, ont été sortis dans `songDataSlice.ts` (161 l.) — c'est ce qui a
fait passer le fichier de 604 à 475. Descendre plus bas fragmenterait `loadSong`, seule
fonction qui orchestre pad, fondu, mixage et moteur : le gain serait un chiffre, la
perte serait de la cohérence. L'intention du critère est tenue : plus de Tone.js, plus
d'état de module, plus de fourre-tout.

**Écart assumé — trois évènements, pas six.**
`sectionchange` n'existe pas : une section est une donnée applicative que le moteur
ignore. `ended` non plus : la fin d'un chant se déduit de `time`, et l'émettre en plus
obligerait à dupliquer la même comparaison des deux côtés de la frontière. `error` non
plus : `load()` rejette, ce qui est déjà le canal d'erreur d'une promesse.

**Travaux imprévus.**
| Constat | Correction |
|---|---|
| Un échec de câblage laissait le moteur bloqué en `loading` pour toujours — trouvé par le premier test écrit sur la machine à états | `StemGraph.build` encadré, retour à `idle` avant de relayer l'erreur |
| Le mock Tone renvoyait la **destination** sur `connect()`, là où Tone renvoie la source : `new Player().connect(gain)` mémorisait le nœud de gain, pas le player. Le `padFilePlayer` de l'ancien `padSlice` désignait donc le mauvais objet, et n'était jamais libéré | `MockNode.connect()` renvoie `this`, conformément à Tone.js |
| `setMasterVolume` ne déclenchait aucune sauvegarde : le volume master n'était persisté que par ricochet | `_triggerMixerSave()` ajouté ; le `solo` entre aussi dans l'état sauvegardé |
| `settingsSlice` contournait l'ancien `disposePadAudio` par un `setTimeout(…, 100)` | `await stopPad()` puis `startPad(0)` |
| Trois blocs quasi identiques démarraient le pad (bascule manuelle, transition de chant, fin de chant) | Un seul `startPad(fadeInSeconds?)` |

**Résultat mesuré.**

| | Avant | Après |
|---|---|---|
| Tests frontend | 42 | **78** (33 caractérisation + 20 `AudioEngine` + 15 `PadEngine` + 10 moteur IA) |
| `audioSlice.ts` | 818 l. | **475 l.** |
| `padSlice.ts` | 545 l. | **286 l.** |
| Nouvelle couche `audio/` | — | 980 l., zéro import React/Zustand |
| Fichiers avec dette lint gelée | 17 (41 `any`) | **11 (26 `any`)** |
| Conteneurs `Players` fuités après 10 chants | 10 | **0** |
| Minuteries sans propriétaire | 3 (`setInterval` + 2 `setTimeout` de garde) | **0** |

**Validation manuelle** (navigateur réel, front compilé, bibliothèque de 5 chants) :
chargement et restauration du mixage persisté (6 panoramiques + volume master),
lecture automatique, pause figeant la tête de lecture, reprise, changement de chant
avec fondu, retour sur le chant précédent, navigation par sections (4 sauts vérifiés
à la seconde près). **Zéro erreur console.**

**Risque.** Régression silencieuse de comportement audio. *Parade appliquée* : le filet
du Lot 0 a tenu — le refactor est passé sans qu'aucune assertion de comportement ne
change — complété par la validation manuelle ci-dessus.

---

### Lot 3 — Deux écrans réels ✅ **TERMINÉ**

**Objectif.** Rendre concrète la promesse de STRATEGIE.md : PRÉPARER (samedi) et
JOUER (dimanche) sont deux interfaces, pas deux onglets.

**Périmètre.** `web/src/screens/**`, `App.tsx`, tous les composants existants
(déplacés, pas réécrits), `SettingsModal.tsx`.

**Étapes.**
1. ✅ Routeur minimal `wouter` : `/` → PRÉPARER, `/play` → JOUER, `/remote` réservé
   au Lot 7. Les 25 composants existants sont descendus sous `screens/prepare/`
   sans une ligne réécrite ; `components/` ne garde que `ui/` et `ErrorBoundary`.
2. ✅ **PRÉPARER** hérite de tout l'existant. Ajout : `▶ LANCER LE CULTE`, qui
   charge le premier chant prêt du setlist et bascule sur l'écran de scène.
3. ✅ **JOUER** construit à partir de zéro sur le budget fermé du principe P4.
4. ✅ **Verrouillage** par appui long de 2 s, Wake Lock API.
5. ✅ **Réglages** : `SettingsModal.tsx` (593 l.) éclaté en 7 fichiers, 8 réglages
   visibles, le reste sous « Avancé » replié.
6. ✅ Raccourcis clavier : `Espace`, `←/→`, `1‑6`, `L`, `P`, `N`, aide par `?`.

**Critères d'acceptation.**
- [x] Lancer le premier chant du setlist demande **≤ 2 clics** — mesuré à **1**,
      la lecture automatique enchaînant sur `LANCER LE CULTE`
      (`tests/ui/play-screen.spec.ts`, qui tolère le second clic si elle est coupée).
- [x] Aucun composant de `screens/play/` n'utilise de modale, de menu déroulant, de
      champ de saisie, d'infobulle ni de défilement horizontal — cinq interdits
      vérifiés par lecture du source en CI (`playBudget.test.ts`).
- [x] Toutes les cibles tactiles de JOUER mesurent ≥ 64 × 64 px — **18 cibles
      mesurées** dans Chrome sur le front construit.
- [x] `SettingsModal.tsx` n'existe plus ; le plus gros fichier de `settings/` fait
      **158 lignes**. Les deux points sont tenus par un test.
- [x] En mode verrouillé, un clic sur une zone non autorisée ne produit aucun effet —
      vérifié en jsdom et dans le navigateur.

**Écart assumé — les 8 réglages visibles ne sont pas ceux de la liste initiale.**
Le plan citait « thème, langue, dossier de données, préchargement » : aucun des
quatre n'existe dans `AppSettings`, et les inventer aurait demandé quatre
migrations backend pour des réglages sans effet. Les huit retenus sont ceux qu'on
touche réellement avant un culte : fondus d'entrée et de sortie par défaut, mode
de saut entre sections, modèle de séparation, volume du pad, source du pad, pad
automatique entre les chants, durée de fondu enchaîné. Le préchargement arrivera
avec le Lot 4, qui l'implémente.

**Écart assumé — l'aide `?` n'est pas une fenêtre.**
Une modale par-dessus l'écran de scène est précisément ce que le budget fermé
interdit : elle masque les commandes et demande un geste de plus pour revenir.
L'aide est un bandeau **dans le flux**, qui pousse le reste vers le haut.

**Travaux imprévus.**
| Constat | Correction |
|---|---|
| `SetlistBar` détenait sa propre liste de chants, récupérée une fois : revenir à un chant depuis la barre restaurait le mixage tel qu'il était à l'entrée dans le lecteur (défaut relevé au Lot 2) | Source unique : la bibliothèque du store. Après chaque écriture réussie (`mixer`, `fade`), `patchSong` recopie la modification dans l'objet `Song` en mémoire |
| `Tone.PanVol` naît en `channelCount: 1` / `channelCountMode: "explicit"` : chaque stem était replié en mono **avant** le panoramique (défaut relevé au Lot 2) | `channelCount = 2` sur le `Panner` interne, dans `StemGraph.build` |
| Le passage de `channelCountMode` à `"max"` ou `"clamped-max"` lève `NotSupportedError` dans Chrome sur un `StereoPannerNode` | Inutile : en mode explicite, `channelCount: 2` suffit. Mesuré, pas supposé |
| `src/components/SettingsModal.tsx` portait 5 `any` gelés, `SetlistBar.tsx` un `set-state-in-effect` | Les deux disparaissent avec la réécriture ; base gelée ramenée à **9 fichiers, 21 `any`** |

**Correction du repliement mono, mesurée.**
`OfflineAudioContext`, sinusoïde 440 Hz traversant un `PanVol` au centre, RMS du
rendu :

| Signal d'entrée | Avant | Après | Écart |
|---|---|---|---|
| canaux identiques | 0,500 | **0,707** | +3,01 dB |
| canaux en opposition de phase | 0,000 | **0,707** | silence total avant |

Le son change : c'est le seul changement de ce lot qui s'entende. Les stems
sortaient bien stéréo de la séparation ; ils étaient écrasés à l'entrée du
panoramique, et nulle part ailleurs.

**Résultat mesuré.**

| | Avant | Après |
|---|---|---|
| Tests frontend (vitest) | 78 | **101** |
| Tests d'interface (Playwright) | 0 | **4**, dans Chrome, sur le front construit |
| `App.tsx` | 95 l. | **50 l.** (routeur + amorçage) |
| Écran JOUER | — | 15 fichiers, **988 l.**, aucun dépassant 90 |
| `SettingsModal.tsx` | 593 l. | **0** — 7 fichiers, 778 l., le plus gros à 158 |
| Fichiers avec dette lint gelée | 11 (26 `any`) | **9 (21 `any`)** |
| Cibles tactiles de JOUER sous 64 px | — | **0 sur 18** |

**Validation manuelle** (navigateur réel, front compilé, copie isolée de la
bibliothèque de 5 chants) : ouverture → `LANCER LE CULTE` → grille de 10 sections
et lecture automatique ; saut de section par clic (mis en file, la section en cours
se termine) ; raccourcis `2`, `→`, `?` ; Doux et Boucle ; verrouillage par appui
long, sortie inopérante, déverrouillage, sortie par appui long ; puis, sur
PRÉPARER, panoramique modifié sur un chant, aller-retour par la setlist, valeur
retrouvée et conforme à la base. **Zéro erreur console.**

**Risque.** Perte de fonctionnalité perçue par l'auteur (qui est aussi un utilisateur
avancé). *Parade appliquée* : rien n'a été supprimé, tout est déplacé dans PRÉPARER —
les composants ont changé de dossier, pas de contenu.

---

### Lot 4 — Chargement instantané (3 j)

**Objectif.** Passer de « quelques secondes d'attente à chaque chant » à « instantané »,
et diviser par deux l'empreinte disque et réseau.

**Périmètre.** `asaph/services/transcode.py`, `asaph/routes/stems.py`, `asaph/config.py`,
`web/src/audio/SongLoader.ts`, `web/src/audio/OpfsCache.ts` (nouveau).

**Étapes.**
1. **Opus.** `ensure_encoded(song_dir, stem, codec)` remplace `ensure_ogg` :
   `-c:a libopus -b:a 128k -vbr on -application audio`. Route
   `GET /api/songs/{id}/stems/{stem}.opus`. `ensure_ogg` conservé pour Safari,
   sélectionné par le client via `MediaSource.isTypeSupported` / `canPlayType`.
   Gain mesuré attendu : ~35 Mo → ~18 Mo par chant.
2. **Chargement par priorité** (reprise de l'intention de `pendingPhase2Players`).
   `load()` prend `LoadOptions.priority: StemName[]`, dérivée du `mixer_state`
   persisté : les stems **non mutés** sont chargés et décodés d'abord, `ready` est
   émis dès qu'ils sont prêts, les stems mutés sont chargés en tâche de fond et
   branchés à chaud. Un stem démuté avant d'être prêt déclenche un chargement
   prioritaire avec indicateur visuel.
   Effet : 4 stems typiques au lieu de 6 → **−33 % de temps et de RAM au démarrage**.
3. **Cache OPFS.** `OpfsCache.ts` : `get(songId, stem)` / `put(...)` sur l'Origin
   Private File System, clé = `{songId}/{stem}.{codec}`, avec quota (`navigator.storage.estimate()`)
   et éviction LRU des chants hors setlist. Repli silencieux sur `fetch` réseau si
   OPFS indisponible.
4. **Préchargement du setlist.** À l'entrée dans JOUER, `engine.prefetch()` télécharge
   en OPFS **tous** les stems de **tous** les chants du setlist, en arrière-plan, avec
   une barre de progression discrète. Pendant la lecture du chant *n*, les stems du
   chant *n+1* sont **décodés** en mémoire si `navigator.deviceMemory ≥ 8`, sinon
   seulement mis en cache disque.
5. **Réglage « Préchargement »** : `agressif` (décode n+1) / `économe` (cache seul) /
   `désactivé`, par défaut `auto` selon `deviceMemory`.
6. **Purge des WAV.** Réglage « Conserver les WAV originaux » (défaut : non). Si non,
   les WAV sont supprimés après génération des peaks et de l'encodage ; l'export
   reconstruit depuis les stems compressés (`transcode.mixdown_stems` existe déjà).
   Gain : ~350 Mo → ~18 Mo par chant.

**Critères d'acceptation.**
- [ ] Chant de 4 min, setlist préchargé, réseau coupé : du clic à `isPlaying` en
      **< 800 ms** (mesuré par `performance.mark`, moyenne sur 10 essais, consigné).
- [ ] Premier chargement (sans cache) : `ready` émis en **< 3 s** sur connexion locale.
- [ ] RAM de l'onglet après chargement d'un chant de 4 min avec 4 stems actifs :
      **< 400 Mo** (Chrome Task Manager, valeur consignée avant/après).
- [ ] Empreinte disque d'un chant importé de 4 min : **< 25 Mo** avec purge WAV activée.
- [ ] Sur Safari 16 (sans Opus), la lecture fonctionne en Vorbis.
- [ ] Démuter un stem non encore chargé ne provoque ni erreur ni désynchronisation.

**Risque.** Désynchronisation lors du branchement à chaud d'un stem tardif.
*Parade* : les stems tardifs sont démarrés via `player.sync().start(0)` sur la
`Tone.Transport` déjà en cours — même horloge, pas de dérive. Test dédié : comparer
`player.now()` des 6 stems après branchement tardif, écart toléré < 1 ms.

---

### Lot 5 — Navigation musicale quantifiée (4 j)

**Objectif.** Transformer le saut de section d'un `seek()` brut en un geste musical.
C'est le différenciateur central face à Moises et Prime.

**Périmètre.** `asaph/audio_analyzer.py`, `asaph/db/migrations/v005_beatgrid.py`,
`asaph/models.py`, `web/src/audio/BeatGrid.ts`, `web/src/audio/AudioEngine.ts`.

**Étapes.**
1. **Grille persistée.** À l'import, `librosa.beat.beat_track` fournit les temps ;
   estimer les temps forts par autocorrélation de l'énergie sur 3/4 et 4/4. Stocker
   `{bpm, time_signature, beats: float[], downbeats: float[]}` dans une nouvelle
   colonne `beatgrid` (migration `v005`). Backfill des chants existants via
   `POST /api/songs/{id}/beatgrid/redetect`.
2. **Quantification.** `BeatGrid.nextBoundary(t, unit)` où `unit ∈ {beat, bar, section}`.
   `jumpToSection(id, mode)` avec `mode ∈ {immediate, next-beat, next-bar, finish-section}`.
   `SectionNavMode` existe déjà dans les types (`immediate | finish_first`) : on
   l'étend et on conserve `finish_first` comme défaut.
3. **Raccord audible.** Au point de saut : rampe de gain de 25 ms en sortie et
   25 ms en entrée sur le master (pas sur chaque stem — un seul nœud, coût nul),
   afin de supprimer le clic de discontinuité.
4. **Boucle musicale.** La boucle s'aligne sur les mesures : `loopStart` et `loopEnd`
   sont recalés sur le `downbeat` le plus proche. Compteur de tours affiché
   (`worshipSlice.loopCount` existe).
5. **Retour visuel d'attente.** Quand un saut est armé mais pas encore exécuté, la
   section cible pulse et un compte à rebours en temps musicaux s'affiche
   (« dans 3 temps »). `upcomingSectionId` existe déjà dans le store.
6. **Tempo live.** `worshipSlice.tempoAdjustment` (0,7–1,3) est aujourd'hui déclaré ;
   le brancher sur `Tone.Transport.bpm` avec `playbackRate` sur les players, et
   recalculer la grille par simple homothétie.

**Critères d'acceptation.**
- [ ] En mode `next-bar`, l'écart entre le moment du saut effectif et le downbeat
      théorique est **< 20 ms** (test automatisé sur grille synthétique).
- [ ] Aucun clic audible au raccord (validation à l'oreille + absence de discontinuité
      > 0,1 en amplitude sur un rendu `OfflineAudioContext`, testé).
- [ ] Une boucle de 8 mesures répétée 20 fois ne dérive pas de plus de 50 ms cumulés.
- [ ] La grille est détectée pour 100 % des chants importés, et re-détectable à la demande.
- [ ] Le curseur de tempo modifie la hauteur perçue le moins possible : documenter le
      choix (`playbackRate` simple pour v1.0, time-stretch renvoyé à v1.1).

**Risque.** La détection de temps forts par librosa est imparfaite sur du worship
rubato. *Parade* : la grille est **éditable** dans PRÉPARER (tap tempo + décalage de
phase), et le mode `immediate` reste toujours disponible comme échappatoire.

---

### Lot 6 — Worker de séparation robuste (3 j)

**Objectif.** Un import ne peut plus être perdu, ni saturer la machine, ni faire
attendre l'interface sur du polling.

**Périmètre.** `asaph/worker/` (nouveau), `asaph/routes/songs.py`, `asaph/routes/events.py`
(nouveau), `asaph/services/song_service.py`, `web/src/store/librarySlice.ts`,
`web/src/components/Library/ImportPanel.tsx`.

**Étapes.**
1. **File d'attente persistée.** La table `jobs` devient la file : statuts
   `queued → processing → done | error | cancelled`, colonnes `started_at`,
   `heartbeat_at`, `attempts`.
2. **Worker en processus séparé.** `python -m asaph.worker` : boucle qui prend le
   plus ancien `queued`, écrit un heartbeat toutes les 5 s, traite, met à jour.
   Concurrence = 1 par défaut (le GPU ne se partage pas), configurable.
   Le serveur le démarre au lifespan si le moteur IA est présent.
3. **Reprise au démarrage.** Au lifespan : tout job `processing` dont le heartbeat
   date de plus de 60 s repasse `queued` avec `attempts += 1` ; au-delà de 3 tentatives,
   `error` avec message explicite. Corrige D6.
4. **SSE.** `GET /api/events/jobs` : flux `text/event-stream` de la progression.
   Le frontend remplace `setInterval(pollPreview, 2000)` par une `EventSource` avec
   reconnexion automatique et repli sur polling si le flux échoue.
5. **Déduplication par empreinte.** Hash SHA-256 du fichier source à l'import ; si un
   chant partage l'empreinte, proposer « Ce chant est déjà dans votre bibliothèque »
   plutôt que de relancer 8 minutes de GPU.
6. **Import par lot** : sélection multiple de fichiers, chacun devient un job ;
   l'UI affiche une file lisible avec position et ETA.
7. **Annulation** : `DELETE /api/jobs/{id}` interrompt proprement le sous-processus.

**Critères d'acceptation.**
- [ ] Tuer le serveur pendant une séparation, le relancer : le job reprend
      automatiquement en moins de 60 s.
- [ ] 5 fichiers importés d'un coup : traités séquentiellement, la machine reste
      utilisable, l'UI affiche la file correctement.
- [ ] Zéro appel de polling sur `/api/jobs/{id}` dans le parcours nominal
      (vérifié par log réseau).
- [ ] Réimporter deux fois le même fichier ne lance qu'une séparation.
- [ ] L'annulation libère la mémoire GPU (vérifié par `nvidia-smi` avant/après).

**Risque.** Le worker en sous-processus complique le packaging du Lot 1.
*Parade* : le worker est lancé via le venv `data_dir/engine/`, pas via le binaire — il
n'est donc jamais gelé par PyInstaller.

---

### Lot 7 — Contrôle sans écran (3 j)

**Objectif.** Rendre Asaph pilotable les mains sur l'instrument. C'est le lot qui fait
passer Asaph d'« app qu'on surveille » à « instrument qu'on joue ».

**Périmètre.** `asaph/routes/remote.py` (nouveau), `web/src/screens/RemoteScreen.tsx`,
`web/src/audio/MidiController.ts`.

**Étapes.**
1. **Télécommande téléphone.**
   - `GET /remote` sert une page ultra-légère (même bundle, route dédiée).
   - WebSocket `/api/remote/ws` : le poste principal publie son état, la télécommande
     envoie des commandes. Le serveur n'est qu'un relais, l'audio reste sur le poste.
   - Appairage par code à 4 chiffres affiché dans PRÉPARER + QR code contenant
     l'URL LAN (`http://192.168.x.x:PORT/remote?c=1234`).
   - 4 boutons plein écran : Section suivante · Doux/Plein · Boucle · Pad.
   - Si le WebSocket tombe : bandeau rouge, reconnexion automatique, aucune action perdue
     silencieusement.
2. **Web MIDI.** `MidiController.ts` : détection des entrées, page d'apprentissage
   « appuyez sur la pédale à assigner » dans PRÉPARER, mapping persisté en base.
   Actions assignables identiques aux raccourcis clavier du Lot 3.
   Chrome/Edge/Firefox ≥ 108 ; Safari non supporté → message clair.
3. **Pédale USB générique** : la plupart émulent un clavier ; couvert par les
   raccourcis existants. Documenter les modèles testés.

**Critères d'acceptation.**
- [ ] Un téléphone sur le même Wi-Fi scanne le QR, entre le code, et pilote la lecture
      avec une latence **< 150 ms** (mesurée aller-retour).
- [ ] Couper le Wi-Fi du téléphone n'interrompt pas la lecture sur le poste principal.
- [ ] Une pédale MIDI 2 boutons pilote « section suivante » et « doux/plein » après
      apprentissage, et le mapping survit à un redémarrage.
- [ ] La page `/remote` pèse < 60 ko gzip et fonctionne sur un Android de 2019.

**Risque.** Le pare-feu Windows bloque les connexions LAN entrantes. *Parade* :
détection au démarrage + instruction précise ; repli documenté sur le mode clavier.

---

### Lot 8 — Pré-vol et garantie dimanche (2 j)

**Objectif.** Rendre l'échec impossible ou, à défaut, visible **avant** le culte.

**Périmètre.** `web/src/screens/prepare/PreflightPanel.tsx`, `web/src/sw.ts`,
`web/src/store/persistence.ts`, `asaph/routes/health.py`.

**Étapes.**
1. **Écran de pré-vol**, accessible depuis PRÉPARER et proposé automatiquement à
   l'entrée dans JOUER. Vérifie et affiche :
   - chants du setlist tous en statut `ready` ;
   - stems tous présents en cache OPFS (n/total, avec bouton « Tout précharger ») ;
   - sortie audio active et son nom (`AudioContext.sinkId` / `enumerateDevices`) ;
   - test de son : 2 s de bruit rose à volume réglé, avec vumètre ;
   - niveau de batterie (`getBattery()`) et alerte si < 50 % sans secteur ;
   - espace disque restant ;
   - état de la télécommande si appairée.
2. **PWA / hors ligne.** Service worker précachant le bundle + `index.html`.
   Une fois le setlist préchargé, JOUER fonctionne backend arrêté : les écritures
   (mixer, sections) sont mises en file dans IndexedDB et rejouées au retour.
3. **Reprise après crash.** Persistance dans `localStorage` à chaque transition
   d'état significative (chant courant, position, mutes, setlist). Au démarrage,
   si un état de moins de 4 h existe : « Reprendre le culte à *10 000 Reasons*,
   2:14 ? [Reprendre] [Recommencer] ».
4. **Résilience audio.** Écouter `AudioContext.onstatechange` et le changement de
   périphérique de sortie : si le casque est débranché, ne pas mourir — reconnecter
   sur le périphérique par défaut et le signaler.
5. **Garde-fous UI.** Confirmation par appui long pour toute action destructive dans
   JOUER ; `beforeunload` actif pendant la lecture.

**Critères d'acceptation.**
- [ ] Arrêter complètement le backend pendant un culte simulé : la lecture continue,
      les 4 chants suivants se lancent, aucune erreur visible.
- [ ] `kill -9` du navigateur puis relance : la reprise est proposée et exacte à ±1 s.
- [ ] Débrancher le casque en cours de lecture : le son bascule sans arrêt ni crash.
- [ ] Le pré-vol détecte correctement un chant dont un stem manque sur disque
      (test : suppression manuelle d'un `.opus`).

---

### Lot 9 — Nettoyage (1 j)

**Objectif.** Retirer le poids mort révélé par les lots précédents.

**Étapes et justifications.**

| Élément | Action | Justification |
|---|---|---|
| `asaph/web-legacy/` | Supprimer | Remplacé par le front React depuis longtemps |
| `config.py:105-127` (constantes de rétro-compat) | Supprimer après migration des références | Le commentaire du fichier le prévoit déjà |
| Pan par stem (`PanKnob.tsx`, `StemState.pan`) | Retirer de JOUER, conserver dans PRÉPARER | Personne ne panoramise un dimanche matin |
| `stem_separator._extract_audio` | Supprimer | Duplique `services/transcode.extract_audio` |
| `2026-04-10-…-implement-the-following-plan.txt` (43 ko), `Magenta_RT.md`, `OPTIMIZATIONS.md` à la racine | Déplacer sous `docs/archive/` | La racine doit être lisible |
| `coverage.run.omit` de `pyproject.toml` | Réduire | 8 modules exclus dont `routes/*` : la couverture affichée est optimiste |
| Route de rétro-compat `POST /api/songs/preview` (`server.py:112-114`) | Supprimer | Aucun client ne l'appelle plus |

**Critères d'acceptation.**
- [ ] `ruff check .` et `npm run lint` sans avertissement.
- [ ] Couverture backend ≥ 80 % avec `omit` réduit à `__main__.py` seul.
- [ ] `git ls-files | wc -l` diminue.

---

## 5. Ordre d'exécution et dépendances

```
Lot 0 (filet)
  └─► Lot 1 (exécutable) ──────────────────────────┐   ← livrable public v0.3
        └─► Lot 2 (AudioEngine)                     │
              ├─► Lot 3 (2 écrans) ─────────────────┤   ← livrable v0.4
              ├─► Lot 4 (chargement instantané) ────┤
              │     └─► Lot 5 (quantification) ─────┤   ← livrable v0.5
              └─► Lot 7 (télécommande) ─────────────┤
        └─► Lot 6 (worker)  [indépendant de 2]      │
                                                     └─► Lot 8 (pré-vol) ─► Lot 9 ─► v1.0
```

**Chemin critique** : 0 → 1 → 2 → 4 → 5 → 8. Les lots 3, 6 et 7 sont parallélisables.

**Jalons publics.**

| Version | Lots | Promesse |
|---|---|---|
| v0.3 | 0, 1 | « Asaph s'installe » |
| v0.4 | 2, 3 | « Asaph se joue le dimanche » |
| v0.5 | 4, 5, 6 | « Asaph est instantané et musical » |
| v1.0 | 7, 8, 9 | « Asaph ne tombe pas » |

**Règle de validation** : chaque jalon est testé lors d'un culte réel avant de passer
au suivant, conformément au cycle décrit dans METHODOLOGIE.md.

---

## 6. Tableau de bord des métriques

Toutes les valeurs « après » sont à mesurer et consigner dans ce tableau au fil des lots.
Une case vide bloque la clôture du lot correspondant.

| Métrique | Avant (mesuré) | Cible | Lot | Après |
|---|---|---|---|---|
| Prérequis d'installation | Python + Node + venv + 2 terminaux | double-clic | 1 | **double-clic** ✅ (ffmpeg reste requis) |
| Taille de l'artefact lecteur | n/a | < 120 Mo | 1 | **64 Mo** ✅ |
| Modules chargés au démarrage serveur | torch + librosa | ni l'un ni l'autre | 1 | **aucun des deux** ✅ |
| Démarrage serveur | ~5 s | < 1,5 s | 1 | **~50 ms** (binaire, à froid) ✅ |
| Lignes de `audioSlice.ts` | 818 | < 300 | 2 | **475** (−42 %) — cible non atteinte, écart documenté |
| Tests frontend | 0 | ≥ 30 | 0, 2, 3 | **101** vitest + **4** Playwright ✅ |
| Tests backend verts | 134 (+2 échecs, 8 erreurs) | 100 % verts | 0 | **244, 0 échec** ✅ |
| Couverture backend | 87,3 % | ≥ 80 % | 0 | **90,6 %** ✅ |
| Gates CI bloquants | 1 (pytest) | 4 | 0, 3 | **5 + smoke-test binaire** ✅ |
| Clics pour lancer le 1er chant | 4–5 | ≤ 2 | 3 | **1** ✅ |
| Chargement d'un chant (cache chaud) | ~3–6 s | < 800 ms | 4 | |
| Chargement d'un chant (à froid) | ~3–6 s | < 3 s | 4 | |
| RAM par chant de 4 min | ~508 Mo | < 400 Mo | 4 | |
| Disque par chant de 4 min | ~385 Mo | < 25 Mo | 4 | |
| Précision du saut de section | non quantifié | < 20 ms du downbeat | 5 | |
| Job perdu après crash serveur | 100 % | 0 % | 6 | |
| Latence de la télécommande | n/a | < 150 ms | 7 | |
| Fonctionnement backend arrêté | impossible | setlist complet | 8 | |
| Couverture backend (omit réduit) | 80 % (8 modules exclus) | ≥ 80 % réel | 9 | |

---

## 7. Décisions d'architecture

**ADR-01 — Pas de Tauri pour la v1.0.**
PLAN.md prévoit Tauri. On le repousse : PyInstaller + navigateur système livre la même
valeur utilisateur (double-clic) pour un tiers du travail, sans introduire Rust dans la
chaîne de build. Tauri redevient pertinent quand Android arrive (v1.1+). Le Lot 1 ne
crée aucune dette bloquante : le front reste une SPA statique, le backend une API HTTP.

**ADR-02 — Le moteur IA est un composant optionnel installable, pas un composant embarqué.**
Empaqueter torch dans le binaire donnerait 2,5 Go et des heures de débogage
PyInstaller/CUDA. Séparer permet un lecteur léger, aligne avec la stratégie « séparation
distante pour Android » de PLAN.md, et rend l'app utilisable immédiatement après
téléchargement (avec des chants importés ailleurs ou via une bibliothèque exportée).

**ADR-03 — Web Audio reste la base, pas `<audio>`.**
Le streaming par `HTMLMediaElement` démarrerait plus vite mais interdit la synchronisation
échantillon près entre 6 pistes, qui est la raison d'être du produit. On garde
Tone.Transport et on résout la latence par le préchargement (Lot 4), pas par le streaming.

**ADR-04 — Opus 128 kbps stéréo.**
Vorbis q6 (~192 kbps) est surdimensionné pour une diffusion en salle. Opus 128 est
perceptuellement équivalent pour la moitié du poids, avec un décodage plus rapide.
Vorbis reste servi en repli pour Safari < 17.5.

**ADR-05 — SSE plutôt que WebSocket pour la progression des jobs.**
Unidirectionnel, reconnexion native, traverse les proxys, trivial en FastAPI.
Le WebSocket est réservé à la télécommande, qui est réellement bidirectionnelle.

**ADR-06 — `wouter` plutôt que `react-router`.**
2 ko contre 20 ko pour trois routes. Le budget de la page `/remote` (< 60 ko) ne
supporte pas react-router.

**ADR-07 — Les WAV sont supprimés par défaut après import.**
Ils ne servent qu'aux peaks (générés une fois) et à l'export (reconstructible via
`mixdown_stems`, déjà implémenté). Conserver 350 Mo par chant sur le disque d'une
église n'est pas défendable. Réglage réversible pour l'utilisateur avancé.

---

## 8. Registre des risques

| # | Risque | P | I | Parade | Lot |
|---|---|---|---|---|---|
| R1 | PyInstaller casse sur un import dynamique d'uvicorn | H | H | Smoke-test du binaire en CI à chaque commit | 1 |
| R2 | Régression audio silencieuse pendant le refactor | M | H | Lot 0 obligatoire avant Lot 2 ; validation manuelle par checklist de PR | 2 |
| R3 | Détection de temps forts imprécise sur du rubato | H | M | Grille éditable + tap tempo ; mode `immediate` toujours disponible | 5 |
| R4 | OPFS indisponible ou quota dépassé | M | M | Repli transparent sur `fetch` réseau ; éviction LRU ; pré-vol qui alerte | 4 |
| R5 | Pare-feu Windows bloque la télécommande | H | M | Détection + instructions ; le clavier reste le mode nominal | 7 |
| R6 | Le périmètre de JOUER regonfle au fil des lots | H | H | Principe P4 appliqué en revue de PR : tout ajout nomme sa suppression | 3–8 |
| R7 | Pas de machine Windows/macOS pour tester les artefacts | M | M | Runners GitHub Actions pour le build ; recruter un testeur Windows tôt | 1 |
| R8 | Absence d'utilisateurs réels autres que l'auteur | H | H | Livrer v0.3 à 3 églises dès le Lot 1 ; le reste du plan est piloté par leurs retours | tous |

R8 est le risque dominant. **Le plan est délibérément ordonné pour que le premier
livrable installable arrive au bout de 5 jours**, et non à la fin.

---

## 9. Conventions de travail

- **Une branche par lot** : `refonte/lot-N-nom`, PR vers `market-ready`, squash.
- **Commits** : convention existante du dépôt (`feat:`, `perf:`, `chore:`, `test:`),
  message en français.
- **Definition of Done d'un lot** :
  1. tous les critères d'acceptation cochés dans ce document ;
  2. métriques du §6 mesurées et inscrites ;
  3. `pytest` + `npm test` + `npm run lint` + `npm run build` verts ;
  4. `docs/CHANGELOG.md` mis à jour ;
  5. essai manuel sur un chant réel de bout en bout.
- **Ce document est vivant** : les cases se cochent, les métriques se remplissent, les
  ADR s'ajoutent. Il est la source de vérité de la refonte.

---

## 10. Prochaine action

**Lot 4** : chargement instantané. Les lots 0 à 3 sont terminés — le harnais
existe, il y a un artefact qu'on peut donner à une église, le moteur audio est
sorti du store, et les deux écrans de STRATEGIE.md existent pour de bon.

Ce qui reste visible à l'usage, c'est l'attente : trois à six secondes entre le
clic sur un chant et le premier son, et environ 500 Mo de RAM par chant. C'est
maintenant le seul défaut que remarque quelqu'un qui se sert d'Asaph un dimanche
matin.

**Les deux corrections héritées du Lot 2 sont faites :**
- la source des objets `Song` est unifiée sur la bibliothèque du store, et chaque
  écriture réussie y est recopiée : un mixage modifié survit à un aller-retour
  par la setlist ;
- le repliement mono à l'entrée du panoramique est corrigé (`channelCount = 2`),
  mesuré à +3,01 dB sur des canaux identiques et à la fin d'une annulation totale
  sur des canaux opposés. **Ce changement s'entend : à écouter avant de livrer.**

**En parallèle, à faire avant de livrer la v0.3 à des églises :**
- construire l'artefact Windows et le vérifier sur un poste réel (SmartScreen,
  chemins avec accents, ffmpeg absent) ;
- écrire la page d'installation destinée à un non-technicien (décompresser où,
  que faire du message SmartScreen, comment installer ffmpeg).
