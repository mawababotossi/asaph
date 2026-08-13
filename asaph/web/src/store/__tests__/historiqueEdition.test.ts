/**
 * L'historique de l'éditeur de correction : annuler, rétablir, et ce qui les
 * remet à zéro.
 *
 * Ce que ces tests protègent tient en une phrase : une correction dure une
 * page entière de clics, et la seule issue à une fausse manœuvre était jusqu'ici
 * de fermer sans enregistrer — donc de perdre aussi tout ce qui était juste.
 *
 * Deux points valent d'être vérifiés plutôt que supposés. D'abord que l'écoute
 * en direct suit l'état restauré : annuler sans reprogrammer le moteur ferait
 * juger à l'oreille une correction qui n'existe plus, et c'est exactement le
 * genre de décalage qu'on attribuerait ensuite à la détection. Ensuite que
 * `editingDirty` se recalcule contre le point de départ : revenir à l'état
 * d'origine doit éteindre le bouton Enregistrer, sans quoi on rangerait une
 * correction vide par-dessus une transcription automatique — et l'inventaire
 * la dirait corrigée à la main pour toujours.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { makeBassTranscription, makeDrumsTranscription } from '../../test/factories'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'

const getTranscription = vi.fn()
const putTranscription = vi.fn()
const getTranscriptions = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'getTranscription') return getTranscription
      if (prop === 'putTranscription') return putTranscription
      if (prop === 'getTranscriptions') return getTranscriptions
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store
let enableDrumKit: ReturnType<typeof vi.fn>
let enableBass: ReturnType<typeof vi.fn>

beforeEach(() => {
  getTranscription.mockReset().mockResolvedValue(makeDrumsTranscription())
  putTranscription.mockReset().mockResolvedValue(makeDrumsTranscription({ source: 'manual' }))
  getTranscriptions.mockReset().mockResolvedValue([])

  enableDrumKit = vi.fn().mockResolvedValue(true)
  enableBass = vi.fn().mockResolvedValue(true)

  store = createRootStore()
  store.setState({
    currentSongId: 'song-1',
    audioEngine: {
      ...store.getState().audioEngine,
      enableDrumKit,
      enableBass,
      disableDrumKit: vi.fn(),
      disableBass: vi.fn(),
      setDrumComparison: vi.fn(),
      setBassComparison: vi.fn(),
      setDrumPieceMuted: vi.fn(),
    } as unknown as RootStore['audioEngine'],
  })
})

/** L'éditeur de batterie ouvert sur la transcription d'usine. */
async function editeurBatterie(): Promise<void> {
  await store.getState().openDrumEditor()
}

/** Nombre de frappes de la copie de travail. Le raccourci de tous ces tests. */
function frappes(): number {
  return store.getState().drumsWorking?.length ?? 0
}

describe('annuler', () => {
  it('revient à l’état d’avant la dernière modification', async () => {
    await editeurBatterie()
    const depart = frappes()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    expect(frappes()).toBe(depart + 1)

    store.getState().undoTranscriptionEdit()

    expect(frappes()).toBe(depart)
  })

  it('remonte plusieurs gestes, un par un', async () => {
    await editeurBatterie()
    const depart = frappes()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    store.getState().addDrumHit({ time: 1.85, piece: 'tom', velocity: 90 })
    store.getState().addDrumHit({ time: 1.95, piece: 'crash', velocity: 80 })

    store.getState().undoTranscriptionEdit()
    expect(frappes()).toBe(depart + 2)
    store.getState().undoTranscriptionEdit()
    expect(frappes()).toBe(depart + 1)
    store.getState().undoTranscriptionEdit()
    expect(frappes()).toBe(depart)
  })

  it('ne fait rien de plus une fois au point de départ', async () => {
    await editeurBatterie()
    const depart = frappes()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    store.getState().undoTranscriptionEdit()
    store.getState().undoTranscriptionEdit()

    expect(frappes()).toBe(depart)
    expect(store.getState().editPast).toEqual([])
  })

  it('éteint le bouton Enregistrer en revenant à l’état d’origine', async () => {
    await editeurBatterie()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    expect(store.getState().editingDirty).toBe(true)

    store.getState().undoTranscriptionEdit()

    expect(store.getState().editingDirty).toBe(false)
  })

  it('reprogramme ce qu’on entend, quand c’est la correction qui joue', async () => {
    await editeurBatterie()
    await store.getState().setDrumSource('kit')
    enableDrumKit.mockClear()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    store.getState().undoTranscriptionEdit()

    // Deux appels : celui de l'ajout, puis celui de l'annulation — et le
    // dernier porte bien l'état restauré, pas celui qu'on vient d'annuler.
    expect(enableDrumKit).toHaveBeenCalledTimes(2)
    expect(enableDrumKit.mock.calls[1][0]).toBe(store.getState().drumsWorking)
  })
})

