# Recherche : Séparation de stems par IA

## Principe

Un modèle IA prend n'importe quel audio (ou vidéo) et le sépare en stems individuels (voix, drums, basse, guitare, piano, etc.) que l'on peut ensuite mute/solo/mixer librement pendant la lecture.

---

## État de l'art (2026)

Les meilleurs modèles atteignent une qualité professionnelle (~9-12 dB SDR) :

| Modèle | Type | Stems | Qualité (SDR) | Licence |
|---|---|---|---|---|
| **BS-RoFormer** | Open-source | 6 | 9.92 dB (meilleur overall) | MIT |
| **Mel-RoFormer** | Open-source | 6 | 9.64 dB (meilleur voix) | MIT |
| **HTDemucs v4** (Meta) | Open-source | 4-6 | 9.20 dB | MIT |
| **MDX-Net** | Open-source | 4 | ~9.0 dB | MIT |
| **Spleeter** (Deezer) | Open-source | 2-5 | ~6.0 dB (obsolète) | MIT |

### Benchmark standard (MUSDB18HQ, SDR en dB)

| Modèle | Voix | Drums | Basse | Autre | Moyenne |
|--------|------|-------|-------|-------|---------|
| **BS-RoFormer** | 10.78 | 9.61 | **11.43** | - | **9.92** |
| **Mel-RoFormer** | **11.21** | **9.91** | 9.64 | - | 9.64 |
| **HTDemucs FT** | ~10.5 | ~9.5 | ~10.5 | - | 9.20 |
| **MDX-Net** | ~10.0 | ~9.0 | ~10.0 | - | ~9.0 |
| **Spleeter** | ~6.5 | ~6.0 | ~5.5 | - | ~6.0 |

Interprétation :
- 9+ dB : Qualité professionnelle, utilisable en production commerciale
- 6-8 dB : Bon pour la pratique, le remixage, usage non-critique
- <6 dB : Qualité amateur/expérimentale

### Qualité perceptuelle (Meta SAM Audio Benchmarks, janvier 2026)
- **AudioShake** : #1 pour la séparation professionnelle
- **LALAL.AI** : Plus petit écart avec SAM Audio parmi les solutions commerciales

---

## Solutions open-source / self-hosted

### 1. Demucs v4 (HTDemucs) — Meta/Facebook Research
- **Stems** : 4-6 (voix, drums, basse, other + piano, guitare en mode 6s)
- **Qualité** : 9.00-9.20 dB SDR
- **Technologie** : Hybrid Transformer avec double U-Net (domaines temporel + fréquentiel)
- **Plateforme** : Python, CPU/GPU local
- **Vidéo** : Non natif (extraire l'audio d'abord via ffmpeg)
- **API** : Peut être wrappé avec une API custom
- **Licence** : MIT (usage commercial autorisé)
- **Prix** : Gratuit
- **Vitesse** : ~5-15 min/chanson selon le hardware
- **Variantes** :
  - `htdemucs` : Modèle de base 4 stems
  - `htdemucs_ft` : Fine-tuned (4x plus lent, meilleure qualité pop/R&B)
  - `htdemucs_6s` : 6 stems (ajoute piano et guitare)
- **Note** : Repo original archivé, développement actif sur github.com/adefossez/demucs

### 2. BS-RoFormer (Band-Split RoFormer)
- **Stems** : 6
- **Qualité** : 9.92 dB SDR (meilleur modèle actuel)
- **Technologie** : Transformer avec représentation band-split du signal
- **Licence** : MIT
- **Prix** : Gratuit
- **Forces** : Meilleure performance globale, surtout pour la basse (11.43 dB SDR)

### 3. Mel-RoFormer
- **Stems** : 6
- **Qualité** : 9.64 dB SDR, meilleure isolation vocale (11.21 dB vs 10.78 dB)
- **Technologie** : Transformer optimisé mel-fréquence
- **Licence** : MIT
- **Forces** : Top pour voix et drums, reverb tails plus propres

