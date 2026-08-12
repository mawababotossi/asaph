/**
 * La batterie transcrite côté store : ce qui se charge, et quand.
 *
 * Deux poids très différents, et c'est tout le sujet de ces tests.
 *
 * L'**inventaire** part au chargement de chaque chant. Il est minuscule, et
 * c'est lui seul qui décide si la tranche de mixage montre une bascule.
 *
 * Les **frappes** — deux à trois mille, quelques dizaines de kilo-octets — ne
 * partent qu'au premier basculement. Les charger d'office sur chaque chant d'un
 * culte, pour une fonction que personne n'a demandée ce jour-là, serait payer
 * sans rien recevoir. Un test qui laisserait passer cette régression ne se
 * verrait qu'à la latence, le dimanche.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { makeDrumsTranscription, makeSong } from '../../test/factories'
import type { TranscriptionSummary } from '../../types'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'

const getTranscriptions = vi.fn()
const getTranscription = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'getTranscriptions') return getTranscriptions
      if (prop === 'getTranscription') return getTranscription
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

const RESUME: TranscriptionSummary = { kind: 'drums', confidence: 0.83, source: 'auto' }

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

beforeEach(() => {
  getTranscriptions.mockReset().mockResolvedValue([RESUME])
  getTranscription.mockReset().mockResolvedValue(makeDrumsTranscription())
  store = createRootStore()
  store.setState({ currentSongId: 'song-1' })
})

/** Le moteur réel n'a pas de graphe en test : on n'observe que l'intention. */
function moteurQuiAccepte(): void {
  store.setState({
    audioEngine: {
      ...store.getState().audioEngine,
      enableDrumKit: vi.fn().mockResolvedValue(true),
      disableDrumKit: vi.fn(),
    } as unknown as RootStore['audioEngine'],
  })
}

describe('inventaire', () => {
  it('annonce la batterie disponible sans charger une seule frappe', async () => {
    await store.getState().loadTranscriptions('song-1')

    expect(store.getState().drumsSummary()).toEqual(RESUME)
    expect(getTranscription).not.toHaveBeenCalled()
  })

  it('ne propose rien pour un chant sans transcription', async () => {
    // Le cas de très loin le plus courant : toute bibliothèque importée avant
    // ce lot est dans cet état, et le stem audio doit jouer comme avant.
    getTranscriptions.mockResolvedValue([])

    await store.getState().loadTranscriptions('song-1')

    expect(store.getState().drumsSummary()).toBeNull()
  })

  it('un inventaire injoignable vaut « pas de bascule », pas une panne', async () => {
    getTranscriptions.mockRejectedValue(new Error('serveur arrêté'))

    await expect(store.getState().loadTranscriptions('song-1')).resolves.toBeUndefined()

    expect(store.getState().drumsSummary()).toBeNull()
  })

  it('oublie le chant précédent avant même de demander le suivant', async () => {
    // Sans cela, la bascule du chant d'avant resterait visible le temps de la
    // réponse — et la cliquer irait chercher les frappes d'un autre morceau.
    store.setState({ transcriptions: [RESUME], drumSource: 'kit' })
    let repondre: (v: TranscriptionSummary[]) => void = () => {}
    getTranscriptions.mockReturnValue(new Promise((r) => (repondre = r)))

    const attente = store.getState().loadTranscriptions('song-2')

    expect(store.getState().transcriptions).toEqual([])
    expect(store.getState().drumSource).toBe('audio')
    repondre([])
    await attente
  })

  it('ignore une réponse qui concerne un chant qu’on a quitté', async () => {
    let repondre: (v: TranscriptionSummary[]) => void = () => {}
    getTranscriptions.mockReturnValue(new Promise((r) => (repondre = r)))

    const attente = store.getState().loadTranscriptions('song-1')
    store.setState({ currentSongId: 'song-2' })
    repondre([RESUME])
    await attente

    expect(store.getState().transcriptions).toEqual([])
  })

  it('part au chargement d’un chant', async () => {
    await store.getState().loadSong(makeSong({ id: 'song-7' }))

    expect(getTranscriptions).toHaveBeenCalledWith('song-7')
  })
})

describe('bascule', () => {
  it('ne va chercher les frappes qu’au premier passage sur le kit', async () => {
    moteurQuiAccepte()
    await store.getState().loadTranscriptions('song-1')

    await store.getState().setDrumSource('kit')

    expect(getTranscription).toHaveBeenCalledWith('song-1', 'drums')
    expect(store.getState().drumSource).toBe('kit')
    expect(store.getState().drumsTranscription!.length).toBe(24)
  })

  it('ne les redemande pas à l’aller-retour suivant', async () => {
    moteurQuiAccepte()
    await store.getState().setDrumSource('kit')
    await store.getState().setDrumSource('audio')

    await store.getState().setDrumSource('kit')

    expect(getTranscription).toHaveBeenCalledTimes(1)
    expect(store.getState().drumSource).toBe('kit')
  })

  it('ne fait rien quand la source demandée est déjà celle qui joue', async () => {
    moteurQuiAccepte()

    await store.getState().setDrumSource('audio')

    expect(getTranscription).not.toHaveBeenCalled()
  })

  it('reste sur le stem quand la transcription est illisible', async () => {
    // Un kit sans frappe donnerait un canal muet, bien pire que le stem qu'on
    // remplace : une transcription vide se comporte donc comme une absence.
    moteurQuiAccepte()
    getTranscription.mockResolvedValue(
      makeDrumsTranscription({ data: { pieces: [], hits: [] } }),
    )

    await store.getState().setDrumSource('kit')

    expect(store.getState().drumSource).toBe('audio')
  })

  it('reste sur le stem quand le moteur refuse la bascule', async () => {
    store.setState({
      audioEngine: {
        ...store.getState().audioEngine,
        enableDrumKit: vi.fn().mockResolvedValue(false),
      } as unknown as RootStore['audioEngine'],
    })

    await store.getState().setDrumSource('kit')

    expect(store.getState().drumSource).toBe('audio')
  })

  it('reste sur le stem quand les frappes ne reviennent pas', async () => {
    moteurQuiAccepte()
    getTranscription.mockRejectedValue(new Error('404'))

    await expect(store.getState().setDrumSource('kit')).resolves.toBeUndefined()

    expect(store.getState().drumSource).toBe('audio')
    expect(store.getState().kitLoading).toBe(false)
  })

  it('signale l’attente pendant le chargement des échantillons', async () => {
    moteurQuiAccepte()
    let repondre: (v: unknown) => void = () => {}
    getTranscription.mockReturnValue(new Promise((r) => (repondre = r)))

    const attente = store.getState().setDrumSource('kit')
    expect(store.getState().kitLoading).toBe(true)

    repondre(makeDrumsTranscription())
    await attente
    expect(store.getState().kitLoading).toBe(false)
  })

  it('rend la parole au stem sans rien redemander', async () => {
    moteurQuiAccepte()
    await store.getState().setDrumSource('kit')
    const moteur = store.getState().audioEngine

    await store.getState().setDrumSource('audio')

    expect(moteur.disableDrumKit).toHaveBeenCalled()
    expect(store.getState().drumSource).toBe('audio')
  })
})
