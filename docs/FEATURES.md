# Asaph — Guide des Fonctionnalités

## Vue d'ensemble

Asaph v0.2 propose deux modes distincts:
- **Mode Bibliothèque** (PRÉPARER) : Import, organisation, configuration
- **Mode Player** (JOUER) : Playback live avec contrôles avancés

---

## 📚 Bibliothèque (Mode PRÉPARER)

### Interface DAW-style

La bibliothèque utilise une interface inspirée des DAW professionnels (Logic Pro, Ableton).

#### Vue Liste (BrowserList)
- **Colonnes triables** : Titre, Artiste, BPM, Tonalité, Durée, Date
- **Tri dynamique** : Clic sur en-tête de colonne pour trier (asc/desc)
- **Sélection** : Clic simple pour sélectionner, double-clic pour charger
- **Indicateurs de statut** :
  - 🟢 Point vert : Chant prêt
  - 📊 Barre de progression : Traitement en cours (import/séparation/analyse)
  - 🔴 "Error" : Échec du traitement

#### Barre d'outils (LibraryToolbar)
- **Recherche** : Filtre en temps réel par titre, artiste ou tonalité
- **Filtres** : (À venir) Filtrage par BPM, tonalité, date
- **Actions** :
  - `Importer` : Ajouter un nouveau chant (audio/vidéo)
  - `Preview` : (À venir) Aperçu 30s sans import complet
  - `Restaurer` : Importer une bibliothèque exportée (.zip)
  - `Exporter` : Sauvegarder la bibliothèque complète (chants + stems)

#### Panneau Détails (DetailsPanel)
Affiche les métadonnées du chant sélectionné :
- **Waveform** : Aperçu visuel (placeholder animé)
- **Métadonnées** :
  - 🎵 BPM (détecté automatiquement)
  - 🎸 Tonalité (détection par analyse chromatique)
  - ⏱️ Durée
  - 📅 Date d'ajout
- **Pistes** : Liste des stems disponibles
- **Actions** :
  - `Charger` : Ouvrir le chant dans le player
  - `Exporter` : Télécharger le chant + stems en ZIP
  - `Supprimer` : Retirer de la bibliothèque (avec confirmation)

### Workflow typique

1. **Import** : Cliquer `Importer` → Sélectionner fichier audio/vidéo
2. **Traitement** : Attendre la séparation automatique (5-8 min)
3. **Configuration** : Double-clic sur le chant → S'ouvre dans le player
4. **Organisation** : Utiliser recherche et tri pour retrouver les chants

---

## 🎵 Player (Mode JOUER)

### Navigation par Sections

Asaph détecte automatiquement les sections du morceau (Intro, Verse, Chorus, Bridge, Outro) et permet une navigation non-linéaire pour le worship spontané.

#### Détection Automatique Intelligente

- **Intro** : Début du morceau, court (< 20s), basse énergie
- **Verse** : Sections modérées, mélodie variable, répétitives
- **Chorus** : Haute énergie, sections répétées (numérotées : Chorus 1, 2, 3)
- **Bridge** : Section unique au milieu/fin du morceau
- **Outro** : Fin du morceau, fade out
- **Couleurs automatiques** : Intro (bleu), Verse (vert), Chorus (magenta), Bridge (amber), Outro (indigo)

#### Éditeur de Sections

Accessible via le bouton **"EDIT SONG"** dans la TopBar (raccourci: E).

**Fonctionnalités** :
- **Créer** : Bouton "AJOUTER" ou double-clic sur timeline vide
- **Modifier** :
  - Renommer (clic sur nom)
  - Ajuster début/fin (champs numériques ou drag sur timeline)
  - Changer type (Intro, Verse, Chorus, Bridge, Outro, Manual)
  - Personnaliser couleur (color picker)
- **Supprimer** : Icône poubelle
- **Re-détection** : Bouton "RE-DETECTER AUTO" (remplace toutes les sections)

#### Timeline Interactive (WYSIWYG)

Visible au-dessus des waveforms, permet une édition visuelle directe.

**Actions** :
- **Déplacer** : Drag & drop une section
- **Redimensionner** : Drag les bords gauche/droit
- **Clic** : Queue la section pour navigation
- **Double-clic zone vide** : Créer nouvelle section
- **Clic droit** : Menu contextuel (renommer, changer type, supprimer)

**Indicateurs visuels** :
- **Section active** : Bordure blanche légère
- **Section sélectionnée** : Bordure bleue
- **Section en queue** : Bordure verte (prochaine section)
- **Cues** : Marqueurs triangulaires colorés

#### Boutons de Navigation

Dans la TopBar, sous les contrôles de transport :

- **⏮ Previous Section** : Saute à la section précédente (raccourci: `[` ou `Shift+←`)
- **🔁 Loop Section** : Boucle la section active en continu (raccourci: `L`)
  - État OFF : Gris
  - État ON : Magenta avec glow
