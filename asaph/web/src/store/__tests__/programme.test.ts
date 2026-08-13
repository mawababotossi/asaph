/**
 * La tranche du programme : composer un déroulé de culte.
 *
 * Ce qui se joue ici est l'édition d'une **liste ordonnée** : ajouter, déplacer,
 * dupliquer, boucler. Deux points méritent des tests plutôt qu'une relecture.
 *
 * D'abord l'identité des étapes : « refrain, couplet, refrain » fait trois
 * étapes et deux sections, et la seconde occurrence du refrain doit rester
 * distincte de la première — sinon dupliquer une étape en supprimerait deux, et
 * l'écran de scène ne saurait pas laquelle est en cours.
 *
 * Ensuite l'optimisme : le samedi soir on déplace une étape à la souris, et
 * l'écran doit suivre le geste avant que la base ait répondu.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { Programme, ProgrammeStep } from '../../types'

const getProgrammes = vi.fn()
const createProgramme = vi.fn()
const updateProgramme = vi.fn()
const activateProgramme = vi.fn()
const deactivateProgrammes = vi.fn()
const deleteProgramme = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      const explicites: Record<string, unknown> = {
        getProgrammes,
        createProgramme,
        updateProgramme,
        activateProgramme,
        deactivateProgrammes,
        deleteProgramme,
      }
      if (prop in explicites) return explicites[prop]
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

let compteur = 0
const etape = (song_id: string, section_id: string, loop = false): ProgrammeStep => {
  compteur += 1
  return { id: `e${compteur}`, song_id, section_id, loop }
}

const programme = (overrides: Partial<Programme> = {}): Programme => ({
  id: 'p1',
  name: 'Dimanche',
  steps: [],
  is_active: false,
  created_at: '2026-08-12T09:00:00Z',
  ...overrides,
})

/** Les sections des étapes du programme, dans l'ordre. C'est ce qu'on lit. */
const deroule = (programmeId = 'p1'): string[] =>
  store
    .getState()
    .programmes.find((p) => p.id === programmeId)!
    .steps.map((e) => e.section_id)

beforeEach(() => {
  vi.clearAllMocks()
  compteur = 0
  store = createRootStore()
  getProgrammes.mockResolvedValue([])
  updateProgramme.mockResolvedValue(undefined)
  activateProgramme.mockResolvedValue(undefined)
  deactivateProgrammes.mockResolvedValue(undefined)
  deleteProgramme.mockResolvedValue(undefined)
})

describe('chargement', () => {
  it('retient le programme actif servi par la base', async () => {
    getProgrammes.mockResolvedValue([
      programme({ id: 'p1' }),
      programme({ id: 'p2', is_active: true }),
    ])

    await store.getState().fetchProgrammes()

    expect(store.getState().programmeActifId).toBe('p2')
    expect(store.getState().programmes).toHaveLength(2)
  })

  it('sans programme actif, on reste sur la bibliothèque entière', async () => {
    getProgrammes.mockResolvedValue([programme()])

    await store.getState().fetchProgrammes()

    expect(store.getState().programmeActifId).toBeNull()
  })

  it('ouvre l’écran de programmation sur le programme actif', async () => {
    getProgrammes.mockResolvedValue([
      programme({ id: 'p1' }),
      programme({ id: 'p2', is_active: true }),
    ])

    await store.getState().fetchProgrammes()

    expect(store.getState().programmeEditeId).toBe('p2')
  })

  it('un serveur muet ne vide pas ce qu’on avait', async () => {
    store.setState({ programmes: [programme()], programmeActifId: 'p1' })
    getProgrammes.mockRejectedValue(new Error('réseau'))

    await store.getState().fetchProgrammes()

    expect(store.getState().programmeActifId).toBe('p1')
  })
})

