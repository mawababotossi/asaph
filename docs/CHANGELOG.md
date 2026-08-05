# Changelog - Asaph

## [non publié] — Lot 8 : pré-vol et garantie dimanche

### 🛟 Ce qui ne doit pas tomber un dimanche matin

#### Pré-vol
- **Nouveau panneau « Pré-vol »** sur PRÉPARER (bouton dédié dans la barre du
  haut), et proposé de lui-même au lancement du culte quand une vérification est
  au rouge — jamais pour une simple réserve.
- Huit vérifications : chants prêts, **fichiers réellement présents sur le
  disque**, stems en cache local, sortie audio et son nom, test de son, espace
  disque, batterie, télécommande.
- Chaque ligne dit ce qui ne va pas **et** ce qu'il faut faire.
- Bouton « Tout précharger » quand le cache local est incomplet.
- **Test de son** : deux secondes de bruit rose à −18 dBFS, vumètre, puis la
  question « l'avez-vous entendu ? ». Croisée avec le niveau mesuré, la réponse
  distingue « Asaph ne produit rien » de « la panne est en aval ».
- `GET /api/preflight` : espace disque et intégrité des stems, vus du serveur.

#### Reprise après crash
- L'état du culte (chant, position, mixage, volume) est enregistré au plus une
  fois par seconde pendant la lecture, et à chaque changement qui compte.
- Au relancement, si l'état a moins de 4 h : « Reprendre *10 000 Reasons* à
  2:14 ? [Reprendre] [Recommencer] ». La lecture ne repart pas toute seule.

#### Fonctionner serveur arrêté
- **Service worker** précachant le bundle et `index.html` (5,3 ko gzip). Les
  stems ne passent pas par lui : c'est le cache OPFS qui s'en charge.
- **File d'écriture** : mixage, fondus, sections et repères modifiés pendant que
  le serveur est arrêté sont gardés et renvoyés à son retour, sans doublon.

#### Résilience audio
- Un contexte audio endormi (veille, appel téléphonique sur iOS) est réveillé
  automatiquement, et le bandeau le signale.
- Un changement de sortie — casque débranché, enceinte Bluetooth connectée — est
  annoncé au lieu de passer inaperçu.

#### Garde-fous
- Confirmation avant de fermer l'onglet pendant la lecture, ou tant qu'une
  écriture attend de repartir.

### 📊 Statistiques
- **385** tests backend (+14), **490** tests frontend (+198), couverture backend
  **88,5 %**.
- `asaph/routes/system.py` devient `asaph/routes/health.py` (santé + pré-vol).

---

## [0.4.0] - 2026-04-13

### 🎉 Détection de Sections & Navigation Non-Linéaire

#### Détection Intelligente
- **Labels automatiques** : Intro, Verse, Chorus, Bridge, Outro (au lieu de Section A, B, C)
- **Algorithme amélioré** : Analyse d'énergie RMS, similarité chroma/MFCC, position dans le morceau
- **Numérotation automatique** : Verse 1, Verse 2, Chorus 1, Chorus 2, etc.
- **Couleurs par type** : Intro (bleu), Verse (vert), Chorus (magenta), Bridge (amber), Outro (indigo)
- **Détection de répétitions** : Identifie les sections similaires via corrélation

#### Navigation par Sections
- **SectionNavControls** : Nouveau composant dans TopBar
  - Bouton Previous Section (⏮) - Raccourci: `[` ou `Shift+←`
  - Bouton Next Section (⏭) - Raccourci: `]` ou `Shift+→`
  - Bouton Loop Section (🔁) - Raccourci: `L`
  - Indicateur section active (nom + couleur)
- **États visuels** : Loop ON/OFF avec glow magenta
- **Navigation intelligente** : Modes "immediate" vs "finish_first"

#### Loop de Section
- Loop continu sur section active
- Quantification optionnelle sur le beat
- Points de loop dynamiques (début/fin de section)
- Désactivation automatique en changeant de section (optionnel)

