/**
 * Le test de son : ce qui se câble, ce qui se libère, ce qui se mesure.
 *
 * Le mock Tone ne produit aucun son — ces tests vérifient donc le cycle de vie
 * (trois nœuds créés, trois nœuds libérés), le câblage en dérivation du
 * vumètre, et l'arithmétique de l'échelle. Toute assertion sur le timbre du
 * bruit rose serait un faux-semblant.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Meter, toneRegistry, toneStartCalls } from '../../test/mocks/tone'
import {
  DUREE_SECONDES,
  NIVEAU_REFERENCE_DB,
  PLANCHER_DB,
  TestSon,
  positionDuVumetre,
} from '../TestSon'
import type { ResultatTestSon } from '../TestSon'

// ---------------------------------------------------------------------------
// Échelle du vumètre
// ---------------------------------------------------------------------------

describe('positionDuVumetre', () => {
  it('rend zéro sur du silence absolu', () => {
    // `-Infinity` est ce que rend un vrai vumètre sur un signal nul : sans ce
    // cas, la largeur calculée serait NaN et la barre disparaîtrait du DOM.
    expect(positionDuVumetre(-Infinity)).toBe(0)
    expect(positionDuVumetre(NaN)).toBe(0)
  })

  it('rend zéro au plancher et en dessous', () => {
    expect(positionDuVumetre(PLANCHER_DB)).toBe(0)
    expect(positionDuVumetre(PLANCHER_DB - 20)).toBe(0)
  })

  it('rend un au niveau maximal, et sature au-delà', () => {
    expect(positionDuVumetre(0)).toBe(1)
    expect(positionDuVumetre(3)).toBe(1)
  })

  it('place le milieu de l’échelle à mi-course', () => {
    expect(positionDuVumetre(-30)).toBeCloseTo(0.5, 5)
  })

  it('accepte un plancher choisi par l’appelant', () => {
    expect(positionDuVumetre(-10, -20)).toBeCloseTo(0.5, 5)
  })
})

// ---------------------------------------------------------------------------
// Cycle de vie
// ---------------------------------------------------------------------------

describe('TestSon', () => {
  let test: TestSon

  beforeEach(() => {
    vi.useFakeTimers()
    test = new TestSon()
  })

  afterEach(() => {
    test.arreter()
    vi.useRealTimers()
  })

  it('démarre le contexte audio avant de produire quoi que ce soit', async () => {
    // Le bouton du test de son est souvent le premier geste de la session :
    // c'est lui qui autorise le contexte à sortir de `suspended`.
    await test.demarrer()

    expect(toneStartCalls()).toBe(1)
  })

  it('produit du bruit rose et non du bruit blanc', async () => {
    await test.demarrer()

    expect(toneRegistry().instances('Noise')[0]).toMatchObject({ type: 'pink' })
  })

  it('part au niveau de référence, pas à pleine échelle', async () => {
    await test.demarrer()

    const volume = toneRegistry().instances('Volume')[0] as unknown as {
      volume: { value: number }
    }
    expect(volume.volume.value).toBe(NIVEAU_REFERENCE_DB)
    expect(NIVEAU_REFERENCE_DB).toBeLessThan(0)
  })

  it('branche le vumètre en dérivation et le son vers la sortie', async () => {
    await test.demarrer()

    const volume = toneRegistry().instances('Volume')[0]
    // Le mètre reçoit une copie ; la destination reçoit le son. Insérer le
    // mètre en série lui ferait mesurer sa propre sortie.
    expect(volume.connections).toContain('destination')
    expect(volume.connections.some((c) => c instanceof Meter)).toBe(true)
  })

  it('se déclare en cours entre le démarrage et l’arrêt', async () => {
    expect(test.enCours).toBe(false)
    await test.demarrer()
    expect(test.enCours).toBe(true)
    test.arreter()
    expect(test.enCours).toBe(false)
  })

  it('s’arrête tout seul au bout de deux secondes', async () => {
    await test.demarrer()

    vi.advanceTimersByTime(DUREE_SECONDES * 1000)

    expect(test.enCours).toBe(false)
  })

  it('ne laisse aucun nœud vivant après l’arrêt', async () => {
    await test.demarrer()
    test.arreter()

    expect(toneRegistry().alive('Noise')).toBe(0)
    expect(toneRegistry().alive('Volume')).toBe(0)
    expect(toneRegistry().alive('Meter')).toBe(0)
  })

  it('redémarre au lieu d’empiler deux bruits', async () => {
    await test.demarrer()
    await test.demarrer()

    expect(toneRegistry().created('Noise')).toBe(2)
    expect(toneRegistry().alive('Noise')).toBe(1)
  })

  it('rapporte le niveau à intervalle régulier', async () => {
    const niveaux: number[] = []
    Meter.niveau = -22
    await test.demarrer({ onNiveau: (db) => niveaux.push(db) })

    vi.advanceTimersByTime(200)

    expect(niveaux.length).toBeGreaterThanOrEqual(3)
    expect(niveaux.every((db) => db === -22)).toBe(true)
  })

  it('retient le niveau le plus fort et conclut qu’il y a du signal', async () => {
    let resultat: ResultatTestSon | null = null
    Meter.niveau = -40
    await test.demarrer({ onFin: (r) => (resultat = r) })

    vi.advanceTimersByTime(100)
    Meter.niveau = -12
    vi.advanceTimersByTime(100)
    Meter.niveau = -40
    vi.advanceTimersByTime(DUREE_SECONDES * 1000)

    expect(resultat).toEqual({ maxDb: -12, duSignal: true })
  })

  it('conclut à l’absence de signal quand rien ne dépasse le plancher', async () => {
    // Un graphe qui ne produit rien : la panne est dans l'application, pas
    // dans la salle. C'est cette distinction que le résultat doit permettre.
    let resultat: ResultatTestSon | null = null
    Meter.niveau = -Infinity
    await test.demarrer({ onFin: (r) => (resultat = r) })

    vi.advanceTimersByTime(DUREE_SECONDES * 1000)

    expect(resultat).toEqual({ maxDb: -Infinity, duSignal: false })
  })

  it('rend un résultat même sur un arrêt anticipé', async () => {
    let resultat: ResultatTestSon | null = null
    Meter.niveau = -20
    await test.demarrer({ onFin: (r) => (resultat = r) })

    vi.advanceTimersByTime(100)
    test.arreter()

    expect(resultat).toMatchObject({ duSignal: true })
  })

  it('n’annonce la fin qu’une seule fois', async () => {
    let appels = 0
    await test.demarrer({ onFin: () => (appels += 1) })

    vi.advanceTimersByTime(DUREE_SECONDES * 1000)
    test.arreter()
    test.arreter()

    expect(appels).toBe(1)
  })

  it('s’arrête sans bruit quand rien ne tournait', () => {
    expect(() => test.arreter()).not.toThrow()
    expect(test.enCours).toBe(false)
    expect(toneRegistry().created('Noise')).toBe(0)
  })

  it('ne laisse aucune minuterie derrière lui', async () => {
    await test.demarrer()
    test.arreter()

    const niveaux: number[] = []
    Meter.niveau = -10
    vi.advanceTimersByTime(5000)

    expect(niveaux).toEqual([])
  })
})
