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
      setDrumComparison: vi.fn(),
      setDrumPieceMuted: vi.fn(),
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

  it('joue la correction en cours plutôt que la version enregistrée', async () => {
    // Basculer depuis l'éditeur ne sert qu'à s'entendre corriger. Programmer
    // la transcription enregistrée donnerait à juger, à l'oreille, autre chose
    // que ce qu'on est en train d'écrire.
    moteurQuiAccepte()
    await store.getState().openDrumEditor()
    store.getState().addDrumHit({ time: 1.75, piece: 'snare', velocity: 100 })
    const working = store.getState().drumsWorking

    await store.getState().setDrumSource('kit')

    expect(store.getState().audioEngine.enableDrumKit).toHaveBeenCalledWith(
      working,
      expect.anything(),
    )
    expect(working!.length).toBe(store.getState().drumsTranscription!.length + 1)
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

describe('écoute comparée', () => {
  it('monte d’abord le kit : comparer demande deux sources', async () => {
    moteurQuiAccepte()
    await store.getState().openDrumEditor()

    await store.getState().setComparing(true)

    expect(store.getState().drumSource).toBe('kit')
    expect(store.getState().audioEngine.setDrumComparison).toHaveBeenCalledWith(true)
    expect(store.getState().comparing).toBe(true)
  })

  it('renonce sans lever quand le kit refuse de se monter', async () => {
    moteurQuiAccepte()
    store.setState({
      audioEngine: {
        ...store.getState().audioEngine,
        enableDrumKit: vi.fn().mockResolvedValue(false),
      } as unknown as RootStore['audioEngine'],
    })
    await store.getState().openDrumEditor()

    await store.getState().setComparing(true)

    expect(store.getState().comparing).toBe(false)
    expect(store.getState().audioEngine.setDrumComparison).not.toHaveBeenCalled()
  })

  it('revenir au stem depuis n’importe où éteint la comparaison', async () => {
    // Le bouton M de la tranche de mixage ne connaît pas l'éditeur : le
    // drapeau doit suivre le graphe, pas le chemin par lequel on est revenu.
    moteurQuiAccepte()
    await store.getState().openDrumEditor()
    await store.getState().setComparing(true)

    await store.getState().setDrumSource('audio')

    expect(store.getState().comparing).toBe(false)
  })

  it('fermer l’éditeur éteint la comparaison', async () => {
    moteurQuiAccepte()
    await store.getState().openDrumEditor()
    await store.getState().setComparing(true)

    store.getState().closeTranscriptionEditor()

    expect(store.getState().comparing).toBe(false)
    expect(store.getState().audioEngine.setDrumComparison).toHaveBeenLastCalledWith(false)
  })
})

describe('coupure d’une pièce du kit', () => {
  it('coupe et rétablit, et le fait savoir au moteur', () => {
    moteurQuiAccepte()
    store.getState().toggleDrumPieceMute('hihat')

    expect(store.getState().mutedDrumPieces).toEqual(new Set(['hihat']))
    expect(store.getState().audioEngine.setDrumPieceMuted).toHaveBeenCalledWith('hihat', true)

    store.getState().toggleDrumPieceMute('hihat')

    expect(store.getState().mutedDrumPieces).toEqual(new Set())
    expect(store.getState().audioEngine.setDrumPieceMuted).toHaveBeenLastCalledWith('hihat', false)
  })

  it('n’efface pas les autres coupures en cours', () => {
    moteurQuiAccepte()
    store.getState().toggleDrumPieceMute('hihat')
    store.getState().toggleDrumPieceMute('crash')

    expect(store.getState().mutedDrumPieces).toEqual(new Set(['hihat', 'crash']))
  })

  it('survit à un remontage du kit : la coupure choisie dans l’éditeur suit', async () => {
    // La pièce est coupée avant même le premier passage sur le kit ; le
    // basculement qui monte le moteur doit la lui transmettre, sans quoi un
    // clic fait avant d'écouter serait silencieusement oublié.
    moteurQuiAccepte()
    store.getState().toggleDrumPieceMute('hihat')

    await store.getState().setDrumSource('kit')

    expect(store.getState().audioEngine.setDrumPieceMuted).toHaveBeenCalledWith('hihat', true)
  })

  it('se remet à zéro au chargement d’un nouveau chant', async () => {
    store.getState().toggleDrumPieceMute('hihat')

    await store.getState().loadTranscriptions('song-2')

    expect(store.getState().mutedDrumPieces).toEqual(new Set())
  })
})

/**
 * Les accords suivent une règle opposée à celle des frappes, et pour la même
 * raison : le poids. Quelques dizaines d'intervalles ne justifient pas la
 * bascule qui protège les trois mille frappes de la batterie, et l'affichage
 * les veut dès l'ouverture du chant.
 */
describe('les accords', () => {
  const ACCORDS: TranscriptionSummary = { kind: 'chords', confidence: null, source: 'auto' }
  const GRILLE = { data: { chords: [[0, 4, 'C'], [4, 8, 'Am']] } }

  /** Laisse aboutir le chargement lancé sans être attendu. */
  const rendreLaMain = async (): Promise<void> => {
    for (let tour = 0; tour < 6; tour += 1) await Promise.resolve()
  }

  it('charge la grille dès l’inventaire, sans attendre qu’on la demande', async () => {
    getTranscriptions.mockResolvedValue([ACCORDS])
    getTranscription.mockResolvedValue(GRILLE)

    await store.getState().loadTranscriptions('song-1')
    await rendreLaMain()

    expect(getTranscription).toHaveBeenCalledWith('song-1', 'chords')
    expect(store.getState().chords).toEqual([[0, 4, 'C'], [4, 8, 'Am']])
  })

  it('ne demande rien à un chant qui n’en a pas', async () => {
    getTranscriptions.mockResolvedValue([RESUME])

    await store.getState().loadTranscriptions('song-1')
    await rendreLaMain()

    expect(getTranscription).not.toHaveBeenCalled()
    expect(store.getState().chords).toBeNull()
  })

  it('une grille injoignable vaut « pas de ruban », pas une panne', async () => {
    getTranscriptions.mockResolvedValue([ACCORDS])
    getTranscription.mockRejectedValue(new Error('serveur arrêté'))

    await expect(store.getState().loadTranscriptions('song-1')).resolves.toBeUndefined()
    await rendreLaMain()

    expect(store.getState().chords).toBeNull()
  })

  it('oublie la grille du chant précédent avant de demander la suivante', async () => {
    // Sinon les accords de l'un se liraient sous les sections de l'autre, le
    // temps de la réponse — pire que ne rien afficher.
    store.setState({ chords: [[0, 4, 'F']] })
    getTranscriptions.mockImplementation(async () => {
      expect(store.getState().chords).toBeNull()
      return []
    })

    await store.getState().loadTranscriptions('song-2')
  })

  it('ignore une grille arrivée après un changement de chant', async () => {
    getTranscriptions.mockResolvedValue([ACCORDS])
    getTranscription.mockImplementation(async () => {
      store.setState({ currentSongId: 'song-2' })
      return GRILLE
    })

    await store.getState().loadTranscriptions('song-1')
    await rendreLaMain()

    expect(store.getState().chords).toBeNull()
  })
})
