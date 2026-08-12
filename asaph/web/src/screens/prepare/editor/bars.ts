/**
 * Découpe un intervalle de temps en mesures, pour l'éditeur de correction.
 *
 * Module pur, sur le même modèle que `BeatGrid` : aucune dépendance à React ni
 * au store. Une section peut contenir plusieurs mesures ; l'éditeur n'en
 * affiche qu'une à la fois pour rester lisible (16 pas en 4/4, comme la
 * référence), et cette fonction dit où chacune commence et finit.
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
