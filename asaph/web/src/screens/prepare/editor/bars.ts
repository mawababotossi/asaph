/**
 * Découpe un intervalle de temps en mesures, pour l'éditeur de correction.
 *
 * Module pur, sur le même modèle que `BeatGrid` : aucune dépendance à React ni
 * au store. Une section contient d'ordinaire plusieurs mesures ; ces fonctions
 * disent où chacune commence et finit, et lesquelles la page courante montre.
 */

import type { BeatGrid } from '../../../audio/BeatGrid'

const EPSILON = 0.001

/**
 * Les mesures qui recouvrent `[start, end)`, bornées par cet intervalle.
 *
 * Sans grille rythmique, il n'y a rien à quoi aligner une mesure : l'appelant
 * reçoit alors l'intervalle entier comme une seule « mesure », subdivisée plus
 * loin en pas égaux plutôt qu'en pas musicaux. C'est moins juste, mais ça reste
 * utilisable — un chant sans grille ne doit pas fermer l'éditeur.
 */
export function barsForRange(
  beatGrid: BeatGrid | null,
  start: number,
  end: number,
): [number, number][] {
  if (end <= start) return []
  if (!beatGrid) return [[start, end]]

  const interieurs = beatGrid.downbeats.filter((t) => t > start + EPSILON && t < end - EPSILON)
  const bornes = [start, ...interieurs, end]

  const mesures: [number, number][] = []
  for (let i = 0; i < bornes.length - 1; i += 1) {
    if (bornes[i + 1] - bornes[i] > EPSILON) mesures.push([bornes[i], bornes[i + 1]])
  }
  return mesures
}

/** Une page de mesures : ce qu'on affiche, et l'étendue que cela couvre. */
export interface BarWindow {
  /** Les mesures de la page, dans l'ordre. Jamais vide. */
  bars: [number, number][]
  /** Index de la première mesure de la page dans le tableau complet. */
  first: number
  /** Début de la première mesure — ce qu'on écoute et ce qu'on boucle. */
  start: number
  /** Fin de la dernière mesure. */
  end: number
}

/**
 * La page de `count` mesures qui contient la mesure `index`.
 *
 * Les pages sont **alignées sur des multiples de `count`** plutôt que centrées
 * sur `index` : c'est ce qui fait qu'un aller-retour ◀ ▶ retombe sur les mêmes
 * mesures, et qu'en passant de quatre mesures à une, on reste au même endroit
 * du chant. Une page centrée décalerait le découpage à chaque pas et l'on ne
 * saurait jamais quelle mesure on vient de corriger.
 *
 * La dernière page est plus courte quand le compte ne tombe pas juste ; `null`
 * quand il n'y a rien à afficher, ce qui vaut mieux qu'une page vide à laquelle
 * l'appelant devrait quand même trouver des bornes.
 */
export function barWindow(
  bars: [number, number][],
  index: number,
  count: number,
): BarWindow | null {
  if (bars.length === 0 || count <= 0) return null

  const vise = Math.min(Math.max(0, index), bars.length - 1)
  const first = Math.floor(vise / count) * count
  const page = bars.slice(first, first + count)
  return { bars: page, first, start: page[0][0], end: page[page.length - 1][1] }
}

/** Les instants de `count` pas égaux dans `[start, end)`. */
export function stepsInRange(start: number, end: number, count: number): number[] {
  if (count <= 0 || end <= start) return []
  const pas = (end - start) / count
  return Array.from({ length: count }, (_, i) => start + i * pas)
}

/** L'index du pas le plus proche de `time` dans `[start, end)`, borné aux extrémités. */
export function nearestStep(time: number, start: number, end: number, count: number): number {
  if (count <= 1 || end <= start) return 0
  const pas = (end - start) / count
  const index = Math.round((time - start) / pas)
  return Math.min(count - 1, Math.max(0, index))
}