describe('rétablir', () => {
  it('ré-applique ce qu’on vient d’annuler', async () => {
    await editeurBatterie()
    const depart = frappes()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    store.getState().undoTranscriptionEdit()
    store.getState().redoTranscriptionEdit()

    expect(frappes()).toBe(depart + 1)
    expect(store.getState().editingDirty).toBe(true)
  })

  it('n’a rien à rétablir tant qu’on n’a rien annulé', async () => {
    await editeurBatterie()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    const apres = store.getState().drumsWorking

    store.getState().redoTranscriptionEdit()

    expect(store.getState().drumsWorking).toBe(apres)
  })

  it('perd le fil dès qu’on édite après avoir annulé', async () => {
    await editeurBatterie()

    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    store.getState().undoTranscriptionEdit()
    expect(store.getState().editFuture).toHaveLength(1)

    store.getState().addDrumHit({ time: 3.25, piece: 'tom', velocity: 90 })

    expect(store.getState().editFuture).toEqual([])
  })
})

describe('la basse suit les mêmes règles', () => {
  beforeEach(() => {
    getTranscription.mockResolvedValue(makeBassTranscription())
  })

  it('annule et rétablit une note posée', async () => {
    await store.getState().openBassEditor()
    const depart = store.getState().bassWorking?.length ?? 0

    store.getState().addBassNote({ time: 1.75, duration: 0.25, midi: 31, velocity: 100 })
    expect(store.getState().bassWorking?.length).toBe(depart + 1)

    store.getState().undoTranscriptionEdit()
    expect(store.getState().bassWorking?.length).toBe(depart)

    store.getState().redoTranscriptionEdit()
    expect(store.getState().bassWorking?.length).toBe(depart + 1)
  })

  it('ne touche jamais à la copie de travail de l’autre nature', async () => {
    await store.getState().openBassEditor()

    store.getState().addBassNote({ time: 1.75, duration: 0.25, midi: 31, velocity: 100 })
    store.getState().undoTranscriptionEdit()

    expect(store.getState().drumsWorking).toBeNull()
  })
})

describe('copier une mesure', () => {
  it('ne compte que pour un geste, si nombreuses que soient les frappes', async () => {
    await editeurBatterie()
    const avant = store.getState().drumsWorking

    // Les deux mesures de `makeDrumsTranscription` en portent une douzaine
    // chacune : sans regroupement, il faudrait douze annulations pour défaire
    // un seul clic.
    store.getState().copyBarToBar([0, 2], [2, 4])
    expect(store.getState().editPast).toHaveLength(1)

    store.getState().undoTranscriptionEdit()

    expect(store.getState().drumsWorking).toBe(avant)
  })

  it('n’empile rien quand il n’y a rien à copier', async () => {
    await editeurBatterie()

    // Une mesure sur elle-même : le modèle rend la même instance, et un
    // « annuler » qui ne défait rien serait pire qu'absent.
    store.getState().copyBarToBar([0, 2], [0, 2])

    expect(store.getState().editPast).toEqual([])
    expect(store.getState().editingDirty).toBe(false)
  })
})

describe('ce qui remet l’historique à zéro', () => {
  it('l’ouverture de l’éditeur', async () => {
    await editeurBatterie()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })

    await editeurBatterie()

    expect(store.getState().editPast).toEqual([])
    expect(store.getState().editFuture).toEqual([])
  })

  it('la fermeture de l’éditeur', async () => {
    await editeurBatterie()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })

    store.getState().closeTranscriptionEditor()

    expect(store.getState().editPast).toEqual([])
    expect(store.getState().editOrigin).toBeNull()
  })

  it('le passage à un autre chant — sinon tout un culte resterait en mémoire', async () => {
    await editeurBatterie()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })

    await store.getState().loadTranscriptions('song-2')

    expect(store.getState().editPast).toEqual([])
    expect(store.getState().editOrigin).toBeNull()
  })
})

describe('après un enregistrement', () => {
  it('le point de repère avance : plus rien à enregistrer', async () => {
    await editeurBatterie()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })

    await store.getState().saveTranscriptionEdit()

    expect(store.getState().editingDirty).toBe(false)
    expect(store.getState().editOrigin).toBe(store.getState().drumsWorking)
  })

  it('annuler reste possible, et redonne quelque chose à enregistrer', async () => {
    await editeurBatterie()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    await store.getState().saveTranscriptionEdit()

    store.getState().undoTranscriptionEdit()

    expect(store.getState().editingDirty).toBe(true)
  })
})