### 4. Ultimate Vocal Remover (UVR) v5.6
- **Stems** : Variable (supporte MDX-Net, Demucs, BS-RoFormer, VR Architecture)
- **Qualité** : Haute (utilise les modèles SOTA)
- **Plateforme** : Windows, macOS, Linux (GUI desktop)
- **Vidéo** : Oui (MP3, WAV, FLAC, OGG, MP4, MKV, AVI via FFmpeg)
- **Licence** : MIT
- **Prix** : Gratuit
- **Forces** : Meilleure option desktop gratuite, multi-modèles, communauté active

### 5. Spleeter (Deezer)
- **Stems** : 2, 4 ou 5
- **Qualité** : ~6.5 dB SDR (en dessous des modèles récents)
- **Licence** : MIT
- **Statut** : En maintenance, supplanté par les modèles plus récents

### 6. MVSEP (Music Voice Separation)
- **Stems** : Variable (100+ configurations de modèles)
- **Plateforme** : Web + iOS/Android
- **Vidéo** : Oui
- **Prix** : Gratuit avec pubs, crédits optionnels pour les fonctionnalités premium
- **Forces** : Accès aux derniers modèles SOTA, le plus complet en gratuit

---

## Applications desktop

### 1. Steinberg SpectraLayers Pro 12
- **Stems** : 7+ (voix, drums, basse, guitare, piano, cuivres, + modules avancés)
- **Qualité** : Excellente
- **Prix** : ~€369
- **Forces** : Édition spectrale manuelle, séparation kick/snare/hi-hat, lead/backing vocals

### 2. iZotope RX 11
- **Stems** : 4
- **Qualité** : Excellente
- **Prix** : $399-$1199
- **Forces** : Standard de l'industrie pour la réparation audio

### 3. Logic Pro 11.2 (Apple)
- **Stems** : 6 (voix, drums, basse, guitare, piano, other)
- **Prix** : $199.99 (DAW complet inclus)
- **Requis** : Apple Silicon (M-series)
- **Forces** : Meilleur rapport qualité-prix si déjà sur Mac

### 4. RipX DAW
- **Stems** : 6+
- **Prix** : £99-£198
- **Forces** : Édition au niveau des notes individuelles dans l'audio polyphonique

### 5. zplane PEEL STEMS
- **Stems** : 4
- **Type** : Plugin VST3/AU/AAX temps réel
- **Latence** : ~480ms (compensée automatiquement par le DAW)
- **Forces** : Seul plugin offrant la séparation en temps réel dans un DAW

---

## Apps web/mobile avec playback et contrôle de stems

### 1. Moises.ai
- **Stems** : 5+ (voix, drums, basse, guitare, piano, other)
- **Vidéo** : Oui (MP4, MKV, AVI)
- **API** : Oui (nécessite URL publique)
- **Playback temps réel** : Oui (mute/solo/volume par stem)
- **Prix** : Gratuit (5 pistes), Premium $3.99/mois, Pro $9.99/mois
- **Forces** : Meilleure app mobile, détection d'accords, contrôle tempo, pitch shift, métronome

### 2. Gaudio Studio
- **Stems** : 6 (voix, drums, basse, guitare électrique, piano, other)
- **Vidéo** : Oui
- **Playback temps réel** : Oui
- **Prix** : Freemium
- **Forces** : Meilleur séparateur dans le navigateur, qualité lossless

### 3. Fadr.com
- **Stems** : Jusqu'à 16 (le plus de stems de tous les services)
- **Vidéo** : Oui
- **Playback temps réel** : Oui
- **Prix** : Gratuit (4 stems illimités en MP3)
- **Faiblesses** : Harmonies souvent non détectées, artefacts sifflants

### 4. BandLab Splitter
- **Stems** : 2, 4 ou 6 (voix, drums, basse, guitare, cordes, piano avec membership)
- **Vidéo** : Oui
- **Playback** : Oui (dans BandLab Studio)
- **Prix** : Gratuit (2-4 stems, 2 splits/jour), Membership pour 6 stems
- **Forces** : Conversion stems → MIDI, workflow intégré

