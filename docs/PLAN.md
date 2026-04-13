# Asaph - Lecteur de stems intelligent pour le worship

## Contexte

Application d'accompagnement pour chanteurs sur des chants connus (louange/worship). L'utilisateur importe n'importe quel audio/vidéo, l'IA sépare les stems (voix, drums, basse, guitare, piano, other), et l'app offre un playback avec contrôle individuel par instrument — comme Loop Community Prime ou Playback by Multitracks.com, mais sans acheter de morceaux.

## Priorités

1. **Phase 1 (MVP)** : Import → Séparation stems → Playback avec mute/solo/volume
2. **Phase 2** : Structure de chant (sections, paroles, accords), navigation, setlists
3. **Phase 3** : Accompagnement IA (MagentaRT) — génération temps réel guidée par les stems
4. **Phase 4** : Suivi intelligent du chanteur (détection pitch/tempo)

## Stack technique

| Composant | Technologie | Justification |
|---|---|---|
| **Frontend** | HTML/CSS/JS (vanilla ou Lit/Preact) | Léger, portable vers Tauri |
| **Backend API** | FastAPI (Python) | Écosystème ML, async, rapide |
| **Séparation stems** | HTDemucs 6s / BS-RoFormer | SOTA, MIT, 6 stems |
| **Analyse audio** | librosa | BPM, tonalité, onsets |
| **Audio playback** | Web Audio API | Multi-piste, zéro latence, cross-platform |
| **Stockage** | SQLite + fichiers WAV | Léger, portable, pas de serveur DB |
| **Portage Desktop/Android** | Tauri v2 | Léger (~5MB), Rust, supporte Android |
| **Portage futur IA** | MagentaRT (GPU distant) | Génération temps réel |

### Stratégie de portabilité (Web → Tauri)

```
Phase 1 (maintenant)          Phase future
┌──────────────────┐          ┌──────────────────────────┐
│  Web App (SPA)   │          │  Tauri App               │
│  Browser         │    ──→   │  Même frontend HTML/JS   │
│  FastAPI backend │          │  Rust backend (sidecar)   │
│  Python stems    │          │  ou Python sidecar        │
└──────────────────┘          │  SQLite embarqué          │
                              │  Stems local ou serveur   │
                              └──────────────────────────┘
```

Principes pour faciliter le portage :
- **Frontend stateless** : toute la logique audio dans Web Audio API (fonctionne identique dans Tauri)
- **API REST simple** : le backend Tauri (Rust) ou un sidecar Python peut exposer les mêmes endpoints
- **SQLite** : embarquable partout (navigateur via sql.js, Tauri natif, Android natif)
- **Pas de WebSocket pour le playback stems** : tout côté client (Web Audio API charge les fichiers WAV directement)
- **Séparation stems** : service découplé, appelable en local ou distant

## Interopérabilité et Standards (Pistes existantes)

Asaph doit pouvoir utiliser non seulement ses stems générés par IA, mais aussi des pistes professionnelles existantes (MultiTracks.com, Loop Community).

- **Support des WAV Bundles** : Import d'un dossier/ZIP de pistes WAV avec mapping automatique par nom (ex: `bass.wav` -> Bass, `perc.wav` -> Drums).
- **Format STEMS (Native Instruments)** : Lecture directe des fichiers `.stem.mp4` (4 stems + Master).
- **Gestion Click & Cue** :
    - Pistes spéciales non traitées par l'IA.
    - Routage audio séparé (Split stéréo ou multi-canal) : Click/Cue à gauche (casque), Mix à droite (système de son).
- **Import de Marqueurs de Structure** :
    - Lecture des évènements texte dans les fichiers MIDI (`.mid`).
    - Parsing des fichiers de session Ableton Live (`.als`) pour extraire les marqueurs de section.

---

## Phase 1 - MVP : Import + Stems + Playback

### Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Browser (SPA)                         │
│                                                          │
│  ┌──────────┐  ┌────────────────────────────────────┐   │
│  │ Song     │  │  Stem Player                        │   │
│  │ Library  │  │  ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐  │   │
│  │          │  │  │Vocal│ │Drums│ │Bass │ │Piano│  │   │
│  │ [Import] │  │  │ 🔇  │ │ 🔊  │ │ 🔊  │ │ 🔊  │  │   │
│  │          │  │  │▓▓▓▓▓│ │▓▓▓░░│ │▓▓▓▓░│ │▓▓░░░│  │   │
│  │ Song 1   │  │  ├─────┤ ├─────┤ ├─────┤ ├─────┤  │   │
│  │ Song 2   │  │  │Guitr│ │Other│ │     │ │     │  │   │
│  │ Song 3   │  │  │ 🔊  │ │ 🔊  │ │     │ │     │  │   │
│  │          │  │  │▓▓░░░│ │▓░░░░│ │     │ │     │  │   │
│  └──────────┘  │  └─────┘ └─────┘ └─────┘ └─────┘  │   │
│                └────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────┐   │
│  │  Transport: [◀◀] [▶ PLAY] [▶▶]  ━━━━●━━━━━━━━  │   │
│  │  BPM: 72  |  Key: G  |  00:42 / 03:15           │   │
│  └──────────────────────────────────────────────────┘   │
└──────────────────────────┬──────────────────────────────┘
                           │ REST API
                           ▼
┌──────────────────────────────────────────────────────────┐
│                  FastAPI Backend                          │
│                                                          │
│  POST /api/songs/import     ← Upload audio/vidéo         │
│  GET  /api/songs            ← Liste des chants            │
│  GET  /api/songs/{id}       ← Détails + métadonnées       │
│  GET  /api/songs/{id}/stems/{stem}.wav  ← Télécharge stem │
│  GET  /api/jobs/{id}        ← Statut séparation           │
│  DELETE /api/songs/{id}     ← Supprimer un chant          │
│                                                          │
│  ┌─────────────────┐  ┌─────────────────┐               │
│  │ StemSeparator   │  │ AudioAnalyzer   │               │
│  │ HTDemucs 6s     │  │ BPM, key, onset │               │
│  │ BS-RoFormer     │  │ librosa         │               │
│  │ (GPU ou CPU)    │  │                 │               │
│  └─────────────────┘  └─────────────────┘               │
│  ┌─────────────────┐                                     │
│  │ SQLite DB       │                                     │
│  │ songs, stems,   │                                     │
│  │ jobs, metadata  │                                     │
│  └─────────────────┘                                     │
└──────────────────────────────────────────────────────────┘
```

### Structure de fichiers

```
asaph/
  # Backend
  server.py                # FastAPI app, endpoints REST, static files
  stem_separator.py        # Pipeline séparation : ffmpeg → demucs/roformer → WAV
  audio_analyzer.py        # Détection BPM, tonalité, sections (librosa)
  song_manager.py          # CRUD chants, SQLite
  models.py                # Pydantic models + SQLite schemas
  config.py                # Configuration (chemins, modèle de séparation, GPU/CPU)

  # Données
  data/
    asaph.db               # SQLite database
    stems/                  # Stems WAV par chanson
      {song_id}/
        original.wav        # Audio source (converti)
        vocals.wav
        drums.wav
        bass.wav
        guitar.wav
        piano.wav
        other.wav

  # Frontend
  web/
    index.html
    css/
      asaph.css             # Thème sombre, responsive
    js/
      app.js                # Contrôleur principal, routing
      api-client.js         # Client REST (fetch)
      stem-player.js        # Web Audio API : charge N stems, mute/solo/volume
      waveform.js           # Rendu waveform par stem (Canvas)
      transport.js          # Play/pause/seek, barre de progression
      song-library.js       # Liste des chants, import dialog
      utils.js              # Helpers (formatage temps, etc.)
