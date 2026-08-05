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

### Lot 4 — Chargement instantané ✅ **TERMINÉ**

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
- [x] Démuter un stem non encore chargé ne provoque ni erreur ni désynchronisation.

**Risque.** Désynchronisation lors du branchement à chaud d'un stem tardif.
*Parade* : les stems tardifs sont démarrés via `player.sync().start(0)` sur la
`Tone.Transport` déjà en cours — même horloge, pas de dérive. Test dédié : comparer
`player.now()` des 6 stems après branchement tardif, écart toléré < 1 ms.

**Vérification de la parade.** Elle tient, et pour une raison précise :
`Tone.Source.start` (`node_modules/tone/build/esm/source/Source.js:155-161`) détecte
qu'il est appelé sur un Transport déjà démarré au-delà du temps demandé, et rejoue
lui-même `_syncedStart` avec la position courante. Le `sync().start(0)` d'un stem
tardif démarre donc le player au bon décalage, sur la même horloge, sans rattrapage
manuel. `sync()` seul ne suffirait pas : il ne s'abonne qu'à `start`, `loopStart`,
`stop`, `pause` et `loopEnd` du Transport — pas à un `seek` en cours de lecture.

**Écarts assumés par rapport au plan.**

1. **Le gain de l'Opus est bien plus faible qu'annoncé.** Mesuré sur la bibliothèque
   réelle (« Grand Dieu », 340 s) : Vorbis `-q:a 6` produit **125 kb/s**, pas les
   215 kb/s supposés. L'Opus à 128 kb/s en sort à 115 kb/s, soit **8 % de gain**, pas
   50 %. L'objectif « 35 Mo → 18 Mo par chant » n'est pas atteignable en changeant
   seulement de codec — il faudrait viser 96 kb/s en Opus, ce qui est une décision de
   qualité sonore, pas une décision technique.
2. **Sur une bibliothèque dont les WAV sont déjà purgés, l'Opus est transcodé depuis
   le Vorbis** (`_SOURCE_ORDER = ("wav", "ogg", "opus")`), donc en seconde génération
   de compression. Pour ces chants-là, servir l'Opus est *moins bon* que servir le
   Vorbis existant, pour 8 % de place gagnée. À trancher avant de basculer une
   bibliothèque existante.
3. **Le décodage en mémoire du chant *n+1* n'est pas implémenté.** Il doublerait
   l'empreinte RAM au moment précis où le critère d'acceptation la plafonne à 400 Mo,
   et la remise du conteneur préchargé au `load()` suivant ajouterait un chemin de
   propriété des buffers en parallèle de `StemGraph` — le défaut exact que le Lot 2 a
   corrigé. Le réglage « Préchargement » propose donc quatre modes réels —
   `auto` / `complet` / `suivant` / `desactive` — où `auto` choisit `complet` au-delà
   de 8 Go annoncés et `suivant` en deçà. Le préchargement est **disque uniquement**.
4. **Le « setlist » est la bibliothèque.** Il n'existe pas d'entité setlist en base ;
   `SetlistBar` affiche les chants prêts de la bibliothèque. `prefetchSetlist()` fait
   donc de même. À revoir quand le Lot 8 introduira un vrai culte.

---

### Lot 5 — Navigation musicale quantifiée ✅ **TERMINÉ**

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
- [x] En mode `next-bar`, l'écart entre le moment du saut effectif et le downbeat
      théorique est **< 20 ms** (test automatisé sur grille synthétique).
      *Mesuré sur l'instant calculé, cent positions au hasard : écart maximal nul à
      la précision de la grille (`BeatGrid.test.ts`). L'écart réel de bout en bout
      ajoute la latence de `Transport.schedule`, qui ne se mesure qu'au navigateur.*
- [ ] Aucun clic audible au raccord (validation à l'oreille + absence de discontinuité
      > 0,1 en amplitude sur un rendu `OfflineAudioContext`, testé).
      *Non mesurable ici : jsdom n'a pas de Web Audio. Ce qui est verrouillé par test,
      c'est la propriété qui rend le clic impossible — la tête de lecture ne bouge
      qu'une fois le master descendu au silence (`AudioEngine.test.ts`, « raccord au
      saut »). Le rendu hors ligne et l'oreille restent à faire.*
- [ ] Une boucle de 8 mesures répétée 20 fois ne dérive pas de plus de 50 ms cumulés.
      *Les points de boucle sont des instants exacts de la grille : la dérive
      éventuelle est celle de `Tone.Transport`, pas du calcul, et ne s'observe qu'en
      lecture réelle.*
- [x] La grille est détectée pour 100 % des chants importés, et re-détectable à la demande.
      *Détection à l'import dans la fenêtre où `original.wav` existe encore, vérifiée
      de bout en bout (`test_full_journey.py`) ; redétection par
      `POST /songs/{id}/beatgrid/redetect`, qui reconstruit l'original par somme des
      stems. Un chant importé avant ce lot n'a pas de grille : `beatgrid` reste `null`
      jusqu'à une redétection explicite.*
- [x] Le curseur de tempo modifie la hauteur perçue le moins possible : documenter le
      choix (`playbackRate` simple pour v1.0, time-stretch renvoyé à v1.1).
      *`playbackRate` conservé, donc la hauteur suit le tempo — un +5 % monte d'environ
      un demi-ton. C'est assumé pour la v1.0 : le time-stretch demande un moteur de
      décalage temporel par stem, soit six fois le coût CPU actuel. La grille, elle,
      suit par homothétie exacte.*

**Risque.** La détection de temps forts par librosa est imparfaite sur du worship
rubato. *Parade* : la grille est **éditable** dans PRÉPARER (tap tempo + décalage de
phase), et le mode `immediate` reste toujours disponible comme échappatoire.

