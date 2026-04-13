# Asaph -- Methodologie de Developpement

## Vue d'ensemble

Asaph est un projet de R&D qui combine du machine learning (separation de stems, generation IA), du traitement audio temps reel (Web Audio API), et une UX orientee worship spontane. La methodologie doit gerer cette complexite tout en restant pragmatique pour un projet a petite equipe.

Approche : increments courts, valides par l'usage reel (un culte du dimanche), avec des boucles de feedback rapides.

---

## Organisation du projet

### Arborescence

```
Asaph/
  # Documentation
  docs/
    STRATEGIE.md           # Vision produit, UX
    PLAN.md                # Architecture technique
    METHODOLOGIE.md        # Ce document
    etude_comparative.md    # Benchmark
    research/
      recherche_stem_separation.md
      Magenta_RT.md
      model_card.md

  # Code (a creer)
  asaph/
    server.py               # Backend FastAPI
    stem_separator.py       # Pipeline separation
    audio_analyzer.py       # Detection BPM/key
    song_manager.py         # CRUD SQLite
    models.py               # Schemas
    config.py               # Configuration
    web/                    # Frontend SPA
    tests/                  # Tests automatises

  # Recherche / Prototypage
  experiment/               # Prototypes MagentaRT (existant)
  notebooks/                # Jupyter notebooks exploratoires
```

### Documents de reference

| Document | Role | Quand le mettre a jour |
|---|---|---|
| STRATEGIE.md | Vision, UX | `docs/STRATEGIE.md` |
| PLAN.md | Architecture | `docs/PLAN.md` |
| METHODOLOGIE.md | Processus | `docs/METHODOLOGIE.md` |
| CHANGELOG.md | Historique | `CHANGELOG.md` |

---

## Cycle de developpement

### Principe : Sprint de 1 semaine

Chaque semaine suit le meme rythme :

```
Lundi        Mardi-Jeudi       Vendredi       Dimanche
  |              |                |               |
  v              v                v               v
Planifier    Implementer      Valider         Tester en
le sprint    et tester        le jalon        conditions
             unitairement     (demo)          reelles
```

1. Planifier : definir 1-3 objectifs concrets pour la semaine (ex: "le seek fonctionne sans desync").
2. Implementer : coder, tester unitairement, integrer.
3. Valider : demo fonctionnelle de bout en bout vendredi soir.
4. Tester en reel (si applicable) : utiliser pendant un culte dimanche pour valider l'experience reelle.

### Jalon = Fonctionnalite utilisable de bout en bout

Un jalon n'est pas "j'ai code le module X". C'est "Samuel peut faire Y". Exemples :
- "Samuel peut importer un MP3 et ecouter les 6 stems separes"
- "Samuel peut composer un setlist de 3 chants et les enchainer"
- "Samuel peut boucler un chorus indefiniment pendant un temps de priere"

---

## Workflow de developpement

### 1. Branche par fonctionnalite

```
main (stable, toujours fonctionnel)
  |
  +-- feat/stem-separation
  +-- feat/stem-player-ui
  +-- feat/setlist-management
  +-- feat/section-navigation
  +-- fix/seek-desync
  +-- research/pad-generator
```

Conventions de nommage :
- feat/ : nouvelle fonctionnalite
- fix/ : correction de bug
- research/ : prototype/exploration (peut ne jamais merger)
- refactor/ : amelioration interne sans changement fonctionnel

### 2. Commit messages

Format : `type(scope): description courte`

Exemples :
```
feat(player): add mute/solo toggle per stem
fix(audio): fix seek desync when resuming playback
research(pads): prototype ambient pad generation with Web Audio
docs(strategy): update JOUER screen to instrument paradigm
test(separator): add integration test for MP4 import
```

### 3. Revue avant merge

Avant de merger dans main :
- Les tests automatises passent
- La fonctionnalite est testable de bout en bout dans le navigateur
- Le code ne casse aucune fonctionnalite existante (regression)

---

## Strategie de test

### Niveaux de test

| Niveau | Quoi | Outil | Quand |
|---|---|---|---|
| Unitaire | Fonctions Python isolees (separator, analyzer) | pytest | A chaque commit |
| Integration | API endpoints (import, stems, jobs) | pytest + httpx | A chaque commit |
| Audio | Qualite de separation, synchronisation stems | Scripts custom + ecoute | A chaque modification du pipeline audio |
| E2E navigateur | Flux complet import-play-mute-seek | Playwright ou test manuel | Avant chaque jalon |
| Reel | Utilisation pendant un culte | Observation + notes | Quand un jalon est pret |

### Tests critiques (non-negociables)

Ces tests doivent toujours passer avant un merge dans main :

1. Import MP3 : le fichier est accepte, la separation demarre, les 6 stems sont generes
2. Synchronisation : les 6 stems joues simultanement ne presentent aucun decalage audible
3. Mute/Solo : le changement est instantane (< 10ms percu), pas de click/pop audio
4. Seek : apres un seek, tous les stems reprennent au meme point sans decalage
5. Stabilite : 15 minutes de lecture continue sans crash, freeze, ou fuite memoire

### Tests specifiques au worship spontane (Phase 2+)