### 5. LALAL.AI
- **Stems** : 7-8 (voix, instrumental, drums, basse, piano, guitare électrique, guitare acoustique, synth)
- **Vidéo** : Oui
- **Plugin DAW** : Oui (VST/AU)
- **API** : Oui (REST API v1)
- **Prix** : $0.063-$0.167/minute selon le forfait
- **Forces** : Modèles Phoenix (guitare) et Orion (piano/synth), excellent pour les instruments worship

---

## APIs intégrables

| Service | Qualité | Latence | Prix | Stems | Vidéo | Point fort |
|---|---|---|---|---|---|---|
| **AudioShake** | #1 (Meta) | **<50ms (SDK)** | centimes/min | Variable | Oui | Seul à offrir du temps réel de qualité |
| **LALAL.AI** | Excellent | Offline | $0.06-0.17/min | 7-8 | Oui | Meilleur pour piano/guitare acoustique |
| **StemSplit** | Haut | Offline | $0.10/min | 4+ | Oui | API la plus propre, détection BPM/tonalité incluse |
| **Moises.ai** | Bon | Offline | $3.99-9.99/mois | 5+ | Oui | Features pratique (accords, tempo) |

---

## Défis spécifiques à la musique worship

- **Pads/nappes souvent dans "other"** : la plupart des modèles ne séparent pas pads/strings/synths individuellement
- **Complexité harmonique** : le worship utilise souvent des couches denses (pads + keys + guitare acoustique) qui posent problème à l'IA
- **Réverbération** : la production worship utilise beaucoup de reverb, causant du bleed entre stems
- **Enregistrements live** : beaucoup de pistes worship sont des enregistrements live, plus difficiles à séparer

---

## Considérations légales

- **Logiciel de séparation** : la licence MIT des modèles open-source autorise l'usage commercial
- **Contenu musical** : la séparation ne donne pas de droits sur la musique elle-même
- **Usage en église** : la licence CCLI couvre le playback mais probablement pas la manipulation/séparation de stems
- **Domaine public** : les hymnes traditionnels sont libres de droits
- **Usage personnel/pratique** : généralement acceptable sous le fair use

---

## Recommandation pour Asaph

### Architecture proposée

```
Audio/Vidéo source (YouTube, fichier local, etc.)
        │
        ▼
┌─────────────────────────────────┐
│  Pipeline de séparation offline │
│  (BS-RoFormer ou HTDemucs)      │
│  Self-hosted, MIT, gratuit      │
│  ~5-15 min/chanson              │
└──────────┬──────────────────────┘
           │
           ▼
┌─────────────────────────────────┐
│  Bibliothèque Asaph            │
│  stems WAV + métadonnées        │
│  (BPM, tonalité, sections)      │
│  détection auto via StemSplit   │
└──────────┬──────────────────────┘
           │
           ▼
┌─────────────────────────────────────────────┐
│  Deux modes de playback                      │
│                                              │
│  Mode STEMS        │  Mode GÉNÉRATION IA     │
│  Playback des      │  MagentaRT génère       │
│  stems séparés     │  l'accompagnement       │
│  mute/solo/mix     │  en temps réel          │
│  par instrument    │  guidé par les stems    │
│                    │  comme référence audio   │
└────────────────────┴─────────────────────────┘
```

### Choix technologiques recommandés

1. **Modèle de séparation** : BS-RoFormer (meilleur) ou HTDemucs 6s (plus stable, mieux documenté)
2. **Self-hosted** sur le même serveur GPU que MagentaRT
3. **Traitement offline** à l'import (meilleure qualité)
4. **Stockage des stems** en WAV dans la bibliothèque de chants
5. **Playback** via Web Audio API (zéro latence, tout dans le navigateur)
6. **Passerelle vers la génération IA** : les stems séparés peuvent servir de référence audio pour guider MagentaRT

### Avantage compétitif

Aucune des solutions concurrentes (Prime, Playback) ne permet cela :
- **Importer n'importe quel audio/vidéo** d'un chant connu
- **Séparer automatiquement** en stems
- **Mixer librement** pendant le culte (muter le piano si on a un pianiste live, etc.)
- **Sans acheter de morceaux** individuellement
- Le tout **combiné avec la génération IA** pour compléter ou remplacer des parties manquantes