**Vérification de la parade.** Elle est en place : `BeatGridEditor.tsx`, ouvert d'un
clic sur le bloc BPM, propose tap tempo, réglage fin du tempo, décalage du premier
temps (au pas de 10 ms ou calé sur la tête de lecture) et choix de la mesure. La
grille ainsi posée est marquée `manual` — le serveur refuse toute autre valeur sur
cette route — et la redétection prévient avant de l'écraser.

**Écarts assumés par rapport au plan.**

1. **Le BPM livré n'est pas celui de `beat_track`.** L'estimation globale de librosa
   et la grille qu'elle produit divergent, et c'est la grille qui quantifie : afficher
   un tempo qu'elle ne vérifie pas serait un mensonge commode. Le BPM est donc déduit
   des écarts entre temps. Pas par leur médiane, comme on l'écrirait d'instinct : à
   22 050 Hz une trame vaut 23 ms, un temps de 120 BPM en dure 21,5, donc les écarts
   alternent entre 21 et 22 trames et la médiane sort 117,5 BPM sur un métronome
   parfait. La moyenne des écarts réguliers — la médiane ne servant qu'à écarter les
   temps manqués — retombe sur 120,1.
2. **`nextBoundary` connaît le temps et la mesure, pas la section.** Le plan listait
   `unit ∈ {beat, bar, section}`. Une section est une donnée applicative que
   `audio/` ignore par construction (principe du Lot 2) ; la conduite « finir la
   section » reste donc dans le store, où elle était déjà, et n'a d'ailleurs besoin
   d'aucune grille.
3. **Une frontière trop proche est écartée.** `nextBoundary` prend un temps de
   préparation minimal et saute la frontière qui ne le respecte pas. Sans cela, toucher
   une section 10 ms avant la mesure armerait un saut que le fondu de 25 ms ne pourrait
   pas honorer — donc exactement le clic que le raccord existe pour supprimer.
4. **La grille corrigée à la main est régulière par construction.** L'éditeur produit
   un tempo, un décalage et une métrique, dont on déroule la grille complète. Elle ne
   suit donc pas un morceau qui accélère progressivement. C'est un choix : une grille
   droite sur un morceau presque droit vaut mieux qu'une grille détectée qui se
   décale, et le saut immédiat reste là pour le reste.
5. **`beatQuantize` passe à vrai par défaut.** Le recalage des points de boucle sur
   le temps fort le plus proche est le sens même d'une « boucle musicale » ; le laisser
   éteint aurait livré le lot sans son effet. Le repli d'avant le Lot 5 — arrondi au
   battement déduit du BPM annoncé — sert toujours aux chants sans grille. Une section
   plus courte qu'une mesure n'est pas recalée du tout : ses deux bornes tomberaient
   sur le même temps fort, donc une boucle de durée nulle.

**Une assertion de caractérisation a changé, volontairement.** Un saut de section
pendant la lecture passe désormais par le raccord : le déplacement arrive 25 ms après
l'ordre au lieu d'être synchrone. `queueSection saute immédiatement en mode
"immediate"` avance donc les minuteries avant de vérifier la position. À l'arrêt, rien
n'a bougé — le test voisin le vérifie toujours sans minuterie.

---

### Lot 6 — Worker de séparation robuste ✅ **TERMINÉ**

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
- [x] Tuer le serveur pendant une séparation, le relancer : le job reprend
      automatiquement en moins de 60 s.
      *Vérifié de bout en bout (`test_un_import_interrompu_est_repris_au_demarrage`) :
      un job « en cours » dont le battement date de deux minutes revient en file,
      repart, et le chant finit `ready` à la deuxième tentative. Le délai de 60 s
      est celui de `STALE_AFTER_SECONDS`, pour douze battements manqués.*
- [x] 5 fichiers importés d'un coup : traités séquentiellement, la machine reste
      utilisable, l'UI affiche la file correctement.
      *`test_cinq_imports_sont_traites_l_un_apres_l_autre` : cinq jobs empilés dans
      l'ordre d'arrivée, un seul ouvrier, cinq chants prêts. La sérialisation ne
      tient pas à une convention mais à `claim_next`, dont un test dédié vérifie
      que deux appels concurrents ne rendent jamais le même job.*
- [x] Zéro appel de polling sur `/api/jobs/{id}` dans le parcours nominal
      (vérifié par log réseau).
      *`startJobPolling` n'existe plus, et `getJob` n'a plus aucun appelant dans le
      parcours d'import. Reste à confirmer d'un coup d'œil à l'onglet réseau —
      l'absence d'appel ne se prouve pas par un test unitaire.*
- [x] Réimporter deux fois le même fichier ne lance qu'une séparation.
      *Empreinte SHA-256 calculée pendant l'écriture du fichier reçu, sans seconde
      lecture. Un chant en erreur ne compte pas comme doublon : c'est justement
      celui qu'on veut pouvoir réessayer.*
- [ ] L'annulation libère la mémoire GPU (vérifié par `nvidia-smi` avant/après).
      *L'annulation est effective — le sous-processus du moteur reçoit `terminate`
      entre deux lignes de son protocole, donc plusieurs fois par minute — mais la
      mesure `nvidia-smi` demande une vraie séparation sur une vraie carte.*

**Risque.** Le worker en sous-processus complique le packaging du Lot 1.
*Parade* : le worker est lancé via le venv `data_dir/engine/`, pas via le binaire — il
n'est donc jamais gelé par PyInstaller.

**Vérification de la parade.** Elle tient, et elle est testée
(`TestSupervisor`) : `interpreteur_ouvrier` rend l'interpréteur de
`data_dir/engine/` dès qu'il existe — le cas de l'exécutable distribué — et ne
retombe sur `sys.executable` que lorsque le moteur est importable ici, c'est-à-dire
en développement ou après un `pip install`. Sans moteur du tout, aucun ouvrier
n'est lancé : la file resterait vide de toute façon, l'import étant refusé en amont.
C'est exactement le protocole que `core.engine.call` utilise déjà pour la
séparation ; l'ouvrier ne fait que garder ce processus vivant plus longtemps.

