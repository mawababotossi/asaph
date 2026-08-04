/**
 * Contrat public du moteur audio.
 *
 * Ce fichier — et tout le répertoire `audio/` — n'importe **ni React ni
 * Zustand**. Le moteur ne connaît ni chant, ni setlist, ni section : il reçoit
 * des URLs de stems et des réglages de mixage, il rend du son. Les notions
 * applicatives (sections, cues, pads liés à la tonalité) restent dans le store,
 * qui s'abonne aux évènements ci-dessous.
 */

import type { StemName, StemState } from '../types'

export type { StemName, StemState }

/** Ce qu'il faut au moteur pour charger un chant, et rien de plus. */
export interface SongAssets {
  id: string
  stems: StemName[]
  /** Durée annoncée par le serveur. `null` → déduite du plus long stem. */
  duration: number | null
}

export interface LoadOptions {
  /** Mixage initial, appliqué au câblage pour éviter tout saut de niveau. */
  stems: Record<StemName, StemState>
  /** Volume master 0-100, appliqué à la destination. */
  masterVolume: number
}

export interface LoadResult {
  /** Durée retenue : celle du serveur si elle existe, sinon le plus long stem. */
  duration: number
  stems: StemName[]
}

/**
 * Trois évènements, et trois seulement.
 *
 * `sectionchange` et `ended` figuraient au plan ; ils n'y sont pas, faute de
 * sens ici. Une section est une donnée applicative que le moteur ignore, et la
 * fin d'un chant se déduit de `time` — l'émettre en plus obligerait à
 * dupliquer la même comparaison des deux côtés de la frontière. `error` non
 * plus : `load()` rejette, ce qui est déjà le canal d'erreur d'une promesse.
 */
export type EngineEvent = 'loadprogress' | 'ready' | 'time'

export interface EnginePayloads {
  loadprogress: number
  ready: LoadResult
  time: number
}

export type Handler<E extends EngineEvent> = (payload: EnginePayloads[E]) => void

export type Unsubscribe = () => void

/**
 * États du moteur. Les transitions illégales sont refusées silencieusement
 * (`play()` sans chant chargé ne fait rien) plutôt que de lever : le moteur est
 * piloté par une interface tactile, où une commande hors séquence est une
 * maladresse, pas un bug à faire remonter.
 */
export type EngineState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused'

/** Durée du fondu appliqué à la pause, en secondes. */
export const PAUSE_FADE_SECONDS = 1

/** Niveau considéré comme le silence, en dB. */
export const SILENCE_DB = -60
