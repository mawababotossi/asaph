/**
 * La grille rythmique, sur du matériau synthétique.
 *
 * Tout ce qui est vérifié ici l'est au millième de seconde près, parce que la
 * grille est un objet purement arithmétique : aucun audio, aucune horloge,
 * aucune tolérance à accorder à un navigateur. C'est le seul endroit du Lot 5
 * où le critère « écart < 20 ms » se mesure vraiment.
 */

import { describe, expect, it } from 'vitest'

import { BeatGrid } from '../BeatGrid'
import type { BeatGridData } from '../BeatGrid'

/** Une grille régulière : `bpm` temps par minute, un temps fort toutes les `signature`. */
function grilleReguliere(bpm = 120, mesures = 8, signature = 4, offset = 0): BeatGridData {
  const intervalle = 60 / bpm
  const beats: number[] = []
  for (let i = 0; i < mesures * signature; i += 1) {
    beats.push(Number((offset + i * intervalle).toFixed(6)))
  }
  return {
    bpm,
    time_signature: signature,
    beats,
    downbeats: beats.filter((_, i) => i % signature === 0),
    source: 'auto',
  }
}

describe('BeatGrid.from', () => {
  it('accepte une grille cohérente', () => {
    const grille = BeatGrid.from(grilleReguliere())

    expect(grille).not.toBeNull()
    expect(grille!.bpm).toBe(120)
    expect(grille!.timeSignature).toBe(4)
    expect(grille!.beats).toHaveLength(32)
    expect(grille!.downbeats).toHaveLength(8)
  })

  it('refuse une grille absente, vide ou sans tempo', () => {
    expect(BeatGrid.from(null)).toBeNull()
    expect(BeatGrid.from(undefined)).toBeNull()
    expect(BeatGrid.from({ ...grilleReguliere(), beats: [] })).toBeNull()
    expect(BeatGrid.from({ ...grilleReguliere(), beats: [1.0] })).toBeNull()
    expect(BeatGrid.from({ ...grilleReguliere(), bpm: 0 })).toBeNull()
  })

  it('remet les temps dans l’ordre', () => {
    const grille = BeatGrid.from({ ...grilleReguliere(), beats: [2, 0, 1, 3] })!

    expect([...grille.beats]).toEqual([0, 1, 2, 3])
  })

  it('prend chaque temps pour un temps fort quand aucun n’est marqué', () => {
    const grille = BeatGrid.from({ ...grilleReguliere(), downbeats: [] })!

    // Quantifier à la mesure revient alors à quantifier au temps : moins
    // musical, mais jamais faux — et surtout jamais bloquant.
    expect(grille.downbeats).toEqual(grille.beats)
  })
})

describe('nextBoundary', () => {
  const grille = BeatGrid.from(grilleReguliere(120))!  // temps toutes les 0,5 s

  it('trouve le prochain temps', () => {
    expect(grille.nextBoundary(1.2, 'beat')).toBe(1.5)
    expect(grille.nextBoundary(0, 'beat')).toBe(0.5)
  })

  it('trouve la prochaine mesure', () => {
    // Mesures toutes les 2 s : 0, 2, 4, 6…
    expect(grille.nextBoundary(1.2, 'bar')).toBe(2)
    expect(grille.nextBoundary(2.1, 'bar')).toBe(4)
  })

  it('ne se laisse pas piéger par une frontière atteinte au millionième près', () => {
    // Le Transport n'annonce jamais 2,000000. Sans tolérance, la position
    // 1,9999998 armerait un saut sur un temps fort déjà là.
    expect(grille.nextBoundary(1.9999998, 'bar')).toBe(4)
    expect(grille.nextBoundary(2.0000004, 'bar')).toBe(4)
  })

  it('écarte les frontières trop proches pour être honorées', () => {
    // À 10 ms d'un temps fort, il n'y a plus le temps de fermer le son avant
    // de déplacer la tête de lecture : viser celui-là, c'est garantir le clic
    // que la rampe est censée supprimer.
    expect(grille.nextBoundary(1.99, 'bar', 0.025)).toBe(4)
    expect(grille.nextBoundary(1.9, 'bar', 0.025)).toBe(2)
  })

  it('rend null après le dernier temps', () => {
    expect(grille.nextBoundary(999, 'beat')).toBeNull()
    expect(grille.nextBoundary(999, 'bar')).toBeNull()
  })

  it('vise la mesure au bon instant, à moins de 20 ms', () => {
    // Le critère d'acceptation du Lot 5, sur la seule partie qui se mesure
    // sans audio : l'instant calculé. Cent positions au hasard dans la grille,
    // chacune comparée au temps fort théorique qui suit.
    const bpm = 84
    const signature = 4
    const dureeMesure = (60 / bpm) * signature
    const grilleLente = BeatGrid.from(grilleReguliere(bpm, 40, signature))!

    let pire = 0
    for (let i = 0; i < 100; i += 1) {
      const t = (i / 100) * dureeMesure * 39
      const vise = grilleLente.nextBoundary(t, 'bar')!
      const theorique = Math.ceil((t + 0.001) / dureeMesure) * dureeMesure
      pire = Math.max(pire, Math.abs(vise - theorique))
    }

    expect(pire).toBeLessThan(0.02)
  })
})