```

### Étapes d'implémentation

#### Étape 1 : Backend — Séparation de stems

**`models.py`**
```python
class Song(BaseModel):
    id: str                    # UUID
    title: str
    artist: str | None
    bpm: float | None          # Détecté automatiquement
    key: str | None            # Détecté automatiquement
    duration: float            # Secondes
    stems: list[str]           # ["vocals", "drums", "bass", "guitar", "piano", "other"]
    created_at: datetime
    status: Literal["importing", "separating", "analyzing", "ready", "error"]

class SeparationJob(BaseModel):
    id: str
    song_id: str
    status: Literal["queued", "processing", "done", "error"]
    progress: float            # 0.0 → 1.0
    model: str                 # "htdemucs_6s" | "bs_roformer"
    error: str | None
```

**`stem_separator.py`**
- `separate(input_path, output_dir, model="htdemucs_6s")` :
  1. Extraction audio depuis vidéo si nécessaire (ffmpeg)
  2. Conversion en WAV 44.1kHz stereo
  3. Séparation via Demucs (6 stems : vocals, drums, bass, guitar, piano, other)
  4. Sauvegarde des stems WAV dans `data/stems/{song_id}/`
- Support GPU (CUDA) et CPU (fallback automatique)
- Progression reportée via callback
- Modèles supportés : `htdemucs_6s` (défaut, stable), `bs_roformer` (meilleure qualité si disponible)

**`audio_analyzer.py`**
- `analyze(wav_path)` → `{bpm, key, duration, sections}`
- BPM : `librosa.beat.beat_track()`
- Tonalité : `librosa.feature.chroma_cqt()` → profil chroma → corrélation avec templates majeur/mineur
- Durée : `librosa.get_duration()`

**`song_manager.py`**
- CRUD via SQLite (aiosqlite pour async)
- `import_song(file)` : crée l'entrée, lance la séparation en background (asyncio task ou thread)
- `list_songs()`, `get_song(id)`, `delete_song(id)`

**`server.py`**
```
POST /api/songs/import          # Upload fichier → lance séparation
     Body: multipart/form-data (file, title?, artist?)
     Response: { song_id, job_id }

GET  /api/jobs/{job_id}         # Statut de la séparation
     Response: { status, progress, error }

GET  /api/songs                 # Liste des chants (status=ready)
     Response: [{ id, title, artist, bpm, key, duration, stems }]

GET  /api/songs/{id}            # Détails d'un chant
     Response: { id, title, artist, bpm, key, duration, stems }

GET  /api/songs/{id}/stems/{stem}.wav   # Télécharge un stem WAV
     Response: audio/wav (streaming, Range support pour seek)

DELETE /api/songs/{id}          # Supprime chant + stems

