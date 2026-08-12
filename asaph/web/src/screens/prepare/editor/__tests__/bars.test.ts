import { describe, expect, it } from 'vitest'

import { BeatGrid } from '../../../../audio/BeatGrid'
import { barsForRange, nearestStep, stepsInRange } from '../bars'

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
