import { describe, expect, it } from 'vitest'

import { BeatGrid } from '../../../../audio/BeatGrid'
import { barWindow, barsForRange, nearestStep, stepsInRange } from '../bars'

function grilleReguliere(bpm = 120, mesures = 8, signature = 4) {
  const intervalle = 60 / bpm
  const beats: number[] = []
  for (let i = 0; i < mesures * signature; i += 1) beats.push(Number((i * intervalle).toFixed(6)))
  return BeatGrid.from({
    bpm,
    time_signature: signature,
    beats,
    downbeats: beats.filter((_, i) => i % signature === 0),
    source: 'auto',
  })!
}

describe('barsForRange', () => {
  it('rend l’intervalle entier comme unique mesure sans grille', () => {
    expect(barsForRange(null, 1, 5)).toEqual([[1, 5]])
  })

  it('rend un tableau vide sur un intervalle dégénéré', () => {
    expect(barsForRange(null, 5, 5)).toEqual([])
    expect(barsForRange(null, 5, 1)).toEqual([])
  })

  it('découpe sur les temps forts contenus dans l’intervalle', () => {
    // 120 BPM, 4/4 : un temps fort toutes les deux secondes.
    const grille = grilleReguliere()

    const mesures = barsForRange(grille, 0, 6)

    expect(mesures).toEqual([[0, 2], [2, 4], [4, 6]])
  })

  it('borne la première et la dernière mesure à l’intervalle demandé', () => {
    const grille = grilleReguliere()

    const mesures = barsForRange(grille, 1, 5)

    expect(mesures).toEqual([[1, 2], [2, 4], [4, 5]])
  })
})

describe('barWindow', () => {
  /** Huit mesures de deux secondes : [0,2], [2,4]… [14,16]. */
  const HUIT = barsForRange(grilleReguliere(), 0, 16)

  it('rend la page qui contient la mesure visée, et ses bornes', () => {
    const page = barWindow(HUIT, 5, 4)

    expect(page?.first).toBe(4)
    expect(page?.bars).toEqual([[8, 10], [10, 12], [12, 14], [14, 16]])
    expect(page?.start).toBe(8)
    expect(page?.end).toBe(16)
  })

  it('aligne les pages sur des multiples de la taille demandée', () => {
    // C'est ce qui fait qu'un aller-retour ◀ ▶ retombe sur les mêmes mesures :
    // les indices 4, 5, 6 et 7 désignent tous la deuxième page de quatre.
    expect([4, 5, 6, 7].map((i) => barWindow(HUIT, i, 4)?.first)).toEqual([4, 4, 4, 4])
  })

  it('garde l’endroit du chant quand la page rétrécit', () => {
    const large = barWindow(HUIT, 4, 4)
    const etroite = barWindow(HUIT, large!.first, 1)

    expect(etroite?.bars).toEqual([[8, 10]])
  })

  it('raccourcit la dernière page plutôt que de déborder', () => {
    const six = barsForRange(grilleReguliere(), 0, 12)

    const page = barWindow(six, 4, 4)

    expect(page?.bars).toEqual([[8, 10], [10, 12]])
    expect(page?.end).toBe(12)
  })

  it('borne un index hors du chant au lieu de rendre une page vide', () => {
    expect(barWindow(HUIT, 99, 4)?.first).toBe(4)
    expect(barWindow(HUIT, -3, 4)?.first).toBe(0)
  })

  it('rend null quand il n’y a rien à afficher', () => {
    expect(barWindow([], 0, 4)).toBeNull()
    expect(barWindow(HUIT, 0, 0)).toBeNull()
  })
})

describe('stepsInRange', () => {
  it('place des pas égaux dans l’intervalle', () => {
    expect(stepsInRange(0, 2, 4)).toEqual([0, 0.5, 1, 1.5])
  })

  it('rend un tableau vide sans pas ou sur un intervalle dégénéré', () => {
    expect(stepsInRange(0, 2, 0)).toEqual([])
    expect(stepsInRange(2, 2, 4)).toEqual([])
  })
})

describe('nearestStep', () => {
  it('trouve le pas le plus proche', () => {
    expect(nearestStep(0.9, 0, 2, 4)).toBe(2) // pas de 0.5s : 0, 0.5, 1, 1.5
    expect(nearestStep(0.1, 0, 2, 4)).toBe(0)
  })

  it('borne aux extrémités plutôt que de sortir de l’intervalle', () => {
    expect(nearestStep(-5, 0, 2, 4)).toBe(0)
    expect(nearestStep(50, 0, 2, 4)).toBe(3)
  })
})