describe('beatsBetween', () => {
  const grille = BeatGrid.from(grilleReguliere(120))!

  it('compte les temps qui restent avant le saut', () => {
    expect(grille.beatsBetween(0.1, 2)).toBe(4) // 0,5 · 1,0 · 1,5 · 2,0
    expect(grille.beatsBetween(1.6, 2)).toBe(1)
  })

  it('rend zéro quand la cible est passée ou atteinte', () => {
    expect(grille.beatsBetween(2, 2)).toBe(0)
    expect(grille.beatsBetween(3, 2)).toBe(0)
  })
})

describe('snapToBar', () => {
  const grille = BeatGrid.from(grilleReguliere(120))! // mesures toutes les 2 s

  it('recale sur le temps fort le plus proche, en arrière comme en avant', () => {
    expect(grille.snapToBar(2.3)).toBe(2)
    expect(grille.snapToBar(3.7)).toBe(4)
  })

  it('ne sort jamais de la grille', () => {
    expect(grille.snapToBar(-5)).toBe(0)
    expect(grille.snapToBar(999)).toBe(14) // dernier temps fort de la grille
  })
})

describe('withRate', () => {
  const grille = BeatGrid.from(grilleReguliere(120))!

  it('comprime la grille quand on accélère', () => {
    const rapide = grille.withRate(1.25)

    // À 125 %, ce qui était à 2 s dans le contenu s'entend à 1,6 s sur
    // l'horloge du Transport.
    expect(rapide.bpm).toBe(150)
    expect(rapide.nextBoundary(1.5, 'bar')).toBeCloseTo(1.6, 6)
  })

  it('rend la même instance à vitesse normale', () => {
    expect(grille.withRate(1)).toBe(grille)
  })

  it('ignore une vitesse absurde', () => {
    expect(grille.withRate(0)).toBe(grille)
    expect(grille.withRate(-1)).toBe(grille)
  })

  it('se compose sans perte de précision sur un aller-retour', () => {
    const retour = grille.withRate(1.3).withRate(1 / 1.3)

    expect(retour.nextBoundary(1.2, 'bar')).toBeCloseTo(2, 9)
  })
})

describe('BeatGrid.synthetic', () => {
  it('déroule une grille régulière depuis un tempo et un décalage', () => {
    const grille = BeatGrid.synthetic({ bpm: 90, duration: 20, offset: 0.25 })!

    expect(grille.source).toBe('manual')
    expect(grille.beats[0]).toBeCloseTo(0.25, 4)
    expect(grille.beats[1] - grille.beats[0]).toBeCloseTo(60 / 90, 3)
    expect(grille.downbeats[1] - grille.downbeats[0]).toBeCloseTo((60 / 90) * 4, 3)
  })

  it('ramène un décalage négatif dans la première mesure', () => {
    // L'éditeur permet de reculer la phase indéfiniment ; la grille, elle, ne
    // peut pas commencer avant le début du chant.
    const grille = BeatGrid.synthetic({ bpm: 120, duration: 10, offset: -1.75 })!

    expect(grille.beats[0]).toBeGreaterThanOrEqual(0)
    expect(grille.beats[0]).toBeLessThan(0.5)
  })

  it('refuse ce qui ne fait pas une grille', () => {
    expect(BeatGrid.synthetic({ bpm: 0, duration: 10 })).toBeNull()
    expect(BeatGrid.synthetic({ bpm: 120, duration: 0 })).toBeNull()
    expect(BeatGrid.synthetic({ bpm: 120, duration: 0.2 })).toBeNull()
  })

  it('fait un aller-retour fidèle par toData', () => {
    const grille = BeatGrid.synthetic({ bpm: 100, duration: 30 })!
    const relue = BeatGrid.from(grille.toData())!

    expect(relue.toData()).toEqual(grille.toData())
  })
})
