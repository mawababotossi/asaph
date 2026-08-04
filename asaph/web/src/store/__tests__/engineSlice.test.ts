import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRootStore } from '../playerStore'
import type { EngineInstallEvent, EngineStatus } from '../../types'

/**
 * Tests du suivi du moteur de séparation.
 *
 * Deux comportements comptent vraiment ici, et aucun ne se voit en lisant le
 * code : ne jamais afficher « moteur manquant » sur la foi d'une information
 * qu'on n'a pas, et toujours reprendre le statut réel à la fin d'une
 * installation plutôt que de croire le dernier événement reçu.
 */

const getEngineStatus = vi.fn()
const installEngine = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'getEngineStatus') return getEngineStatus
      if (prop === 'installEngine') return installEngine
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

const makeStatus = (overrides: Partial<EngineStatus> = {}): EngineStatus => ({
  separation: false,
  separation_location: null,
  missing_modules: ['torch'],
  engine_dir: '/home/samuel/.local/share/asaph/engine',
  ffmpeg: true,
  installing: false,
  can_install: true,
  ...overrides,
})

/** Rejoue une suite d'événements SSE comme le ferait le serveur. */
const replay = (events: EngineInstallEvent[]) =>
  installEngine.mockImplementation(async (onEvent: (e: EngineInstallEvent) => void) => {
    for (const event of events) onEvent(event)
  })

let store: ReturnType<typeof createRootStore>

beforeEach(() => {
  vi.clearAllMocks()
  getEngineStatus.mockResolvedValue(makeStatus())
  replay([])
  store = createRootStore()
})

describe('fetchEngineStatus', () => {
  it('enregistre le statut rapporté par le serveur', async () => {
    getEngineStatus.mockResolvedValue(makeStatus({ separation: true, separation_location: 'venv' }))

    await store.getState().fetchEngineStatus()

    expect(store.getState().engine?.separation).toBe(true)
    expect(store.getState().engine?.separation_location).toBe('venv')
  })

  it('laisse le statut inconnu si le serveur ne répond pas', async () => {
    getEngineStatus.mockRejectedValue(new Error('réseau'))

    await store.getState().fetchEngineStatus()

    // `null` et non un statut « absent » fabriqué : afficher la bannière
    // d'installation à quelqu'un qui a déjà le moteur serait un mensonge.
    expect(store.getState().engine).toBeNull()
  })
})

describe('installEngine', () => {
  it('accumule les messages de progression', async () => {
    replay([
      { stage: 'venv', message: 'Création de l’environnement' },
      { stage: 'download', message: 'Collecting torch' },
    ])

    await store.getState().installEngine()

    expect(store.getState().engineLog).toEqual([
      'Création de l’environnement',
      'Collecting torch',
    ])
  })

  it('ne garde que les dernières lignes du journal', async () => {
    // pip produit des centaines de lignes ; tout conserver ferait grossir le
    // store sans que personne ne lise le début.
    replay(Array.from({ length: 30 }, (_, i) => ({ message: `ligne ${i}` })))

    await store.getState().installEngine()

    const log = store.getState().engineLog
    expect(log).toHaveLength(8)
    expect(log.at(-1)).toBe('ligne 29')
  })

  it('retient une erreur annoncée dans le flux', async () => {
    replay([{ error: 'Aucun interpréteur Python 3.10+ trouvé' }])

    await store.getState().installEngine()

    expect(store.getState().engineError).toBe('Aucun interpréteur Python 3.10+ trouvé')
    expect(store.getState().engineInstalling).toBe(false)
  })

  it('retient une erreur de transport', async () => {
    installEngine.mockRejectedValue(new Error('Une installation est déjà en cours.'))

    await store.getState().installEngine()

    expect(store.getState().engineError).toBe('Une installation est déjà en cours.')
  })

  it('relit le statut réel à la fin, même après un échec', async () => {
    // L'événement final dit ce que l'installeur croit ; seul le statut dit ce
    // qui est réellement utilisable.
    installEngine.mockRejectedValue(new Error('interrompu'))

    await store.getState().installEngine()

    expect(getEngineStatus).toHaveBeenCalledTimes(1)
  })

  it('ignore un second déclenchement pendant une installation', async () => {
    let resoudre: () => void = () => {}
    installEngine.mockImplementation(
      () => new Promise<void>((resolve) => { resoudre = resolve }),
    )

    const premiere = store.getState().installEngine()
    await store.getState().installEngine()

    expect(installEngine).toHaveBeenCalledTimes(1)

    resoudre()
    await premiere
  })

  it('repart d’un journal vide à chaque tentative', async () => {
    replay([{ message: 'première tentative' }])
    await store.getState().installEngine()

    replay([{ message: 'seconde tentative' }])
    await store.getState().installEngine()

    expect(store.getState().engineLog).toEqual(['seconde tentative'])
  })
})

describe('dismissEngineError', () => {
  it('efface l’erreur sans toucher au reste', async () => {
    replay([{ message: 'Collecting torch' }, { error: 'échec' }])
    await store.getState().installEngine()

    store.getState().dismissEngineError()

    expect(store.getState().engineError).toBeNull()
    expect(store.getState().engineLog).toEqual(['Collecting torch'])
  })
})