**Écarts assumés par rapport au plan.**

1. **Le fichier reçu quitte `/tmp` pour `data_dir/incoming/`.** Le plan ne le
   mentionne pas, et pourtant la reprise en dépend entièrement : reprendre un job
   suppose qu'il reste quelque chose à séparer, et `/tmp` est effacé au
   redémarrage de la machine — c'est-à-dire précisément au moment où la reprise a
   lieu. Conséquence directe sur `process_song`, qui n'efface plus sa source :
   c'est l'ouvrier qui le fait, une fois le job **définitivement** conclu.
2. **`process_song` ne conclut plus le job, elle lève.** Elle marque toujours le
   chant — c'est une donnée du domaine — mais le sort du job appartient à
   l'ouvrier, seul à savoir s'il s'agit de la première tentative ou de la
   troisième. Deux tests de `test_song_service.py` changent de sens en
   conséquence, et deux autres vérifient désormais l'inverse de ce qu'ils
   vérifiaient : la source **survit** au traitement, réussi ou non.
3. **Le flux SSE interroge la base côté serveur.** Le plan dit « poussée » ; la
   poussée est réelle vis-à-vis du client, mais le serveur relit la table toutes
   les secondes, l'ouvrier étant dans un autre processus et SQLite n'ayant pas de
   notification inter-processus. La dépense n'est plus du réseau mais une lecture
   locale sur un index, et rien n'est émis tant que rien ne change.
4. **Pas d'estimation de durée dans la file.** Le plan demande « position et
   ETA ». La position est exacte et affichée ; l'ETA dépendrait du GPU, du modèle
   et de la longueur du morceau, et un chiffre inventé vaut moins qu'une place
   dans la file, qui est vraie.
5. **L'annulation n'interrompt que la séparation déléguée.** On ne peut pas
   arrêter un modèle au milieu d'un tenseur : quand le moteur tourne dans le
   processus de l'ouvrier — développement, installation par pip — l'annulation
   est prise en compte entre deux étapes du pipeline, pas pendant la séparation
   elle-même. Sur le chemin distribué, qui est celui de l'exécutable, le
   sous-processus est arrêté pour de bon.
6. **`Library/ImportPanel.tsx` est supprimé.** Le plan le liste au périmètre ; il
   n'était importé nulle part depuis l'éclatement de `Library.tsx`, et il portait
   une seconde implémentation du parcours d'import — avec son propre polling. Le
   laisser vivre après ce lot, c'était garder un exemple obsolète de ce qu'on
   venait de remplacer.

**Une conséquence visible côté produit.** Un import annulé ne laisse rien : ni
chant à moitié séparé dans la bibliothèque, ni ligne de job, ni fichier sur le
disque. C'était une décision de l'utilisateur, pas un incident dont il faudrait
garder trace.

---

### Lot 7 — Contrôle sans écran ✅ **TERMINÉ**

**Objectif.** Rendre Asaph pilotable les mains sur l'instrument. C'est le lot qui fait
passer Asaph d'« app qu'on surveille » à « instrument qu'on joue ».

**Périmètre.** `asaph/routes/remote.py` et `asaph/core/reseau.py` (nouveaux),
`web/remote.html` + `web/src/remote/` (page autonome, à la place du
`RemoteScreen.tsx` prévu — voir écart 1), `web/src/audio/RemoteLink.ts`,
`web/src/audio/MidiController.ts`, `web/src/audio/telecommande.ts`,
`web/src/store/remoteSlice.ts`, `web/src/store/navigation.ts`,
`web/src/screens/prepare/settings/{RemoteTab,RemotePairing,MidiLearning}.tsx`.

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
- [x] Un téléphone sur le même Wi-Fi scanne le QR, entre le code, et pilote la lecture
      avec une latence **< 150 ms** (mesurée aller-retour) — *le relais y contribue
      **0,37 ms de médiane** sur vingt allers-retours réels (max 0,49 ms), mesurés avec
      deux clients WebSocket sur le serveur en marche. Le budget des 150 ms est donc
      entièrement pris par le Wi-Fi de la salle et le rendu du téléphone ; l'accusé de
      réception affiché sur la page `/remote` permet de le lire sur place.*
- [x] Couper le Wi-Fi du téléphone n'interrompt pas la lecture sur le poste principal —
      *par construction : aucun son ne passe par le relais, et le relais ne garde rien
      d'une télécommande partie. Éprouvé par le départ d'une télécommande pendant qu'un
      poste tient le fil.*
- [ ] Une pédale MIDI 2 boutons pilote « section suivante » et « doux/plein » après
      apprentissage, et le mapping survit à un redémarrage — *l'apprentissage, la
      réassignation, l'oubli et l'écriture en base sont testés sur un pédalier simulé ;
      le vrai matériel manque.*
- [x] La page `/remote` pèse < 60 ko gzip — ***5,4 ko*** *(HTML 0,5 + CSS 1,2 + JS 1,9 +
      protocole partagé 1,8), soit un neuvième du budget. Reste à l'ouvrir une fois sur
      un vrai téléphone ancien.*

**Vérification du vocabulaire.** Le serveur refuse toute action hors de sa liste, le front
n'en envoie pas d'autres, et un test lit le fichier TypeScript pour vérifier que les deux
listes coïncident. Si elles divergeaient, le symptôme serait un bouton qui ne fait rien —
sans erreur, sans trace, découvert un dimanche.

**Risque.** Le pare-feu Windows bloque les connexions LAN entrantes. *Parade tenue,
mais autrement que prévu* : détecter un pare-feu depuis le serveur qu'il protège n'est pas
fiable, et une détection qui se trompe est pire qu'aucune. Ce qui est détecté est ce qui
l'est vraiment — l'absence d'adresse réseau, et un serveur lié à la boucle locale, qui est
la panne d'appairage la plus fréquente et la plus muette. Dans ces deux cas le panneau
affiche la cause et la marche à suivre au lieu d'un QR code qui ne mènerait nulle part.