6. Boucle : une section en boucle ne presente pas de coupure audible au point de rebouclage
7. Saut de section : le saut vers une autre section se fait sur le temps fort suivant (quantifie)
8. Changement de dynamique : le passage Doux/Plein est fluide (crossfade, pas de coupure)
9. Pause Pad : les instruments s'eteignent progressivement, le pad/nappe reste stable

---

## Gestion de la qualite audio

La qualite audio est le pilier central d'Asaph. Un artefact audible est un bug bloquant.

### Checklist audio a chaque modification du pipeline

- Pas de clicks ou pops aux transitions (mute, seek, section jump)
- Pas de decalage entre stems (meme apres seek ou boucle)
- Pas de degradation progressive (fuite memoire dans les AudioBufferSourceNode)
- Les volumes sont equilibres par defaut (pas besoin de mixer manuellement)
- Le crossfade entre sections est imperceptible

### Protocole de test audio

1. Importer un chant connu (choisir un chant avec des dynamiques variees)
2. Jouer 3 minutes completes sans intervention
3. Muter/demuter chaque stem 3 fois
4. Seek a 5 positions differentes
5. Boucler une section 4 fois
6. Ecouter au casque : aucun artefact ne doit etre audible

---

## Gestion des risques techniques

| Risque | Impact | Mitigation |
|---|---|---|
| Separation de qualite insuffisante (artefacts) | Produit inutilisable | Tester BS-RoFormer vs HTDemucs sur 10 chants worship avant de choisir |
| Desynchronisation des stems dans Web Audio API | Experience degradee | Architecture basee sur un seul AudioContext, demarrage simultane strict |
| Memoire insuffisante pour 6 stems WAV en RAM | Crash navigateur | Lazy loading, streaming par chunks si necessaire |
| Temps de separation trop long (>15 min) | Mauvaise premiere impression | GPU obligatoire, barre de progression claire, traitement en arriere-plan |
| Latence du saut de section non-quantifie | Sensation "cassee" en live | Scheduler audio avec lookahead et quantification au beat |
| Web Audio API limitee sur mobile | Pas de portabilite | Tester tot sur Android Chrome, prevoir des workarounds |

---

## Definition de "termine" (Definition of Done)

Une fonctionnalite est consideree terminee quand :

1. Le code est ecrit et lisible (pas de TODO critiques restants)
2. Les tests automatises associes passent
3. La fonctionnalite est testable de bout en bout dans le navigateur
4. Le test audio (si applicable) est passe sans artefact audible
5. La documentation est mise a jour (PLAN.md ou STRATEGIE.md si impacte)
6. Le code est merge dans main

---

## Phases et jalons

### Phase 1 -- MVP (v0.1)

| Jalon | Description | Critere de succes |
|---|---|---|
| J1 | Backend : pipeline de separation fonctionnel | Un MP3 produit 6 fichiers WAV stems |
| J2 | Backend : API REST complete | Import, liste, stems, jobs fonctionnent via curl |
| J3 | Frontend : stem player basique | 6 stems jouent en sync avec mute/solo/volume |
| J4 | Frontend : bibliotheque + import | Upload, progression, liste des chants |
| J5 | Integration : bout en bout | Import MP3 dans le navigateur -> ecouter les stems |

### Phase 2 -- Instrument de Worship (v0.2)

| Jalon | Description | Critere de succes |
|---|---|---|
| J6 | Sections : modele + detection/edition | Un chant a des sections visibles et editables |
| J7 | Navigation non-lineaire | Saut de section quantifie, boucle sans artefact |
| J8 | Dynamiques | Passage Doux/Plein fluide avec crossfade |
| J9 | Setlists + ecran PREPARER | Composer un setlist, pre-configurer les stems |
| J10 | Ecran JOUER instrument | Interface live fonctionnelle avec sections + dynamiques |
| J11 | Test culte reel | Utilisation complete pendant un culte sans incident |

---

## Pratiques de developpement

### Architecture

- Frontend stateless : toute la logique audio dans Web Audio API
- Backend API REST simple : aucune logique metier dans le frontend qui necessite le serveur pendant le playback
- Separation des responsabilites : un fichier = un domaine (pas de fichier "utils" fourre-tout de plus de 200 lignes)

### Standards de code

- Python : formatage avec black, linting avec ruff, type hints obligatoires
- JavaScript : ESLint, pas de var (const/let uniquement), async/await prefere aux callbacks
- CSS : variables CSS pour le theme, pas de valeurs magiques en dur
- Nommage : anglais pour le code, francais pour la documentation utilisateur

### Revue de code

Pour un projet solo ou petite equipe, la revue se fait par auto-relecture structuree :
1. Relire le diff complet avant de committer
2. Se poser : "est-ce que ca casse quelque chose d'existant ?"
3. Se poser : "est-ce que Samuel comprendrait cette interface ?"
4. Lancer les tests automatises

---

## Suivi et communication

### CHANGELOG.md

Maintenu a chaque jalon atteint. Format :

```
## [v0.1.3] - 2026-04-15

### Ajoute
- Seek synchronise sur les 6 stems

### Corrige
- Fix du click audible au mute/demute

### Change
- Migration de HTDemucs vers BS-RoFormer
```

### Notes de culte

Apres chaque utilisation en conditions reelles :
- Ce qui a bien fonctionne
- Ce qui a pose probleme
- Ce que Samuel aurait voulu pouvoir faire
- Idees pour la suite

Ces notes alimentent directement le backlog de la semaine suivante.