describe('édition des étapes', () => {
  beforeEach(() => {
    store.setState({
      programmes: [programme({ steps: [etape('c1', 'couplet1'), etape('c1', 'refrain')] })],
      programmeEditeId: 'p1',
    })
  })

  it('ajoute à la suite et enregistre la liste entière', async () => {
    await store.getState().ajouterEtapes('p1', [{ song_id: 'c1', section_id: 'pont' }])

    expect(deroule()).toEqual(['couplet1', 'refrain', 'pont'])
    expect(updateProgramme).toHaveBeenCalledWith('p1', {
      steps: store.getState().programmes[0].steps,
    })
  })

  it('déplace une étape d’un cran', async () => {
    const [premiere] = store.getState().programmes[0].steps

    await store.getState().deplacerEtape('p1', premiere.id, 1)

    expect(deroule()).toEqual(['refrain', 'couplet1'])
  })

  it('ne déplace rien au bout de la liste', async () => {
    const [premiere] = store.getState().programmes[0].steps

    await store.getState().deplacerEtape('p1', premiere.id, -1)

    expect(deroule()).toEqual(['couplet1', 'refrain'])
  })

  it('duplique juste après l’originale', async () => {
    // Dupliquer sert à chanter deux fois de suite ; poser la copie en fin de
    // liste obligerait à la remonter à chaque fois.
    const refrain = store.getState().programmes[0].steps[1]

    await store.getState().dupliquerEtape('p1', refrain.id)

    expect(deroule()).toEqual(['couplet1', 'refrain', 'refrain'])
  })

  it('la copie d’une étape a sa propre identité', async () => {
    const refrain = store.getState().programmes[0].steps[1]

    await store.getState().dupliquerEtape('p1', refrain.id)
    const identifiants = store.getState().programmes[0].steps.map((e) => e.id)

    expect(new Set(identifiants).size).toBe(3)
  })

  it('retirer une reprise ne retire pas l’originale', async () => {
    const refrain = store.getState().programmes[0].steps[1]
    await store.getState().dupliquerEtape('p1', refrain.id)
    const copie = store.getState().programmes[0].steps[2]

    await store.getState().retirerEtape('p1', copie.id)

    expect(deroule()).toEqual(['couplet1', 'refrain'])
  })

  it('bascule la boucle d’une étape et d’elle seule', async () => {
    const refrain = store.getState().programmes[0].steps[1]

    await store.getState().basculerBoucleEtape('p1', refrain.id)

    expect(store.getState().programmes[0].steps.map((e) => e.loop)).toEqual([false, true])
  })

  it('l’écran suit le geste avant la réponse du serveur', async () => {
    let repondre = () => {}
    updateProgramme.mockReturnValue(
      new Promise<void>((resoudre) => {
        repondre = () => resoudre()
      }),
    )
    const [premiere] = store.getState().programmes[0].steps

    const enCours = store.getState().deplacerEtape('p1', premiere.id, 1)

    expect(deroule()).toEqual(['refrain', 'couplet1'])
    repondre()
    await enCours
  })

  it('un serveur absent ne défait pas le geste', async () => {
    updateProgramme.mockRejectedValue(new Error('réseau'))
    const [premiere] = store.getState().programmes[0].steps

    await store.getState().deplacerEtape('p1', premiere.id, 1)

    expect(deroule()).toEqual(['refrain', 'couplet1'])
  })
})

describe('activation', () => {
  beforeEach(() => {
    store.setState({ programmes: [programme({ id: 'p1' }), programme({ id: 'p2' })] })
  })

  it('un seul programme actif à la fois', async () => {
    await store.getState().activerProgramme('p1')
    await store.getState().activerProgramme('p2')

    expect(store.getState().programmeActifId).toBe('p2')
    expect(store.getState().programmes.filter((p) => p.is_active)).toHaveLength(1)
  })

  it('changer de programme oublie l’étape en cours', async () => {
    await store.getState().activerProgramme('p1')
    store.getState().setEtapeCourante('e1')

    await store.getState().activerProgramme('p2')

    expect(store.getState().etapeCouranteId).toBeNull()
  })

  it('désactiver rend la bibliothèque entière', async () => {
    await store.getState().activerProgramme('p1')

    await store.getState().activerProgramme(null)

    expect(store.getState().programmeActifId).toBeNull()
    expect(deactivateProgrammes).toHaveBeenCalled()
  })

  it('supprimer le programme actif sort du mode programmé', async () => {
    await store.getState().activerProgramme('p1')

    await store.getState().supprimerProgramme('p1')

    expect(store.getState().programmeActifId).toBeNull()
    expect(store.getState().programmes.map((p) => p.id)).toEqual(['p2'])
  })

  it('un refus du serveur laisse le programme en place', async () => {
    deleteProgramme.mockRejectedValue(new Error('réseau'))

    await store.getState().supprimerProgramme('p1')

    expect(store.getState().programmes.map((p) => p.id)).toEqual(['p1', 'p2'])
  })
})