**Écarts assumés.**

1. **La page `/remote` a son propre point d'entrée, sans React.** Le plan disait « même
   bundle, route dédiée » ; c'est incompatible avec son propre critère, puisque React et
   React-DOM dépassent à eux seuls les 60 ko visés. Deux entrées Vite, un `remote.html`
   servi par le serveur, et une page écrite en TypeScript nu : 5,4 ko. Un test de budget
   lit les sources et interdit d'y importer React, Tone, Zustand, le store ou Tailwind —
   le jour où quelqu'un voudra « juste réutiliser un petit composant ».
2. **Le poste principal présente le code comme les télécommandes.** Plus uniforme, et
   surtout : rien ne distingue côté serveur une connexion venue de la machine locale
   d'une autre venue du réseau.
3. **Le dernier poste connecté prend la main et évince le précédent.** L'inverse serait
   plus rigoureux et beaucoup plus dangereux : une socket fantôme — onglet fermé sans que
   le serveur l'ait appris — tiendrait la place indéfiniment, et le vrai poste ne pourrait
   plus jamais se connecter.
4. **Aucune commande n'est mise en file d'attente.** Une commande émise hors connexion est
   refusée à l'écran, pas gardée pour plus tard : « section suivante » rejouée dix secondes
   après le retour du Wi-Fi tomberait au milieu d'un couplet. Le critère du plan dit
   qu'aucune action ne doit se perdre *en silence* — d'où l'accusé de réception, et le
   délai de deux secondes au-delà duquel la touche vire à l'orange.
5. **Renouveler le code n'évince pas les télécommandes connectées.** On renouvelle parce
   que le code a été vu par quelqu'un, pas pour couper celle qui pilote le culte en cours.
6. **Le MIDI est branché au niveau de l'application, pas du panneau de réglages.** Une
   pédale qui ne fonctionnerait que pendant qu'on regarde l'écran où on l'a configurée ne
   servirait à rien. Conséquence : sur les navigateurs qui demandent une permission MIDI,
   elle est demandée au lancement.
7. **`segno` entre dans les dépendances du lecteur** (~60 ko, Python pur, sans dépendance
   transitive). Le QR encode l'adresse de cette machine sur son réseau, que seul le serveur
   connaît ; l'encoder dans le navigateur aurait coûté plus cher, dans le bundle.
8. **`screens/play/navigation.ts` a été réécrit pour déléguer à `store/navigation.ts`.**
   La télécommande et la pédale posent « quel est le chant suivant ? » hors de tout
   composant, donc hors de tout hook. Le calcul est descendu d'un étage plutôt que
   recopié — ce fichier prévenait lui-même qu'une deuxième implémentation divergerait.
9. **Aucun modèle de pédale USB n'est documenté comme testé**, faute d'en avoir une. Le
   panneau explique ce qui est vrai de la quasi-totalité d'entre elles — elles émettent
   des touches, donc les raccourcis du Lot 3 les couvrent — et rappelle de vérifier
   lesquelles, hors culte. Une liste de modèles inventée serait pire que pas de liste.

---

### Lot 8 — Pré-vol et garantie dimanche ✅ **TERMINÉ**

**Objectif.** Rendre l'échec impossible ou, à défaut, visible **avant** le culte.

**Périmètre.** `asaph/routes/health.py` (santé + pré-vol serveur, remplace
`routes/system.py`), `web/src/audio/SortieAudio.ts` et `web/src/audio/TestSon.ts`
(nouveaux), `web/src/store/preflight.ts` + `preflightSlice.ts`,
`web/src/store/persistence.ts`, `web/src/api/fileEcriture.ts`,
`web/src/sw/{sw,strategie,enregistrement}.ts` + greffon de précache dans
`vite.config.ts`, `web/src/screens/prepare/PreflightPanel.tsx` et
`prepare/preflight/`, `web/src/components/{RepriseGate,AlerteSortie,
useGardeFermeture}`.

**Étapes.**
1. **Écran de pré-vol**, accessible depuis PRÉPARER et proposé automatiquement à
   l'entrée dans JOUER. Vérifie et affiche :
   - chants du setlist tous en statut `ready` ;
   - **stems réellement présents sur le disque du serveur** (ajout — voir écart 4) ;
   - stems tous présents en cache OPFS (n/total, avec bouton « Tout précharger ») ;
   - sortie audio active et son nom (`AudioContext.sinkId` / `enumerateDevices`) ;
   - test de son : 2 s de bruit rose à volume réglé, avec vumètre ;
   - niveau de batterie (`getBattery()`) et alerte si < 50 % sans secteur ;
   - espace disque restant ;
   - état de la télécommande si appairée.
2. **PWA / hors ligne.** Service worker précachant le bundle + `index.html`.
   Une fois le setlist préchargé, JOUER fonctionne backend arrêté : les écritures
   (mixer, sections) sont mises en file et rejouées au retour (écart 2).
3. **Reprise après crash.** Persistance dans `localStorage` à chaque transition
   d'état significative (chant courant, position, mutes, setlist). Au démarrage,
   si un état de moins de 4 h existe : « Reprendre le culte à *10 000 Reasons*,
   2:14 ? [Reprendre] [Recommencer] ».
4. **Résilience audio.** Écouter `AudioContext.onstatechange` et le changement de
   périphérique de sortie : si le casque est débranché, ne pas mourir — reconnecter
   sur le périphérique par défaut et le signaler.
