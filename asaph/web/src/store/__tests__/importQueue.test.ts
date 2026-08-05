/**
 * Le suivi de la file d'import, côté client.
 *
 * Ce qui compte ici n'est pas le flux lui-même — c'est le serveur qui le
 * produit — mais les trois décisions que prend le client autour : remplacer
 * son état à chaque évènement, recharger la bibliothèque quand un import
 * disparaît de la file, et basculer sur une interrogation périodique quand le
 * flux ne s'ouvre pas.
 *
 * Ce dernier point est le seul qui justifie vraiment un test : c'est le cas
 * qu'on ne verra jamais en développement, et celui qui décidera si un import
 * paraît figé chez quelqu'un dont le réseau d'entreprise coupe les flux.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { ImportJob } from '../../types'

const getJobs = vi.fn()
const cancelJob = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'getJobs') return getJobs
      if (prop === 'cancelJob') return cancelJob
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

/** Un EventSource de laboratoire : on décide de ce qu'il reçoit et quand. */
class FauxEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: FauxEventSource[] = []

  readyState = FauxEventSource.CONNECTING
  closed = false
  readonly url: string
  private readonly listeners = new Map<string, ((e: Event) => void)[]>()

  // Champ déclaré puis affecté, plutôt qu'une propriété de constructeur :
  // `erasableSyntaxOnly` interdit la forme abrégée (TS1294).
  constructor(url: string) {
    this.url = url
    FauxEventSource.instances.push(this)
  }

  addEventListener(nom: string, handler: (e: Event) => void): void {
    const existants = this.listeners.get(nom) ?? []
    this.listeners.set(nom, [...existants, handler])
  }

  close(): void {
    this.closed = true
    this.readyState = FauxEventSource.CLOSED
  }

  /** Simule l'arrivée d'un évènement `jobs`. */
  emettre(jobs: ImportJob[]): void {
    this.emettreBrut(JSON.stringify(jobs))
  }

  /** Idem, mais avec une charge utile quelconque — y compris illisible. */
  emettreBrut(data: string): void {
    this.readyState = FauxEventSource.OPEN
    const message = new MessageEvent('jobs', { data })
    this.listeners.get('jobs')?.forEach((h) => h(message))
  }

  /** Simule un abandon définitif de la connexion. */
  echouer(): void {
    this.readyState = FauxEventSource.CLOSED
    this.listeners.get('error')?.forEach((h) => h(new Event('error')))
  }
}

function job(patch: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 'job-1',
    song_id: 'song-1',
    status: 'queued',
    progress: 0,
    model: 'bs_roformer',
    created_at: '2026-08-04T10:00:00Z',
    attempts: 0,
    ...patch,
  }
}

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

