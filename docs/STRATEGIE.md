# Asaph — Stratégie produit

## Vision

> **Asaph donne à n'importe quelle petite église le son d'un groupe de louange complet, à partir d'un simple fichier audio.**

Un worship leader importe un chant (MP3, vidéo YouTube, enregistrement), Asaph sépare automatiquement les instruments, et le dimanche il joue les stems dont il a besoin — en mutant ceux que ses musiciens jouent en live.

---

## Utilisateur cible

**Samuel, worship leader dans une église de 30 personnes.**

- Il est souvent le seul musicien, ou accompagné d'un guitariste
- Il n'est pas technicien : il veut que "ça marche"
- Il prépare le culte le samedi soir en 30 minutes
- Le dimanche, il ne peut pas toucher un écran toutes les 10 secondes
- Son budget est quasi nul
- Il connaît les chants par cœur mais n'a pas d'orchestre

**Ce que Samuel fait aujourd'hui :**
- Il joue seul à la guitare/piano → son pauvre, pas de drums, pas de basse
- Ou il passe un backing track YouTube → pas de contrôle, pas de personnalisation
- Ou il ne fait rien → l'église chante a cappella

**Ce qu'Asaph lui donne :**
- Il prend le MP3 d'un chant qu'il aime
- Asaph le sépare en stems en quelques minutes
- Il mute la guitare (il la joue lui-même) et la voix lead (c'est lui qui chante)
- Le dimanche, il lance le playback : drums + basse + piano + pads sonnent comme un vrai groupe
- Il a juste à chanter et jouer sa guitare

---

## Principes UX

### 1. "3 clics jusqu'à la musique"

L'expérience principale doit être :
1. **Importer** un fichier audio
2. **Attendre** la séparation (une seule fois)
3. **Jouer** avec les stems qu'on veut

Pas de configuration, pas de compte, pas de tutoriel obligatoire. L'app doit être compréhensible en 10 secondes.

### 2. "Le dimanche, zéro stress"

Le mode live doit être **infaillible** :
- Un seul gros bouton PLAY visible
- Pas de menus, pas de popups, pas de surprises
- Les stems sont pré-chargés (pas d'attente au moment du play)
- Si l'app crash, elle reprend où elle en était
- Mode "verrouillage écran" pour éviter les fausses manips tactiles

### 3. "Pas un DAW, pas un DJ tool"

Asaph n'est pas Ableton. C'est un **lecteur intelligent** :
- Pas de timeline éditable avec des clips
- Pas de routing audio complexe
- Pas de paramètres cachés dans des sous-menus
- Les seuls contrôles visibles : play, mute, volume, seek
- Tout le reste (import, réglages) est dans un écran de **préparation** séparé

### 4. "Le son d'abord"

La qualité audio est non-négociable :
- Séparation de stems avec le meilleur modèle disponible (BS-RoFormer > HTDemucs)
- Playback sans artefacts, sans décalage entre stems
- Volume équilibré par défaut (pas besoin de mixer)

### 5. "Gratuit et sans barrière"

- Pas d'abonnement, pas d'achat par morceau
- Pas de compte obligatoire (tout local)
- Pas de connexion internet requise pour le playback (seulement pour la séparation si GPU distant)

---

## Deux écrans, deux moments

L'app se divise en deux contextes d'usage très distincts :

### Écran PRÉPARER (samedi soir)

C'est ici que Samuel prépare son culte. Il peut prendre son temps.

```
┌─────────────────────────────────────────────────────┐
│  ASAPH                                    [⚙]      │
│                                                      │
│  Mes chants                        [+ Importer]     │
│  ─────────────────────────────────────────────       │
│                                                      │
│  ┌───────────────────────────────────────────┐      │
│  │ 🎵 Amazing Grace              3:15  G 72 │ [▶]  │
│  │    John Newton — 6 stems prêts            │      │
│  ├───────────────────────────────────────────┤      │
│  │ 🎵 10 000 Reasons             5:42  D 74 │ [▶]  │
│  │    Matt Redman — 6 stems prêts            │      │
│  ├───────────────────────────────────────────┤      │
│  │ 🔄 Way Maker                  en cours... │      │
│  │    Sinach — Séparation 67%                │      │
│  ├───────────────────────────────────────────┤      │
│  │ 🎵 How Great Is Our God       4:23  A 78 │ [▶]  │
│  │    Chris Tomlin — 6 stems prêts           │      │
│  └───────────────────────────────────────────┘      │
│                                                      │
│  ╔═══════════════════════════════════════════╗      │
│  ║  Culte du 13 avril                        ║      │
│  ║  ┌─────────────────────────────────┐      ║      │
│  ║  │ 1. Amazing Grace               │ [×]  ║      │
│  ║  │ 2. 10 000 Reasons              │ [×]  ║      │
│  ║  │ 3. How Great Is Our God        │ [×]  ║      │
│  ║  └─────────────────────────────────┘      ║      │
│  ║  [+ Ajouter un chant]                     ║      │
│  ║                                            ║      │
│  ║            [ ▶ LANCER LE CULTE ]           ║      │
│  ╚═══════════════════════════════════════════╝      │
└─────────────────────────────────────────────────────┘
```

Fonctionnalités de l'écran PRÉPARER :
- **Importer** : glisser-déposer ou bouton upload (MP3, WAV, MP4, M4A, OGG, FLAC)
- **Bibliothèque** : liste des chants importés avec statut, BPM, tonalité détectés
- **Pré-écouter** : cliquer sur un chant pour ouvrir le mixer de stems et configurer quels stems garder
- **Setlist** : composer l'ordre des chants pour le culte (drag & drop)
- **Configuration stems par chant** : pré-régler les mutes/volumes pour chaque chant du setlist

Quand Samuel clique sur un chant pour le configurer :

```
┌─────────────────────────────────────────────────────┐
│  ← Retour    Amazing Grace                          │
│  John Newton  |  G major  |  72 BPM  |  3:15       │
│                                                      │
│  Quels instruments garder ?                          │
│                                                      │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐       │
│  │ 🎤     │ │ 🥁     │ │ 🎸     │ │ 🎸     │       │
│  │ Voix   │ │ Drums  │ │ Basse  │ │ Guitare│       │
│  │        │ │        │ │        │ │        │       │
│  │  OFF   │ │   ON   │ │   ON   │ │  OFF   │       │
│  │ (moi)  │ │        │ │        │ │ (moi)  │       │
│  └────────┘ └────────┘ └────────┘ └────────┘       │
│  ┌────────┐ ┌────────┐                              │
│  │ 🎹     │ │ 🎶     │                              │
│  │ Piano  │ │ Autres │                              │
│  │        │ │        │                              │
│  │   ON   │ │   ON   │                              │
│  └────────┘ └────────┘                              │
│                                                      │
│  Annotation : "Je joue guitare + je chante"          │
│                                                      │
│  ━━━━━━━━━━━━━━━●━━━━━━━━━━━━   01:42 / 03:15      │
│               [ ▶ Pré-écouter ]                      │
└─────────────────────────────────────────────────────┘
```

### Écran JOUER (dimanche matin) — L'Instrument de Worship

C'est le mode live. Ce n'est **pas un lecteur MP3 linéaire**, mais un véritable **instrument d'accompagnement** pour le worship spontané. Le worship leader doit pouvoir réagir à l'atmosphère sans être contraint par un script figé.

```
┌─────────────────────────────────────────────────────┐
│  Amazing Grace                                      │
│                                                     │
│   [ INTRO ]  [ VERSE 1 ]  [ CHORUS ]  [ VERSE 2 ]   │
│   [ CHORUS ] [ BRIDGE ]   [ INSTR ]   [ TAG / OUT]  │
│                                                     │
│   Dynamique :                                       │
│   [ 🔈 Doux (Pad/Piano) ]  [ 🔊 Plein (Drums/Bass) ]│
│                                                     │
│   Boucle / Spontané :                               │
│   [ 🔁 Looper la section ]  [ ☁️ Pause Pad/Ambiance] │
│                                                     │
│   Tempo :                                           │
│   [ ⏪ Ralentir ]  [ 72 BPM ]  [ ⏩ Accélérer ]      │
│                                                     │
│   Stems (Urgence) :  🥁 ON  🎸 ON  🎹 ON  🎶 ON      │
│                                                     │
│   ◀ Précédent              Suivant ▶               │
│   (10 000 Reasons)     (How Great Is Our God)       │
└─────────────────────────────────────────────────────┘
```

Fonctionnalités de l'écran JOUER (Instrument Mode) :
- **Navigation non-linéaire par section** : Cliquez sur le nom d'une section musicale (Chorus, Bridge) pour y sauter instantanément à la fin de la mesure courante, ou au clic (selon paramètre de quantification).
- **Contrôle de dynamique "Doux/Plein"** : Un clic pour couper instantanément la section rythmique et faire retomber la pression (idéal pour un murmure de prière spontanée).
- **Mode Boucle / Infini** : Maintenir l'instrumentation en boucle sur une progression d'accords pour faire durer un passage.
- **Bouton Pause Pad/Ambiance** : Fait fondre les instruments rythmiques et garde un pad/nappe (synthé ou piano soutenu) pour un temps de prière libre.
- **Réglage du Tempo Live** : Permet de s'adapter si l'assemblée accélère ou ralentit l'atmosphère.
- **Plus de barre de progression linéaire** : Remplacée par un indicateur de la section en cours et de son déroulement.

---

## Flux utilisateur complet

```
                    SAMEDI SOIR (Préparation)
                    ────────────────────────

     ┌──────────┐     ┌──────────────┐     ┌──────────────┐
     │ Importer │────▶│ Séparation   │────▶│ Configurer   │
     │ un audio │     │ IA (attente) │     │ les stems    │
     └──────────┘     └──────────────┘     └──────┬───────┘
                                                   │
                                                   ▼
                                           ┌──────────────┐
                                           │ Composer le  │
                                           │ setlist      │
                                           └──────┬───────┘
                                                   │
                    DIMANCHE MATIN (Live)           │
                    ────────────────────            │
                                                   ▼
     ┌──────────┐     ┌──────────────┐     ┌──────────────┐
     │ Ouvrir   │────▶│ Lancer le    │────▶│ Play chant   │
     │ Asaph    │     │ culte        │     │ par chant    │
     └──────────┘     └──────────────┘     └──────────────┘
```

---

## Différenciation concurrentielle

|  | **Prime / Playback** | **Moises** | **Asaph** |
|---|---|---|---|
| **Source des chants** | Catalogue propriétaire (achat/location) | N'importe quel audio | N'importe quel audio |
| **Séparation stems** | Non (stems pré-faits) | Oui | Oui |
| **Orientation** | Worship (100%) | Pratique musicale générale | Worship (100%) |
| **Setlist / mode live** | Oui (avancé) | Non | Oui (simplifié) |
| **UX** | Complexe (beaucoup de features) | Moyenne | Ultra-simple (2 écrans) |
| **Prix** | $10-40/morceau + abonnement | $4-10/mois | Gratuit |
| **Plateforme** | Apple only | Web + mobile | Web → Desktop → Android |
| **Cible** | Églises moyennes/grandes | Musiciens tous genres | Petites églises |

### Ce qu'Asaph fait mieux que tous les autres

1. **Zéro coût par chant** : importer n'importe quel audio, pas de catalogue à acheter
2. **UX "dimanche matin"** : deux écrans, zéro complexité, gros boutons
3. **Cross-platform** : fonctionne sur PC, Mac, Android, pas enfermé dans Apple
4. **Pensé pour les petites églises** : pas besoin d'être technicien pour l'utiliser

### Ce qu'Asaph ne fait PAS (volontairement)

- Pas de routing audio multi-sortie (pas d'interface audio requise)
- Pas d'édition de timeline (c'est un lecteur, pas un DAW)
- Pas de MIDI out (ProPresenter) — phase future
- Pas de click track séparé — phase future
- Pas de marketplace de chants (les chants viennent de l'utilisateur)

---

## Métriques de succès du MVP

| Métrique | Objectif |
|---|---|
| Temps import → playback (1er usage) | < 10 min (dont ~5-8 min de séparation) |
| Temps préparation d'un setlist | < 5 min pour 4 chants |
| Temps pour lancer un chant (dimanche) | < 3 secondes |
| Nombre de clics pour jouer (dimanche) | ≤ 2 (ouvrir setlist → play) |
| Qualité de séparation perçue | "On dirait un vrai groupe" |
| Crashes pendant un culte | 0 |
| Taille de l'app (futur Tauri) | < 50 MB (hors modèle IA) |

---

## Roadmap produit

### v0.1 — "Ça marche" (MVP)
- Import audio (MP3, WAV, M4A, MP4)
- Séparation 6 stems (HTDemucs 6s)
- Détection BPM + tonalité
- Playback avec mute/solo/volume par stem
- Bibliothèque de chants locale
- Interface web minimaliste

### v0.2 — "Prêt pour dimanche"
- Écran PRÉPARER / Écran JOUER séparés
- Setlists (composer, réordonner, sauvegarder)
- Pré-configuration des stems par chant
- Auto-enchaînement des chants
- Verrou écran en mode live
- Raccourcis clavier

### v0.3 — "Mieux que YouTube"
- Transposition (pitch shift)
- Changement de tempo (time stretch)
- Boucle de section (A-B repeat)
- Import par URL (YouTube, etc.)

### v0.4 — "Comme un vrai groupe"
- Détection automatique des sections (verse, chorus, bridge)
- Navigation par sections (jump, loop)
- Paroles synchronisées (import ou Whisper)
- Click track avec cues de sections

### v0.5 — "Desktop"
- Portage Tauri (Windows, Mac, Linux)
- Séparation stems locale (CPU/GPU)
- Mode hors-ligne complet

### v0.6 — "Android"
- Portage Tauri Android
- Interface tactile optimisée
- Séparation stems via serveur (le téléphone n'a pas de GPU suffisant)

### v1.0 — "L'accompagnateur IA"
- MagentaRT : génération d'accompagnement en temps réel
- Remplacement de stems par des versions IA dans un style différent
- Suivi du chanteur (tempo, position dans le chant)

---

## Nom et identité

**Asaph** — Chef des musiciens du roi David (1 Chroniques 16:5).
Symbolise : le musicien qui sert, qui accompagne, qui rend la louange possible.

**Tagline possible** : "Votre groupe de louange, dans votre poche."

**Palette de couleurs** :
- Fond : noir profond (#0a0a0a)
- Surfaces : gris foncé (#1a1a1a, #252525)
- Accent primaire : bleu worship (#4a9eff) — confiance, sérénité
- Stems : couleurs distinctes et douces
  - Voix : bleu (#4a9eff)
  - Drums : rouge corail (#ff6b6b)
  - Basse : vert (#4aff7a)
  - Guitare : orange (#ffa94a)
  - Piano : violet (#c084fc)
  - Autres : gris (#94a3b8)