### 📊 Statistiques
- **1 fonction backend** : `_label_sections_intelligently()` + `_compute_section_similarity()`
- **1 composant frontend** : SectionNavControls.tsx
- **Améliorations** : audio_analyzer.py, TopBar.tsx, Library.tsx

---

## [0.2.0] - 2026-04-13

### 🎉 Ajouts Majeurs

#### Library DAW-style
- **BrowserList** : Vue en colonnes triables (titre, artiste, BPM, key, durée, date)
- **DetailsPanel** : Panneau de détails avec métadonnées, waveform preview, actions
- **LibraryToolbar** : Recherche en temps réel, import/export bibliothèque
- Support double-clic pour charger rapidement un chant
- Indicateurs visuels de statut (processing, ready, error) avec barres de progression

#### Système de Cues (Mode Live)
- **CueEditor** : Création de marqueurs à n'importe quel timestamp
- **CueNotification** : Countdown visuel avant chaque cue
- **5 types de cues** : Modulation, Dynamique, Solo, Break, Custom
- Configuration : couleur (6 presets), message personnalisé, countdown (secondes)
- Navigation : Clic sur timestamp pour seek

#### Design System Logic Pro
- Application complète du design Logic Pro sur tous les composants
- Palette : Magenta #d946ef (primaire), surfaces dark (#1e1e1e, #2a2a2a, #3a3a3a)
- Typographie dense (9-12px), style DAW professionnel
- Variables CSS centralisées dans index.css
- Cohérence visuelle sur 20 composants

### 🛠️ Améliorations

- **Utils** : Fonctions formatDuration() et formatFileSize()
- **App.tsx** : Intégration CueEditor + CueNotification
- **Tous les composants** : Alignement design Logic Pro
- Meilleure organisation du code (séparation Library/, utils/)

### 🗑️ Suppressions

- Design Spiritual Brutalism (non retenu)

### 📊 Statistiques

- **20 fichiers modifiés**
- **1891 insertions, 854 suppressions**
- **5 nouveaux composants**

---

## [0.1.0] - 2026-04-11

### Issues Critiques Résolues
- ✅ Model path configurable (BS-RoFormer checkpoint)
- ✅ Validation complète des fichiers upload
- ✅ Prévention des async connection leaks
- ✅ Sync version pyproject.toml ↔ server.py

### Fonctionnalités de Base
- Import audio/vidéo
- Séparation 2-pass (BS-RoFormer + HTDemucs 6s)
- Détection BPM, tonalité, sections
- Playback multi-piste synchronisé
- Mixeur avec mute/solo/volume
- PadPanel (pads d'ambiance)
- Export/Import bibliothèque

---

## À Venir

### [0.2.1] - Prochaine version
**Priorité : Test Suite (Issue Critique)**
- Structure pytest + fixtures
- Tests unitaires (services, repositories)
- Tests API (19 endpoints)
- Tests E2E (import → séparation → playback)
- Objectif : 80% coverage

### [0.2.2] - Setlists
- Créer/éditer setlists pour cultes
- Drag & drop pour réordonner
- Pré-configuration stems par chant
- Auto-enchaînement
- Bouton "LANCER LE CULTE"

### [0.3.0] - "Mieux que YouTube"
- Transposition (pitch shift)
- Changement de tempo (time stretch)
- Boucle de section (A-B repeat)
- Import par URL (YouTube, Spotify)

### [0.4.1] - Suite "Comme un vrai groupe"
- [ ] Paroles synchronisées (import LRC ou Whisper)
- [ ] Click track avec cues de sections
- [ ] Détection tempo auto-adjust (suit le chanteur)
- [ ] Amélioration détection sections (machine learning)

---

*Pour plus de détails sur les fonctionnalités, voir [FEATURES.md](FEATURES.md)*