beforeEach(() => {
  FauxEventSource.instances = []
  getJobs.mockReset().mockResolvedValue([])
  cancelJob.mockReset().mockResolvedValue({ cancelled: true })
  vi.stubGlobal('EventSource', FauxEventSource)
  store = createRootStore()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const dernierFlux = () => FauxEventSource.instances.at(-1)!

describe('suivi de la file d’import', () => {
  it('ouvre un seul flux et le referme proprement', () => {
    const fermer = store.getState().watchJobs()

    expect(FauxEventSource.instances).toHaveLength(1)
    expect(dernierFlux().url).toBe('/api/events/jobs')

    fermer()
    expect(dernierFlux().closed).toBe(true)
  })

  it('remplace l’état à chaque évènement plutôt que de le fusionner', () => {
    const fermer = store.getState().watchJobs()

    dernierFlux().emettre([job({ id: 'a' }), job({ id: 'b' })])
    expect(Object.keys(store.getState().activeJobs)).toEqual(['a', 'b'])

    // Un job qui sort de la file doit disparaître de l'état : le fusionner
    // laisserait un import terminé affiché indéfiniment.
    dernierFlux().emettre([job({ id: 'b' })])
    expect(Object.keys(store.getState().activeJobs)).toEqual(['b'])

    fermer()
  })

  it('recharge la bibliothèque quand un import quitte la file', () => {
    const fetchLibrary = vi.fn()
    store.setState({ fetchLibrary })
    const fermer = store.getState().watchJobs()

    dernierFlux().emettre([job({ id: 'a' })])
    expect(fetchLibrary).not.toHaveBeenCalled()

    // « a » n'est plus dans la file : sa séparation est finie, la bibliothèque
    // a quelque chose de neuf à montrer.
    dernierFlux().emettre([])
    expect(fetchLibrary).toHaveBeenCalledOnce()

    fermer()
  })

  it('ne recharge pas la bibliothèque sur une simple progression', () => {
    const fetchLibrary = vi.fn()
    store.setState({ fetchLibrary })
    const fermer = store.getState().watchJobs()

    dernierFlux().emettre([job({ id: 'a', status: 'processing', progress: 0.2 })])
    dernierFlux().emettre([job({ id: 'a', status: 'processing', progress: 0.7 })])

    expect(fetchLibrary).not.toHaveBeenCalled()
    fermer()
  })

  it('ignore un évènement illisible sans vider la file affichée', () => {
    const fermer = store.getState().watchJobs()
    dernierFlux().emettre([job({ id: 'a' })])

    // Une reconnexion en plein message laisse une charge tronquée. La perdre
    // est sans conséquence — le prochain évènement porte la file entière ;
    // vider l'affichage, en revanche, ferait clignoter l'import en cours.
    dernierFlux().emettreBrut('[{"id": "a"')

    expect(Object.keys(store.getState().activeJobs)).toEqual(['a'])
    fermer()
  })
})

describe('repli quand le flux ne passe pas', () => {
  it('interroge périodiquement si la connexion est abandonnée', async () => {
    vi.useFakeTimers()
    try {
      const fermer = store.getState().watchJobs()
      expect(store.getState().jobsFallbackPolling).toBe(false)

      dernierFlux().echouer()

      expect(store.getState().jobsFallbackPolling).toBe(true)
      expect(getJobs).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(3000)
      expect(getJobs).toHaveBeenCalledOnce()

      fermer()
      await vi.advanceTimersByTimeAsync(6000)
      expect(getJobs).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('bascule si le flux ne s’ouvre jamais', async () => {
    vi.useFakeTimers()
    try {
      const fermer = store.getState().watchJobs()

      // Ni évènement ni erreur : le cas d'un mandataire qui accepte la
      // connexion et ne transmet rien. `EventSource` ne s'en plaindrait jamais.
      await vi.advanceTimersByTimeAsync(5000)

      expect(store.getState().jobsFallbackPolling).toBe(true)
      fermer()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ne bascule pas quand le flux fonctionne', async () => {
    vi.useFakeTimers()
    try {
      const fermer = store.getState().watchJobs()
      dernierFlux().emettre([])

      await vi.advanceTimersByTimeAsync(5000)

      expect(store.getState().jobsFallbackPolling).toBe(false)
      expect(getJobs).not.toHaveBeenCalled()
      fermer()
    } finally {
      vi.useRealTimers()
    }
  })

  it('se replie d’emblée sur un navigateur sans EventSource', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', undefined)
    try {
      const fermer = store.getState().watchJobs()

      expect(store.getState().jobsFallbackPolling).toBe(true)
      await vi.advanceTimersByTimeAsync(3000)
      expect(getJobs).toHaveBeenCalledOnce()
      fermer()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('annulation', () => {
  it('retire l’import de la file sans attendre le tour suivant du flux', async () => {
    const fermer = store.getState().watchJobs()
    dernierFlux().emettre([job({ id: 'a' }), job({ id: 'b' })])

    await store.getState().cancelJob('a')

    expect(cancelJob).toHaveBeenCalledWith('a')
    expect(Object.keys(store.getState().activeJobs)).toEqual(['b'])
    fermer()
  })

  it('nettoie l’affichage même si le serveur refuse', async () => {
    cancelJob.mockRejectedValueOnce(new Error('déjà terminé'))
    const fermer = store.getState().watchJobs()
    dernierFlux().emettre([job({ id: 'a' })])

    await store.getState().cancelJob('a')

    expect(store.getState().activeJobs).toEqual({})
    fermer()
  })
})