- **⏭ Next Section** : Saute à la section suivante (raccourci: `]` ou `Shift+→`)
- **Indicateur section active** : Capsule colorée affichant le nom de la section en cours

#### Loop de Section

Le mode Loop permet de répéter indéfiniment une section pour l'improvisation spontanée.

**Comportement** :
- Active automatiquement si une section est en cours
- Quantifié sur le beat (si l'option est activée dans les settings)
- Points de loop : début et fin de la section
- Se désactive automatiquement en changeant de section (optionnel)

**Cas d'usage worship** :
- Répéter le Chorus pendant une montée d'intercession
- Prolonger le Bridge pour un temps de prière spontanée
- Boucler l'Intro pour l'échauffement du groupe

#### Navigation Intelligente

Deux modes de navigation (configurable dans Settings) :

1. **Immediate** : Saute immédiatement à la section cliquée
2. **Finish First** (défaut) : Termine la section actuelle avant de sauter (transition fluide)

### Système de Cues

Les **cues** sont des marqueurs visuels/audio pour signaler des changements importants pendant le playback (modulations, breaks, changements de dynamique).

#### Types de Cues
- **Modulation (key_change)** : Changement de tonalité
- **Dynamique (dynamic_change)** : Passage doux/fort
- **Solo (solo_warning)** : Instrument en solo
- **Break (drum_break)** : Arrêt rythmique
- **Custom** : Marqueur personnalisé

#### CueEditor

Accessible en bas du player (section dépliable "Cues additionnels").

**Fonctionnalités** :
- **Ajouter un cue** : Cliquer `Ajouter au MM:SS` (timestamp actuel)
- **Configurer** :
  - Type de cue (liste déroulante)
  - Message personnalisé
  - Countdown (secondes avant le cue)
  - Couleur visuelle (6 presets)
- **Supprimer** : Icône poubelle
- **Navigation** : Cliquer sur le timestamp pour seek

#### CueNotification

Affichage automatique avant un cue :
- **Countdown** : "3... 2... 1..." avant le cue
- **Message** : Texte personnalisé
- **Couleur** : Bordure colorée selon le preset choisi
- **Disparaît** : Automatiquement après le passage du cue

### Mixeur et Contrôles

(Voir documentation existante)

---

## 🎨 Design System (Logic Pro)

### Palette de couleurs

#### Surfaces
- `#1e1e1e` Studio Black (fond principal)
- `#2a2a2a` Panel Charcoal (panneaux)
- `#3a3a3a` Control Steel (boutons)
- `#4a4a4a` Elevated Surface (hover)
- `#404040` Divider (bordures)

#### Accents
- `#d946ef` Magenta Waveform (primaire)
- `#c026d3` Magenta Deep (hover)
- `#ff6b35` Record Orange (destructif/important)
- `#10b981` Armed Green (ready/success)
- `#fbbf24` Level Yellow (warning)

#### Texte
- `#ffffff` Pure White (titres)
- `#d1d5db` Silver (texte principal)
- `#9ca3af` Slate (texte secondaire)
- `#6b7280` Muted Gray (labels)

### Typographie

- **Police** : SF Pro, -apple-system, Helvetica Neue, Arial
- **Taille de base** : 12px (dense, style DAW)
- **Petits labels** : 8-10px (uppercase, tracking-wider)
- **Poids** : 400 (normal), 500 (medium), 600 (semi-bold)

### Espacements

- **Padding** : 2-3px (dense)
- **Gaps** : 1-2px entre éléments
- **Border radius** : 3px (minimal, style Logic Pro)

---

## ⌨️ Raccourcis Clavier

(À documenter selon implémentation actuelle)

---

## 📊 Performances

### Optimisations prévues
- WaveSurfer : Lazy loading des waveforms
- Virtualisation : Liste de chants (si > 100 chants)
- Caching : Métadonnées et waveform peaks

---

## 🔄 Prochaines Étapes (Roadmap)

### v0.2 (En cours)
- [x] Library DAW-style
- [x] Système de Cues
- [x] Design Logic Pro
- [ ] Setlists (composer des cultes)
- [ ] Pré-configuration stems par chant
- [ ] Auto-enchaînement chants

### v0.3 "Mieux que YouTube"
- [ ] Transposition (pitch shift)
- [ ] Changement de tempo (time stretch)
- [ ] Boucle de section (A-B repeat)
- [ ] Import par URL (YouTube)

### v0.4 "Comme un vrai groupe"
- [ ] Détection automatique des sections (verse, chorus, bridge)
- [ ] Navigation par sections
- [ ] Paroles synchronisées
- [ ] Click track avec cues de sections

---

*Dernière mise à jour : 2026-04-13*
