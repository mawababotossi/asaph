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
  /**
   * Stems à charger en premier. Le moteur émet `ready` dès qu'ils sont câblés,
   * le reste arrive ensuite et se branche à chaud.
   *
   * Absent, le moteur retient les stems non coupés par `stems` : ce sont ceux
   * qu'on va entendre, et attendre les autres, c'est faire patienter devant du
   * silence. Une liste vide ou hors sujet est ignorée — on ne peut pas déclarer
   * un chant prêt sans qu'aucun stem ne soit audible.
   */
  priority?: StemName[]
}

export interface LoadResult {
  /** Durée retenue : celle du serveur si elle existe, sinon le plus long stem. */
  duration: number
  /** Stems câblés à cet instant. Les tardifs arriveront par `stemsattached`. */
  stems: StemName[]
  /** Stems encore en vol. Vide quand tout est chargé d'un coup. */
  pending: StemName[]
}

/**
 * Quatre évènements, et quatre seulement.
 *
 * `sectionchange` et `ended` figuraient au plan ; ils n'y sont pas, faute de
 * sens ici. Une section est une donnée applicative que le moteur ignore, et la
 * fin d'un chant se déduit de `time` — l'émettre en plus obligerait à
 * dupliquer la même comparaison des deux côtés de la frontière. `error` non
 * plus : `load()` rejette, ce qui est déjà le canal d'erreur d'une promesse.
 *
 * `stemsattached` est le quatrième, ajouté au Lot 4 : le chargement par
 * priorité rend `ready` partiel, et l'arrivée des stems restants est le seul
 * fait que `ready` ne peut plus porter. Il n'est **pas** émis quand tout arrive
 * d'un seul coup — un abonné n'a alors rien appris de neuf.
 */
export type EngineEvent = 'loadprogress' | 'ready' | 'time' | 'stemsattached'

export interface EnginePayloads {
  loadprogress: number
  ready: LoadResult
  time: number
  /** Stems qui viennent d'être câblés en cours de route. */
  stemsattached: StemName[]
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

/**
 * Durée du fondu de raccord, de chaque côté d'un saut, en secondes.
 *
 * Déplacer la tête de lecture au milieu d'une onde produit une discontinuité,
 * donc un clic — d'autant plus audible que la sono d'une église est puissante
 * et que le clic passe, lui, par tous les haut-parleurs à la fois. Fermer puis
 * rouvrir le master l'élimine.
 *
 * 25 ms est le compromis retenu : assez long pour que la rampe soit inaudible
 * (en deçà de ~10 ms, la coupure elle-même claque), assez court pour ne pas
 * s'entendre comme un trou. C'est aussi le délai que le saut ajoute à un ordre
 * immédiat — un vingt-cinquième de seconde, sous le seuil de perception.
 */
export const SPLICE_FADE_SECONDS = 0.025

/** Niveau considéré comme le silence, en dB. */
export const SILENCE_DB = -60