GET  /                          # Sert index.html
GET  /css/* /js/*               # Static files
```

#### Étape 2 : Frontend — Stem Player

**`stem-player.js`** (composant central)
```
AudioContext (48kHz)
    │
    ├── GainNode (master volume)
    │     │
    │     ├── GainNode (vocals)  ← fetch /api/songs/{id}/stems/vocals.wav
    │     │     └── AudioBufferSourceNode
    │     │
    │     ├── GainNode (drums)   ← fetch /api/songs/{id}/stems/drums.wav
    │     │     └── AudioBufferSourceNode
    │     │
    │     ├── GainNode (bass)    ← ...
    │     ├── GainNode (guitar)
    │     ├── GainNode (piano)
    │     └── GainNode (other)
    │
    └── AnalyserNode (waveform visualization)
```

Fonctionnalités :
- Charge tous les stems en parallèle via `fetch()` + `decodeAudioData()`
- Démarre tous les `AudioBufferSourceNode` au même instant (synchronisation parfaite)
- **Mute** : `gainNode.gain.value = 0` (instantané)
- **Solo** : mute tous sauf le stem sélectionné
- **Volume** : slider → `gainNode.gain.setValueAtTime()`
- **Seek** : stop all sources, recréer avec `start(0, seekTime)`
- **Pause/Resume** : `AudioContext.suspend()` / `AudioContext.resume()`

**`waveform.js`**
- Calcule les peaks de chaque stem une fois au chargement
- Dessine les waveforms sur Canvas (une par stem)
- Curseur de position synchronisé avec le playback
- Couleur par type de stem (voix=bleu, drums=rouge, basse=vert, etc.)

**`transport.js`**
- Play/Pause (espace), Stop
- Barre de seek cliquable
- Affichage temps courant / durée totale
- BPM et tonalité détectés (informatif)

**`song-library.js`**
- Liste des chants importés (titre, artiste, durée, statut)
- Bouton "Importer" → dialog upload
- Barre de progression pendant la séparation (polling GET /api/jobs/{id})
- Clic sur un chant → charge les stems dans le player

#### Étape 3 : Frontend — UI/UX

**`asaph.css`** — Thème sombre inspiré PromptDJ
- Fond noir/gris foncé (#0a0a0a, #1a1a1a)
- Accents colorés par stem (voix=#4a9eff, drums=#ff4a4a, basse=#4aff7a, guitare=#ffa94a, piano=#c084fc, other=#64748b)
- Layout responsive (desktop: sidebar + player, mobile: empilé)
- Boutons mute/solo circulaires avec indicateur visuel
- Sliders de volume verticaux ou horizontaux

**Layout**
```
┌─────────────────────────────────────────────────────┐
│  ASAPH                              [Import] [⚙]   │
├──────────┬──────────────────────────────────────────┤
│          │  ♫ Amazing Grace — John Newton           │
│ Library  │  BPM: 72  |  Key: G  |  3:15            │
│          │                                          │
│ Song 1 ● │  ┌──────┐┌──────┐┌──────┐┌──────┐      │
│ Song 2   │  │Vocals││Drums ││Bass  ││Guitar│      │
│ Song 3   │  │ MUTE ││  🔊  ││  🔊  ││  🔊  │      │
│          │  │ ▓▓▓▓ ││ ▓▓░░ ││ ▓▓▓░ ││ ▓▓░░ │      │
│          │  │~~~~~~││~~~~~~││~~~~~~││~~~~~~│      │
│          │  ├──────┤├──────┤├──────┤├──────┤      │
│          │  │Piano ││Other │                        │
│          │  │  🔊  ││  🔊  │                        │
│          │  │ ▓▓░░ ││ ▓░░░ │                        │
│          │  │~~~~~~││~~~~~~│                        │
│          │  └──────┘└──────┘                        │
├──────────┴──────────────────────────────────────────┤
│  [◀◀] [ ▶ ] [▶▶]   ━━━━━━━●━━━━━━━━━   01:42/03:15│
└─────────────────────────────────────────────────────┘
```

**Raccourcis clavier**
- `Espace` : Play/Pause
- `1-6` : Toggle mute stem 1-6
- `Shift+1-6` : Solo stem 1-6
- `←/→` : Seek ±5s
- `↑/↓` : Volume master ±5%

#### Étape 4 : Tests et polish

- Import d'un fichier MP3 → vérifier la séparation complète
- Import d'un fichier MP4 (vidéo) → vérifier l'extraction audio + séparation
- Playback de 6 stems synchronisés → vérifier l'absence de décalage
- Mute/solo/volume → vérifier la réactivité instantanée
- Seek → vérifier la reprise synchronisée
- Import de plusieurs chants → vérifier la bibliothèque
- Test sur mobile (responsive) → vérifier l'utilisabilité tactile
- Test de fichiers longs (>5min) → vérifier les performances mémoire

### Dépendances Python (Phase 1)

```
fastapi
uvicorn[standard]
aiosqlite
python-multipart          # Upload fichiers
demucs                    # Séparation stems (inclut torch)
librosa                   # Analyse audio
soundfile                 # Lecture/écriture WAV
ffmpeg-python             # Extraction audio depuis vidéo
pydantic
```

---

## Phase 2 - Structure, Navigation Non-Linéaire et Worship Spontané

Le but de cette phase est de transformer le lecteur linéaire (Phase 1) en un instrument flexible pour l'improvisation live.

- **Modèle de sections et segmentation** :
  - Ajout de sections au modèle Song (Verse, Chorus, Bridge, Instrumental, Tag).
  - Détection automatique (biaisée ou par IA type segmentation structurelle), ou édition manuelle (drag de frontières sur la waveform).
- **Moteur de lecture non-linéaire (Web Audio API)** :
  - Au lieu d'un simple play/pause global, implémentation d'un "scheduler" audio avec quantification (ex: saut à la prochaine section "sur le temps fort de la mesure suivante").
  - Looping parfait (cross-fade si nécessaire) d'une section sélectionnée.
- **Dynamiques expressives (Live)** :
  - Presets de mixage "Doux" (Pads/Piano seuls) vs "Plein" (tutti).
  - Crossfades paramétrables pour des changements de dynamique brutaux ou fondus.
- **Modification de tempo et tonalité en direct** :
  - Transposition (pitch shift des stems) pour s'adapter au chanteur.
  - Changement de tempo interactif (time stretch web-based comme SoundTouch.js ou Tone.js).
- **Mode Ambiance/Prière (Pads Generator)** :
  - Possibilité de tenir une note / un accord d'ambiance de façon illimitée à la fin d'un chant ou pendant un bridge.
- **Paroles et accords optionnels** :
  - Affichage téléprompter synchronisé avec la section en cours.
- **Enchaînements et Transitions (Mixeur & Pad)** :
  - **Persistance du Mixeur** : Option pour conserver les volumes et mutes lors du passage d'un chant à l'autre.
  - **Transitions Automatisées du Pad** : Option "Fade In" automatique du Pad lors du chargement d'un chant, et "Fade Out" progressif lors du lancement de la lecture.

---

## Phase 3 - Accompagnement IA (MagentaRT)

- Intégration de MagentaRT (nécessite GPU distant)
- Mode génération : accompagnement temps réel à partir de grilles d'accords
- Les stems séparés servent de référence harmonique pour guider MagentaRT
- Remplacement de stem : muter un stem + le remplacer par une version IA dans un style différent
- Presets de style worship : hymnal, contemporary, acoustic, gospel
- Style engine : prompts textuels section-aware
- Synergie : stems originaux + IA mixés ensemble

---

## Phase 4 - Suivi intelligent du chanteur

- Micro via WebRTC → détection pitch (CREPE/PYIN)
- Suivi tempo : ajustement BPM en temps réel
- Détection de section : DTW sur contours mélodiques
- Auto-avance des sections basée sur la position du chanteur

---

## Portage Tauri (après MVP web validé)

- Le frontend HTML/JS/CSS fonctionne tel quel dans Tauri WebView
- Backend Python lancé comme sidecar Tauri (ou réécrit partiellement en Rust)
- SQLite natif via Tauri plugin
- Séparation stems : sidecar Python avec Demucs (GPU local si disponible)
- Stems stockés localement (pas de serveur distant nécessaire pour le playback)
- Distribution : .exe (Windows), .dmg (Mac), .deb/.AppImage (Linux), .apk (Android)

---

## Vérification MVP

1. `pip install -e .` dans le dossier `asaph/`
2. `python -m asaph.server` (lance FastAPI sur :8000)
3. Ouvrir `http://localhost:8000`
4. **Import** : cliquer "Import" → uploader un MP3 ou MP4
5. Vérifier la barre de progression de la séparation
6. Une fois terminé, le chant apparaît dans la bibliothèque
7. Cliquer sur le chant → les 6 stems se chargent
8. **Play** → vérifier la lecture synchronisée
9. **Mute** vocals → vérifier que la voix disparaît instantanément
10. **Solo** piano → vérifier qu'on n'entend que le piano
11. **Seek** → vérifier la reprise synchronisée sans décalage
12. **Volume** → ajuster chaque stem indépendamment
13. Tester les raccourcis clavier (espace, 1-6, shift+1-6)
