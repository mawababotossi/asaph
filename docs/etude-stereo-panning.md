# Etude : Panning stéréo par stem

## Objectif

Permettre de balancer chaque stem (vocals, drums, bass, guitar, piano, other) dans le champ stéréo gauche/droite, comme sur une console de mixage.

## Architecture audio actuelle

```
Tone.Player (stem) ──→ masterFadeNode (Tone.Volume) ──→ Tone.Destination
                          ↑
          volume et mute gérés directement sur le Player
```

- Chaque stem est un `Tone.Player` connecté directement au `masterFadeNode`
- Le volume est appliqué via `player.volume.value`
- Le mute est appliqué via `player.mute`
- Pas de noeud intermédiaire entre le player et le master

**Fichiers concernés :**
- `asaph/web/src/store/audioSlice.ts` — chaîne audio, state, actions
- `asaph/web/src/types/index.ts` — interfaces `StemState`, `MixerState`
- `asaph/web/src/components/Mixer/ChannelStrip.tsx` — UI par stem
- `asaph/web/src/components/Mixer/Fader.tsx` — slider de volume
- `asaph/web/src/api/client.ts` — sauvegarde du mixer state
- Backend : modèle pydantic Song + schéma DB pour `mixer_state`

## API Tone.js disponibles

### Option A : `Tone.Panner`

Noeud dédié au panning stéréo simple (gauche/droite).

```typescript
const panner = new Tone.Panner(0) // 0 = centre
panner.pan.value = -0.5           // 50% gauche
panner.pan.value = 1              // hard right
```

- `pan` : Signal de -1 (gauche) à +1 (droite), défaut 0
- Supporte `rampTo(value, time)` pour des transitions douces
- Gère automatiquement la conversion mono → stéréo

### Option B : `Tone.PanVol` (recommandé)

Combine `Tone.Panner` + `Tone.Volume` en un seul noeud.

```typescript
const panVol = new Tone.PanVol(0, 0) // pan=centre, volume=0dB
panVol.pan.value = -0.5
panVol.volume.value = -6
panVol.mute = true
```

**Avantages par rapport à Panner seul :**
- Un seul noeud au lieu de deux (panner + volume séparé sur le player)
- Centralise le contrôle audio du stem en un point
- Plus propre architecturalement

## Approche recommandée : `Tone.PanVol`

### Nouvelle chaîne audio par stem

```
Tone.Player ──→ Tone.PanVol (pan + volume + mute) ──→ masterFadeNode ──→ Destination
```

Le `PanVol` remplace les accès directs à `player.volume.value` et `player.mute`, ce qui centralise tout le contrôle audio en un point.

### Modifications nécessaires

#### 1. Types — `asaph/web/src/types/index.ts`

```typescript
export interface StemState {
  volume: number       // 0-100
  muted: boolean
  solo: boolean
  pan: number          // NOUVEAU : -1 (gauche) à +1 (droite), défaut 0
  color?: string
  isCustom?: boolean
}

export interface MixerState {
  stems: Record<StemName, StemState>
  masterVolume: number
  // pan est inclus dans StemState, donc automatiquement sauvegardé
}
```

#### 2. Audio slice — `asaph/web/src/store/audioSlice.ts`

**State :** Ajouter `panVolNode` au stem interne (à côté de `player`)

```typescript
// Type interne dans audioSlice
stems: Record<StemName, StemState & { player: Tone.Player | null; panVolNode: Tone.PanVol | null }>
```

**Connexion des stems (Phase 1 & Phase 2) :**

```typescript
// Avant :
player.connect(masterFadeNode)
player.volume.value = Tone.gainToDb(stem.volume / 100)
player.mute = stem.muted

// Après :
const panVolNode = new Tone.PanVol(stem.pan ?? 0, Tone.gainToDb(stem.volume / 100))
panVolNode.mute = stem.muted
player.connect(panVolNode)
panVolNode.connect(masterFadeNode)
```

**Nouvelle action `setStemPan` :**

```typescript
setStemPan: (stemName: StemName, val: number) => {
  const stems = { ...get().stems }
  const stem = stems[stemName]
  stem.pan = Math.max(-1, Math.min(1, val))
  if (stem.panVolNode) {
    stem.panVolNode.pan.value = stem.pan
  }
  set({ stems })
  get()._triggerMixerSave()
}
```

**Mise à jour des actions existantes :**

- `setStemVolume` : utiliser `stem.panVolNode.volume.value` au lieu de `player.volume.value`
- `toggleMute` / `recalculateMutes` : utiliser `stem.panVolNode.mute` au lieu de `player.mute`
- `disposePadAudio` / cleanup : appeler `panVolNode.dispose()` pour chaque stem

**Sauvegarde mixer (`_triggerMixerSave`) :**

```typescript
const savedState = Object.fromEntries(
  Object.entries(state.stems).map(([name, s]) =>
    [name, { volume: s.volume, muted: s.muted, pan: s.pan }]
  )
)
```

**Restauration mixer (dans `loadSong`) :**

```typescript
if (saved) {
  stem.volume = saved.volume
  stem.muted = saved.muted
  stem.pan = saved.pan ?? 0
  if (stem.panVolNode) {
    stem.panVolNode.volume.value = Tone.gainToDb(saved.volume / 100)
    stem.panVolNode.mute = saved.muted
    stem.panVolNode.pan.value = saved.pan ?? 0
  }
}
```

#### 3. UI — Nouveau composant `PanKnob.tsx`

Un slider horizontal (ou knob rotatif) dans le `ChannelStrip`, entre les boutons S/M et le fader de volume.

```
 [S] [M]
  ◄──●──►   ← PanKnob (-1 à +1)
  ┃██████┃  ← Fader volume
   VOCALS
```

- Range : -1 à +1, pas de 0.01
- Valeur par défaut : 0 (centre)
- Double-clic pour reset au centre
- Affichage : `L50`, `C`, `R50` etc.

#### 4. Backend

- Ajouter le champ `pan` (float, défaut 0) dans le schéma `mixer_state.stems`
- Le backend doit accepter et retourner `pan` dans les endpoints GET/PUT de mixer state
- Rétrocompatibilité : si `pan` est absent dans les données existantes, utiliser 0

## Considérations techniques

| Aspect | Détail |
|--------|--------|
| **Stems mono** | Pas de problème — `Tone.Panner` gère la conversion mono → stéréo nativement |
| **CPU** | +6 noeuds audio (un PanVol par stem) — impact négligeable |
| **Latence** | Aucune latence ajoutée perceptible |
| **Compatibilité navigateurs** | `StereoPannerNode` supporté par tous les navigateurs modernes |
| **Rétrocompatibilité** | Les mixer states existants sans `pan` fonctionnent (défaut à 0 = centre) |
| **Solo/Mute** | Aucun changement — le mute passe par `panVolNode.mute`, le solo reste logique |

## Risques

1. **Migration des données** : Les mixer states existants en DB n'ont pas de champ `pan`. Le backend doit gérer l'absence gracieusement (défaut 0).
2. **UX mobile** : Un pan knob peut être difficile à manipuler sur petit écran. Prévoir un contrôle assez large ou un mode simplifié.

## Résumé

L'ajout du panning stéréo est **faisable et peu risqué**. `Tone.PanVol` est le choix optimal car il simplifie la chaîne audio en combinant pan + volume en un seul noeud. Les modifications touchent principalement `audioSlice.ts` (chaîne audio + actions), les types, le `ChannelStrip` (UI), et le backend (persistance).