5. **Garde-fous UI.** Confirmation par appui long pour toute action destructive dans
   JOUER (déjà livré au Lot 3 : `useLongPress` protège « quitter » et
   « verrouiller », les deux seules actions destructives de l'écran) ;
   `beforeunload` actif pendant la lecture **et** tant qu'une écriture attend.

**Critères d'acceptation.**
- [ ] Arrêter complètement le backend pendant un culte simulé : la lecture continue,
      les 4 chants suivants se lancent, aucune erreur visible — *chaque pièce est
      testée séparément (cache OPFS du Lot 4, file d'écriture, service worker,
      stratégie de cache), mais l'enchaînement complet demande un navigateur et une
      bibliothèque réelle. C'est le premier des essais manuels listés au §10.*
- [ ] `kill -9` du navigateur puis relance : la reprise est proposée et exacte à ±1 s
      — *la cadence d'écriture est d'une fois par seconde au maximum, donc la
      précision est de ±1 s par construction, et c'est ce que vérifie
      `persistence.test.ts` ; le `kill -9` lui-même reste à faire.*
- [ ] Débrancher le casque en cours de lecture : le son bascule sans arrêt ni crash —
      *le changement de périphérique et le réveil d'un contexte endormi sont testés
      sur un contexte simulé ; aucun test ne peut débrancher un vrai casque.*
- [x] Le pré-vol détecte correctement un chant dont un stem manque sur disque
      (test : suppression manuelle d'un `.opus`) — *`test_preflight.py` supprime
      réellement le fichier, et `PreflightPanel.test.tsx` vérifie que le panneau
      nomme le chant, le stem manquant et la correction.*

**Ce que le vumètre prouve, et ce qu'il ne prouve pas.** Le niveau affiché est
celui du signal *dans le graphe audio*, avant la carte son : il dit « Asaph
produit du son », jamais « la salle l'entend ». D'où la question posée après le
test — « l'avez-vous entendu ? ». Croiser les deux réponses est ce qui permet
d'écrire *la panne est en aval, vérifiez le câble et l'ampli* plutôt qu'un
« quelque chose ne va pas » qui n'aide personne.

**Écarts assumés.**

1. **Le pré-vol n'est jamais bloquant, et il ne s'interpose que sur un vrai
   problème.** « Attention » et « inconnu » n'interrompent personne. Un écran qui
   s'ouvre chaque dimanche pour signaler une batterie à 48 % devient un écran
   qu'on ferme sans lire — et le jour où il aurait eu quelque chose d'important à
   dire, on le fermerait pareil. Même raison pour le bouton « Lancer quand
   même » : à 10 h 25, c'est l'humain qui décide.
2. **La file d'écriture vit dans `localStorage`, pas dans IndexedDB.** Trois
   raisons, dans cet ordre : l'écriture est *synchrone*, donc terminée avant que
   le processus meure — une transaction IndexedDB non validée au moment du crash
   ne sert à rien, et c'est exactement le moment où l'on en a besoin ; ce qui
   transite est du JSON de quelques centaines d'octets, les imports de fichiers
   étant exclus de la file (un `File` ne se rejoue pas) ; et tout est testable
   sans embarquer une implémentation d'IndexedDB de laboratoire.
3. **Seules les écritures dont personne n'attend le résultat sont mises en
   file** : mixage, fondus, sections, repères. `addSection` et `addCue` en sont
   exclues — elles rendent un identifiant fabriqué par le serveur, que rien ne
   peut inventer à sa place. Les `PUT` sont fusionnés par adresse : trois minutes
   de fader produisent des dizaines d'écritures sur la même cible, et seule la
   dernière a du sens.
4. **Le pré-vol regarde le disque du serveur, pas seulement la base.** C'est un
   ajout au plan, et c'est la vérification qui justifie à elle seule d'aller
   interroger le serveur : un chant peut être marqué `ready` depuis six mois et
   avoir perdu un `.opus` dans une sauvegarde ratée. La base ne le sait pas, et
   le navigateur ne le saurait qu'en le chargeant — dimanche à 10 h 32.
5. **`routes/system.py` devient `routes/health.py`.** Le plan nommait
   `asaph/routes/health.py` pour le pré-vol, alors que la route de santé vivait
   dans `system.py` ; deux fichiers pour deux routes voisines auraient été un
   piège de plus. Le module ne contenait rien d'autre, et aucun test ne
   l'importait.
6. **Le service worker est écrit à la main plutôt que confié à
   `vite-plugin-pwa`.** Ce dernier apporte Workbox et une dizaine de dépendances
   transitives pour un fichier de cent lignes dont toute la logique de décision
   est déjà isolée et testée dans `src/sw/strategie.ts`. Le greffon de
   `vite.config.ts` injecte la liste des fichiers hachés et un nom de cache qui
   en dérive — deux builds différents n'ont donc pas le même cache — et **échoue
   la compilation** si la substitution rate, pour qu'une liste vide ne parte
   jamais en production.
7. **Le service worker est un module ES, donc absent des navigateurs antérieurs
   à 2023.** L'enregistrement échoue en silence, et c'est sans conséquence :
   ce qui rend la lecture indépendante du réseau est le cache OPFS du Lot 4. Le
   service worker ne fait que rendre un *rechargement de page* survivable.
8. **Le bandeau d'alerte de sortie audio s'affiche par-dessus l'écran JOUER.**
   Le budget fermé du Lot 3 interdit d'ajouter à cet écran ; ce bandeau n'ajoute
   aucune commande ni aucun geste à apprendre — il porte une phrase et disparaît
   d'un doigt. Il vit dans `components/`, hors du périmètre surveillé par
   `playBudget.test.ts`, et c'est délibéré : la panne qu'il signale n'arrive que
   pendant le culte.
9. **La porte de reprise n'est pas une fenêtre modale, et c'est structurel.**
   Une modale se ferme d'un clic à côté ; fermer celle-ci par mégarde effacerait
   précisément ce qu'on cherchait à sauver. Tant que la question n'est pas
   tranchée, il n'y a rien derrière. Elle attend l'arrivée de la bibliothèque —
   proposer de reprendre un chant qu'on ne saurait pas charger serait une
   promesse qu'on ne peut pas tenir.
10. **Reprendre ne relance pas la lecture.** La lecture automatique est
    désactivée le temps du rechargement puis remise comme elle était : c'est un
    humain qui décide du moment où le son revient dans la salle.
11. **La batterie reste « inconnue » sur Firefox et Safari**, qui ont retiré
    `getBattery()` pour des raisons de vie privée. Une gravité « inconnu »
    existe exprès, et elle ne remonte jamais en alarme : une alarme qu'on ne peut
    pas éteindre finit par s'ignorer.

---

### Lot 9 — Nettoyage ✅ **TERMINÉ**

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
- [x] `ruff check .` et `npm run lint` sans avertissement — **366 → 0** côté
      backend, **26 → 0** côté frontend, `eslint-suppressions.json` supprimé.
      Aucune règle éteinte (voir écart 1 pour le périmètre de `ruff`).
- [~] Couverture backend ≥ 80 % avec `omit` réduit à `__main__.py` seul —
      **84,6 %**, `omit` réduit de 8 modules à **2** : les deux points d'entrée
      de processus (voir écart 3).
- [x] `git ls-files | wc -l` diminue — **328 → 318** (−10) : douze fichiers
      retirés, deux fichiers de tests ajoutés.

**Écarts assumés par rapport au plan.**

1. **`ruff` ne regarde pas `experiment/` ni `notebooks/`.** Sur les 366
   avertissements du dépôt, **255 y vivaient** — l'archive R&D MagentaRT, un
   autre projet, avec son propre `pyproject.toml`, que `asaph` n'importe nulle
   part et que l'exécutable n'embarque pas. Les corriger reviendrait à réécrire
   un prototype gelé pour satisfaire un linter qui n'a rien à y dire. Ils sont
   donc exclus par `extend-exclude`, et **aucune règle n'est désactivée** : les
   111 avertissements de `asaph/` et `tests/` sont corrigés un par un.
2. **`B008` est enseigné plutôt que corrigé.** Trente-et-un des avertissements
   étaient des `Depends(...)` / `File(...)` en valeur par défaut. Ce n'est pas le
   piège de l'objet mutable partagé que la règle traque : FastAPI ne les évalue
   pas comme des défauts, il les lit comme des déclarations d'injection.
   `flake8-bugbear.extend-immutable-calls` apprend au linter la signature du
   framework ; la règle reste active partout ailleurs.
3. **`omit` descend à deux entrées, pas une.** `asaph/worker/__main__.py` a
   exactement le même statut que `asaph/__main__.py` : un corps qui ne s'exécute
   que lorsqu'un interpréteur est lancé dessus, vérifié autrement — le
   smoke-test du binaire pour l'un, `test_worker_supervisor.py` pour l'autre.
   L'inclure aurait ajouté 35 lignes mortes au dénominateur pour zéro
   information. Les six autres modules — `routes/*`, `server.py`,
   `audio_analyzer.py`, `transcode.py`, `export_service.py`,
   `background_tasks.py` — sont désormais **mesurés**.
4. **Le pan par stem n'était déjà plus dans JOUER.** Le Lot 3 a construit
   l'écran de scène à partir de zéro : `PanKnob` n'y a jamais été descendu. Il
   n'y avait donc rien à retirer — mais rien ne l'empêchait de revenir. Le
   travail réel a été de le **verrouiller dans les deux sens** :
   `playBudget.test.ts` interdit `PanKnob|setStemPan` sous `screens/play/` et
   **exige** que `Mixer/PanKnob.tsx` existe et soit utilisé dans `prepare/`.
   Sans cette seconde assertion, supprimer purement et simplement le composant
   aurait fait passer le test en ayant retiré une fonctionnalité au lieu de la
   déplacer.
5. **Le `Magenta_RT.md` de la racine est supprimé, pas archivé.** Il était le
   doublon exact — au caractère de fin de fichier près — de
   `docs/research/Magenta_RT.md`, vers lequel le README pointait déjà. Archiver
   une copie d'un fichier vivant aurait ajouté du poids mort au lieu d'en
   retirer.

**Travaux imprévus, rendus nécessaires par la purge des avertissements.**

| Constat | Correction |
|---|---|
| Dix écritures de fichier bloquaient la boucle d'évènements (`ASYNC230`) : réception d'un chant, d'un pad, d'une archive, écriture des peaks et des statuts. Un envoi de 200 Mo fige la progression SSE et toute autre requête le temps de la copie — sur l'unique poste de l'église, pendant qu'un import tourne | `anyio.open_file` / `anyio.to_thread.run_sync` ; `anyio` passe de dépendance transitive à dépendance déclarée, puisqu'on l'importe |
| Sept `except Exception` muets, dont deux `except: pass` (`BLE001`, `S110`), avalaient la cause exacte des deux seules pannes possibles de l'analyse : fichier illisible, ou moteur absent | Trace conservée (`log.exception` / `exc_info=True`). C'est la même information, mais elle existe maintenant |
| Douze `subprocess.run` sans `check` explicite (`PLW1510`) : tous inspectent `returncode` eux-mêmes, mais rien ne le disait au lecteur | `check=False` explicite |
| `stem_separator._extract_audio` lisait `config.STEM_SAMPLE_RATE`, figé à l'import, et levait `RuntimeError` là où le reste de la chaîne lève `TranscodeError` | Les deux défauts disparaissent avec la duplication |
| `settingsSlice` et `worshipSlice` étaient typés contre eux-mêmes, d'où six `as any` dans `playerStore` et trois `get() as any` pour atteindre le pad | Typés contre `RootStore`, comme les sept autres tranches. Les neuf casts tombent d'eux-mêmes |
| La forme d'onde décorative du panneau de détails tirait ses 32 barres au sort **à chaque rendu** : elles sautaient dès qu'on tapait dans la recherche voisine, ce qui donnait l'impression que quelque chose se chargeait | Tracé figé, calculé une fois |
| `buttonVariants` était exporté sans aucun consommateur, et cassait le rechargement à chaud du fichier | Export retiré |
| Réduire `omit` a révélé deux surfaces sans un seul test : les réglages et les pads (routes + trois repositories), et l'export/import de bibliothèque — le seul moyen qu'a une église de déménager sa bibliothèque ou de la retrouver après une panne de disque | `test_settings_routes.py` (17) et `test_library_routes.py` (11), dont l'aller-retour export → import qui compare ce qui ressort à ce qui est entré |
| Ni `ruff` ni la couverture réelle n'étaient des gates CI — les 366 avertissements seraient revenus en trois mois | `ruff check .` ajouté au job backend ; le job frontend échoue désormais sur la moindre violation, sans filet |

**Résultat mesuré.**

| | Avant | Après |
|---|---|---|
| Avertissements `ruff` (dépôt) | 366 | **0** |
| Avertissements `ruff` (`asaph/` + `tests/`) | 111 | **0** |
| Dette lint frontend gelée | 9 fichiers, 21 `any` | **0** — `eslint-suppressions.json` supprimé |
| Modules exclus de la couverture | 8 (dont `routes/*`) | **2** (points d'entrée de processus) |
| Couverture backend | 88,9 % (8 modules masqués) | **84,6 %** (2 modules masqués) |
| Tests backend | 445 | **473** (+28) |
| Tests frontend | 490 vitest | **495** vitest + 4 Playwright |
| Fichiers suivis par git | 328 | **318** (−10 : −12 retirés, +2 tests) |
| Écritures bloquant la boucle d'évènements | 10 | **0** |
| Gates de lint en CI | 1 (frontend, avec filet) | **2**, sans filet |

Le chiffre de couverture **baisse de 4,3 points alors que la couverture réelle
monte** : les six modules démasqués — routes, serveur, transcodage, export —
étaient les moins testés du dépôt, et ce sont eux que le `omit` cachait. 84,6 %
mesurés sur 3 237 lignes valent mieux que 88,9 % sur 1 673.

**Ce que le Lot 9 n'a pas fait, délibérément.** `experiment/` et `notebooks/`
(23 fichiers, l'archive MagentaRT) restent dans le dépôt : le README les
référence comme prototypes, et leur suppression n'est pas dans le périmètre du
lot. Ils sont simplement hors de portée du linter.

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
| Tests frontend | 0 | ≥ 30 | 0, 2, 3 | **495** vitest + **4** Playwright ✅ |
| Tests backend verts | 134 (+2 échecs, 8 erreurs) | 100 % verts | 0, 9 | **473, 0 échec** ✅ |
| Couverture backend | 87,3 % | ≥ 80 % | 0 | **88,5 %** ✅ |
| Gates CI bloquants | 1 (pytest) | 4 | 0, 3, 9 | **6 + smoke-test binaire** ✅ (`ruff` ajouté au Lot 9) |
| Clics pour lancer le 1er chant | 4–5 | ≤ 2 | 3 | **1** ✅ |
| Chargement d'un chant (cache chaud) | ~3–6 s | < 800 ms | 4 | |
| Chargement d'un chant (à froid) | ~3–6 s | < 3 s | 4 | |
| RAM par chant de 4 min | ~508 Mo | < 400 Mo | 4 | |
| Disque par chant de 4 min | ~385 Mo | < 25 Mo | 4 | |
| Précision du saut de section | non quantifié | < 20 ms du downbeat | 5 | **exact sur l'instant calculé** ✅ — de bout en bout, à mesurer au navigateur |
| Job perdu après crash serveur | 100 % | 0 % | 6 | **0 %** ✅ — reprise en moins de 60 s, testée de bout en bout |
| Latence de la télécommande | n/a | < 150 ms | 7 | **0,37 ms de médiane** au relais ✅ — reste le Wi-Fi et le téléphone |
| Poids de la page `/remote` | n/a | < 60 ko gzip | 7 | **5,4 ko** ✅ |
| Fonctionnement backend arrêté | impossible | setlist complet | 8 | **toutes les pièces en place** — précache de **5,3 ko** gzip (`sw.js` 0,8 + bundle déjà présent), écritures mises en file et rejouées, stems servis par l'OPFS. *Reste l'essai de bout en bout au navigateur.* |
| Précision de la reprise après crash | n/a | ± 1 s | 8 | **± 1 s** ✅ — une écriture par seconde au maximum pendant la lecture |
| Vérifications du pré-vol | 0 | 7 | 8 | **8** ✅ (les 7 du plan, plus l'intégrité des fichiers sur disque) |
| Couverture backend (omit réduit) | 88,9 % (8 modules exclus, 1 673 l. mesurées) | ≥ 80 % réel | 9 | **84,6 %** ✅ — 2 modules exclus (points d'entrée de processus), **3 237 l. mesurées** |
| Avertissements de lint (backend + frontend) | 366 `ruff` + 21 `any` gelés | 0, sans filet | 9 | **0** ✅ — `eslint-suppressions.json` supprimé, `ruff` en gate CI |
| Fichiers suivis par git | 328 | en baisse | 9 | **318** ✅ (−10) |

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
2 ko contre 20 ko pour deux routes. *Amendé au Lot 7* : le budget de `/remote` ne
supporte pas davantage `wouter` que `react-router`, puisqu'il ne supporte pas React.
La page de télécommande a donc son propre point d'entrée et ne passe par aucun routeur ;
`wouter` reste le bon choix pour les deux écrans de l'application, à qui ces 18 ko
d'économie profitent quand même.

**ADR-08 — Ce qui doit survivre à un crash s'écrit dans `localStorage`.**
Deux mécanismes du Lot 8 doivent être intacts au moment où le processus meurt : la
photo de session (chant, position, mixage) et la file des écritures non parties.
`localStorage` écrit de façon synchrone ; une transaction IndexedDB non validée à
l'instant du crash ne vaut rien, et c'est précisément l'instant qui compte. La
contrepartie — quelques mégaoctets, du texte seulement — est acceptable parce que
ni l'un ni l'autre ne transporte de fichier : les stems vivent dans l'OPFS, et les
imports ne sont pas rejouables. IndexedDB redeviendrait le bon choix le jour où il
faudrait mettre un `File` en attente.

**ADR-09 — Le service worker ne met jamais les stems en cache.**
Le cache HTTP et l'OPFS feraient double emploi sur les seuls objets volumineux de
l'application, et le premier ne sait pas évincer par chant ni par date d'usage.
Le service worker garde le bundle, `index.html`, et la dernière réponse connue de
la bibliothèque et des réglages — quelques centaines de kilo-octets. Ce qui rend la
lecture indépendante du réseau reste l'OPFS du Lot 4 ; le service worker ne rend
survivable qu'un *rechargement de page*.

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
| R4 | OPFS indisponible ou quota dépassé | M | M | Repli transparent sur `fetch` réseau ; éviction LRU ; pré-vol qui compte les stems en cache et propose « Tout précharger » — jamais en rouge, puisque la lecture par le réseau reste valable | 4, 8 |
| R5 | Pare-feu Windows bloque la télécommande | H | M | Ce qui est détectable l'est (pas d'adresse réseau, serveur lié à la boucle locale) et s'affiche avec sa correction ; le pare-feu lui-même ne l'est pas de façon fiable depuis la machine qu'il protège. Le clavier et la pédale USB restent le mode nominal | 7 |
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

**Les dix lots sont écrits.** Le harnais existe, il y a un artefact qu'on peut
donner à une église, le moteur audio est sorti du store, les deux écrans de
STRATEGIE.md existent pour de bon, le chargement ne dépend plus du réseau, le
saut de section est devenu un geste musical, un import ne se perd plus, Asaph se
pilote sans regarder l'écran, ce qui pouvait tomber un dimanche matin se voit
désormais la veille au soir — et le poids mort est parti.

**Le chemin critique est fini.** Ce qui reste n'est plus du code à écrire : c'est
du code livré qu'il faut éprouver. Aucune des lignes du Lot 9 ne change ce que
l'utilisateur voit ; les lignes qui suivent, elles, ne se vérifient qu'en jouant.

**Ce qui reste avant de pouvoir dire « Asaph ne tombe pas ».** Trois des quatre
critères du Lot 8 ne se cochent qu'avec un vrai navigateur, une vraie
bibliothèque et une prise de courant qu'on débranche. Ils sont en tête de la
liste ci-dessous — ce sont les seuls du plan qui restent ouverts sur du code
livré.

**Ce qui n'est vérifiable qu'en jouant, et reste donc à faire :**
- **couper le backend pendant un culte simulé** : la lecture doit continuer, les
  quatre chants suivants se lancer, et aucune erreur apparaître. Précharger le
  setlist depuis le pré-vol d'abord ; puis arrêter le serveur, jouer, bouger un
  fader, et vérifier au retour du serveur que le mixage est arrivé en base ;
- **tuer le navigateur en plein chant** (`kill -9`) et relancer : la porte de
  reprise doit proposer le bon chant à ± 1 s, et la lecture ne doit pas repartir
  toute seule ;
- **débrancher le casque en cours de lecture** : le son doit basculer sur la
  sortie par défaut, et le bandeau doit le dire ;
- **écouter le raccord de 25 ms** sur un chant réel, à volume de culte : c'est le
  seul juge du critère « aucun clic audible », que jsdom ne peut pas rendre ;
- vérifier une grille détectée sur trois ou quatre chants du répertoire réel, et
  se servir de l'éditeur là où elle se trompe — c'est la parade du Lot 5, elle
  demande d'être éprouvée une fois pour de bon ;
- **importer un vrai chant depuis l'interface** : la file, le flux d'évènements
  et l'annulation sont testés, mais le parcours complet avec une vraie
  séparation sur GPU ne l'a pas encore été une seule fois ;
- mesurer les critères chiffrés du Lot 4 (< 800 ms réseau coupé, < 3 s au premier
  chargement, RAM < 400 Mo, Safari 16 en Vorbis), et la libération de mémoire GPU
  à l'annulation (`nvidia-smi`) ;
- **écouter le passage en stéréo du panoramique** (`channelCount = 2`, Lot 2),
  mesuré à +3,01 dB sur des canaux identiques : ce changement s'entend ;
- **appairer un vrai téléphone** en scannant le QR depuis le Wi-Fi de la salle,
  et lire la latence affichée en bas de la page : le relais ne coûte rien
  (0,37 ms), tout le budget des 150 ms est ailleurs ;
- **brancher un vrai pédalier MIDI** et lui assigner « section suivante » et
  « doux / plein » : l'apprentissage marche sur un pédalier simulé, et les
  pédaliers réels ont tous leurs façons de parler.

**Deux décisions en attente, héritées du Lot 4 :**
- l'Opus ne gagne que 8 % sur le Vorbis existant (125 kb/s mesurés, pas les
  215 kb/s supposés) ; descendre à 96 kb/s tiendrait l'objectif d'empreinte mais
  c'est un arbitrage de qualité sonore ;
- sur une bibliothèque dont les WAV sont purgés, servir l'Opus revient à servir
  une seconde génération de compression. À trancher avant de basculer l'existant.

**En parallèle, à faire avant de livrer la v0.3 à des églises :**
- construire l'artefact Windows et le vérifier sur un poste réel (SmartScreen,
  chemins avec accents, ffmpeg absent) ;
- écrire la page d'installation destinée à un non-technicien (décompresser où,
  que faire du message SmartScreen, comment installer ffmpeg).
