/**
 * La grille rythmique d'un chant, et tout ce qu'on en déduit.
 *
 * Module **pur** : aucune dépendance à Tone.js, à React ni au store. Il ne
 * fait que répondre à des questions sur des instants — « où est le prochain
 * temps fort ? », « combien de temps d'ici là ? » — et c'est ce qui le rend
 * testable au millième de seconde, sans audio.
 *
 * Une instance est immuable. Changer le tempo n'en modifie pas une, il en
 * fabrique une autre (`withRate`) : deux vitesses de lecture différentes sont
 * deux grilles différentes, et les mélanger est précisément le genre de bug
 * qu'on ne diagnostique jamais pendant un culte.
 */

import type { BeatGridData } from '../types'

export type { BeatGridData }

/** Unité de quantification. La section est une notion applicative : le store s'en charge. */
export type QuantizeUnit = 'beat' | 'bar'

/**
 * Tolérance sur les comparaisons d'instants, en secondes.
 *
 * `Transport.seconds` n'annonce jamais 2,000000 : il annonce 1,9999997 ou
 * 2,0000004. Une milliseconde est très au-dessus de ce bruit et très en
 * dessous de tout ce qui s'entend.
 */
const EPSILON = 0.001

/** En deçà, une grille ne décrit plus rien d'exploitable. */
const TEMPS_MINIMUM = 2

export class BeatGrid {
  readonly bpm: number
  readonly timeSignature: number
  /** Tous les temps, croissants, en secondes. */
  readonly beats: readonly number[]
  /** Les temps forts, croissants. Sous-ensemble de `beats`. */
  readonly downbeats: readonly number[]
  readonly source: 'auto' | 'manual'

  private constructor(data: BeatGridData) {
    this.bpm = data.bpm
    this.timeSignature = data.time_signature
    this.beats = data.beats
    this.downbeats = data.downbeats
    this.source = data.source
  }

  /**
   * Construit une grille à partir de ce qu'a renvoyé le serveur.
   *
   * Retourne `null` plutôt que de lever, et à la moindre incohérence : un
   * chant sans grille exploitable est un cas parfaitement normal — importé
   * avant le Lot 5, ou détection en échec — et le seul effet est de retomber
   * sur le saut immédiat. Une exception ici empêcherait le chant de se
   * charger, ce qui serait payer très cher une commodité rythmique.
   */
  static from(data: BeatGridData | null | undefined): BeatGrid | null {
    if (!data || !Array.isArray(data.beats) || data.beats.length < TEMPS_MINIMUM) return null
    if (!(data.bpm > 0)) return null

    const beats = [...data.beats].sort((a, b) => a - b)
    const downbeats = Array.isArray(data.downbeats) ? [...data.downbeats].sort((a, b) => a - b) : []

    return new BeatGrid({
      bpm: data.bpm,
      time_signature: data.time_signature >= 2 ? data.time_signature : 4,
      beats,
      // Faute de temps forts, chaque temps en devient un : la quantification à
      // la mesure vaut alors celle au temps. C'est moins musical, mais ça reste
      // juste — et infiniment préférable à un saut qui n'arrive jamais.
      downbeats: downbeats.length > 0 ? downbeats : beats,
      source: data.source === 'manual' ? 'manual' : 'auto',
    })
  }

  /**
   * Fabrique une grille régulière — celle de l'éditeur manuel.
   *
   * Le tap tempo et le décalage de phase ne produisent pas une liste de temps,
   * ils produisent deux nombres. On en déroule la grille complète ici, une
   * fois, plutôt que de trimballer un `offset` que seules certaines grilles
   * porteraient et que chaque lecteur devrait penser à appliquer.
   */
  static synthetic(options: {
    bpm: number
    duration: number
    timeSignature?: number
    offset?: number
  }): BeatGrid | null {
    const { bpm, duration } = options
    const timeSignature = options.timeSignature ?? 4
    const offset = options.offset ?? 0
    if (!(bpm > 0) || !(duration > 0)) return null

    const intervalle = 60 / bpm
    const beats: number[] = []
    for (let t = offset % intervalle; t <= duration; t += intervalle) {
      if (t >= 0) beats.push(Number(t.toFixed(4)))
    }
    if (beats.length < TEMPS_MINIMUM) return null

    return BeatGrid.from({
      bpm,
      time_signature: timeSignature,
      beats,
      downbeats: beats.filter((_, i) => i % timeSignature === 0),
      source: 'manual',
    })
  }

  /** Durée d'un temps au tempo de la grille, en secondes. */
  get beatDuration(): number {
    return 60 / this.bpm
  }

  /**
   * Le prochain instant de quantification après `t`, avec au moins `minLead`
   * secondes devant soi.
   *
   * `minLead` n'est pas une commodité : sauter proprement demande de fermer le
   * son avant de déplacer la tête de lecture, et une frontière située à trois
   * millisecondes ne laisse pas le temps de le faire. L'appelant y met le temps
   * qu'il lui faut pour préparer le saut — sans quoi on viserait un temps fort
   * qu'on ne pourrait honorer qu'en claquant.
   *
   * `null` quand il n'y a plus de frontière : la fin du chant est passée sous
   * le dernier temps détecté. L'appelant doit alors sauter tout de suite, car
   * armer un saut sur une frontière inexistante, c'est promettre un saut qui
   * n'arrivera jamais.
   */
  nextBoundary(t: number, unit: QuantizeUnit, minLead = 0): number | null {
    const source = unit === 'bar' ? this.downbeats : this.beats
    const index = premierApres(source, t + minLead + EPSILON)
    return index < source.length ? source[index] : null
  }

  /**
   * Nombre de temps entre `from` et `to`, pour le compte à rebours affiché.
   *
   * Compte les temps de l'intervalle `]from, to]` : à trois temps de la
   * frontière, l'affichage annonce « 3 », et « 1 » sur le dernier temps avant
   * le saut. Zéro signifie « maintenant », jamais « pas de saut ».
   */
  beatsBetween(from: number, to: number): number {
    if (to <= from) return 0
    const debut = premierApres(this.beats, from + EPSILON)
    const fin = premierApres(this.beats, to + EPSILON)
    return Math.max(0, fin - debut)
  }

  /**
   * Recale un instant sur le temps fort le plus proche — avant ou après.
   *
   * Sert aux points de boucle : une boucle qui démarre trois dixièmes après la
   * mesure tourne juste mais s'entend faux. On cherche le plus proche et non le
   * suivant, parce qu'une section détectée automatiquement tombe presque
   * toujours *un peu après* son vrai début.
   */
  snapToBar(t: number): number {
    return plusProche(this.downbeats, t)
  }

  /** Idem, au temps près. */
  snapToBeat(t: number): number {
    return plusProche(this.beats, t)
  }

  /**
   * La même grille, lue à `rate` fois la vitesse d'origine.
   *
   * Homothétie pure : un temps situé à `t` dans le contenu s'entend à `t /
   * rate` sur l'horloge du Transport, puisque les players avancent `rate` fois
   * plus vite que lui. La grille reste donc exprimée dans le temps du
   * Transport, seul repère que le moteur sache viser.
   */
  withRate(rate: number): BeatGrid {
    if (!(rate > 0) || rate === 1) return this
    return new BeatGrid({
      bpm: this.bpm * rate,
      time_signature: this.timeSignature,
      beats: this.beats.map((t) => t / rate),
      downbeats: this.downbeats.map((t) => t / rate),
      source: this.source,
    })
  }

  /** Forme sérialisable, pour l'envoyer au serveur. */
  toData(): BeatGridData {
    return {
      bpm: this.bpm,
      time_signature: this.timeSignature,
      beats: [...this.beats],
      downbeats: [...this.downbeats],
      source: this.source,
    }
  }
}

/**
 * Indice de la première valeur strictement supérieure à `t`, par dichotomie.
 *
 * Retourne `valeurs.length` s'il n'y en a aucune. Une recherche linéaire
 * suffirait à l'ouverture d'une section, mais `beatsBetween` est appelée à
 * chaque image pendant un saut armé — sur une grille de mille temps, la
 * différence se voit.
 */
function premierApres(valeurs: readonly number[], t: number): number {
  let bas = 0
  let haut = valeurs.length
  while (bas < haut) {
    const milieu = (bas + haut) >> 1
    if (valeurs[milieu] > t) haut = milieu
    else bas = milieu + 1
  }
  return bas
}

function plusProche(valeurs: readonly number[], t: number): number {
  if (valeurs.length === 0) return t
  const apres = premierApres(valeurs, t)
  if (apres === 0) return valeurs[0]
  if (apres === valeurs.length) return valeurs[valeurs.length - 1]
  const avant = valeurs[apres - 1]
  const suivant = valeurs[apres]
  return t - avant <= suivant - t ? avant : suivant
}
