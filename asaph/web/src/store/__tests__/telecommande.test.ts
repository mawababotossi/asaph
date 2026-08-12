/**
 * Le poste principal quand c'est le téléphone qui parle.
 *
 * Deux choses sont vérifiées ici, et elles n'ont pas la même nature. La
 * première est une table de correspondance : « section suivante » doit passer
 * par `queueSection` et non par un saut brut, faute de quoi le mode de
 * navigation choisi dans les réglages ne s'appliquerait plus dès qu'on pilote
 * au pied. La seconde est un contrat de publication : ce que le téléphone
 * affiche vient d'ici, et rien d'autre — surtout pas la position dans le chant,
 * qui coûterait soixante messages par seconde sur le Wi-Fi de la salle.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { Song, SongSection } from '../../types'

const getRemotePairing = vi.fn()
const rotateRemoteCode = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'getRemotePairing') return getRemotePairing
      if (prop === 'rotateRemoteCode') return rotateRemoteCode
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

class FausseSocket {
  static instances: FausseSocket[] = []

  readyState = 0
  readonly url: string
  readonly envoyes: string[] = []
  fermee = false

  onopen: ((e: unknown) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null

  constructor(url: string) {
    this.url = url
    FausseSocket.instances.push(this)
  }

  send(donnees: string): void {
    this.envoyes.push(donnees)
  }

  close(): void {
    this.fermee = true
    this.readyState = 3
  }

  ouvrir(): void {
    this.readyState = 1
    this.onopen?.({})
  }

  recevoir(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  get charges(): Record<string, unknown>[] {
    return this.envoyes.map((e) => JSON.parse(e))
  }
}

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

const dernierFil = () => FausseSocket.instances.at(-1)!
const respirer = () => new Promise((resoudre) => setTimeout(resoudre, 0))

function section(patch: Partial<SongSection> = {}): SongSection {
  return {
    id: 'sec-1',
    label: 'Couplet',
    start: 0,
    end: 10,
    type: 'verse',
    color: '#fff',
    ...patch,
  }
}

function chant(patch: Partial<Song> = {}): Song {
  return {
    id: 'song-1',
    title: 'Chant',
    artist: '',
    bpm: null,
    key: null,
    duration: 100,
    stems: [],
    sections: [],
    cues: [],
    lyrics: [],
    beatgrid: null,
    fade_in: 0,
    fade_out: 0,
    mixer_state: null,
    status: 'ready',
    created_at: '2026-08-04T10:00:00Z',
    ...patch,
  }
}

beforeEach(() => {
  FausseSocket.instances = []
  getRemotePairing.mockReset().mockResolvedValue({
    code: '4821',
    url: 'http://192.168.1.42:8000/remote?c=4821',
    qr: 'data:image/svg+xml,x',
    adresse: '192.168.1.42',
    port: 8000,
    obstacle: null,
    poste_connecte: false,
    telecommandes: 0,
  })
  rotateRemoteCode.mockReset().mockResolvedValue({ code: '1000' })
  vi.stubGlobal('WebSocket', FausseSocket)
  store = createRootStore()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('exécution des gestes', () => {
  it('passe par la file de sections, jamais par un saut brut', () => {
    // C'est ce qui préserve le mode de navigation : au pied comme au clavier,
    // « prochaine mesure » reste « prochaine mesure ».
    const queueSection = vi.fn()
    const seekToSection = vi.fn()
    store.setState({
      queueSection,
      seekToSection,
      currentSongSections: [section({ id: 'a' }), section({ id: 'b' })],
      activeSectionId: 'a',
    })

    store.getState().executerAction('section_suivante')

    expect(queueSection).toHaveBeenCalledWith('b')
    expect(seekToSection).not.toHaveBeenCalled()
  })

  it('recule quand on le lui demande', () => {
    const queueSection = vi.fn()
    store.setState({
      queueSection,
      currentSongSections: [section({ id: 'a' }), section({ id: 'b' })],
      activeSectionId: 'b',
    })

    store.getState().executerAction('section_precedente')

    expect(queueSection).toHaveBeenCalledWith('a')
  })

  it('ne fait rien au bout du chant plutôt que de boucler', () => {
    const queueSection = vi.fn()
    store.setState({
      queueSection,
      currentSongSections: [section({ id: 'a' })],
      activeSectionId: 'a',
    })

    store.getState().executerAction('section_suivante')

    expect(queueSection).not.toHaveBeenCalled()
  })

  it('bascule le doux et le rend', () => {
    const applyDynamicPreset = vi.fn()
    store.setState({ applyDynamicPreset, activePreset: null })

    store.getState().executerAction('doux_plein')
    expect(applyDynamicPreset).toHaveBeenLastCalledWith('soft')

    store.setState({ activePreset: 'soft' })
    store.getState().executerAction('doux_plein')
    expect(applyDynamicPreset).toHaveBeenLastCalledWith(null)
  })

  it.each([
    ['lecture', 'togglePlay'],
    ['boucle', 'toggleLoop'],
    ['pad', 'togglePad'],
    ['priere', 'togglePrayerMode'],
  ] as const)('« %s » appelle %s', (action, methode) => {
    const espion = vi.fn()
    store.setState({ [methode]: espion } as Partial<RootStore>)

    store.getState().executerAction(action)

    expect(espion).toHaveBeenCalledOnce()
  })

  it('saute les chants qui ne sont pas prêts', () => {
    // Un chant en cours de séparation n'a pas de stems : l'enchaînement doit
    // passer par-dessus, pas s'arrêter dessus.
    const loadSong = vi.fn()
    store.setState({
      loadSong,
      currentSongId: 'a',
      songs: [
        chant({ id: 'a' }),
        chant({ id: 'b', status: 'separating' }),
        chant({ id: 'c' }),
      ],
    })

    store.getState().executerAction('chant_suivant')

    expect(loadSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }))
  })

  it('retient le dernier geste reçu', () => {
    store.setState({ toggleLoop: vi.fn() })

    store.getState().executerAction('boucle')

    expect(store.getState().remoteDerniereAction).toBe('boucle')
  })
})

describe('fil du poste principal', () => {
  it('se présente comme hôte avec le code obtenu du serveur', async () => {
    const fermer = store.getState().connectRemote()
    await respirer()

    expect(dernierFil().url).toContain('role=hote')
    expect(dernierFil().url).toContain('code=4821')
    expect(store.getState().remoteCode).toBe('4821')

    fermer()
  })

  it('publie l’état dès la connexion', async () => {
    store.setState({
      currentSongTitle: '10 000 Reasons',
      currentSongSections: [section({ id: 'a', label: 'Refrain' })],
      activeSectionId: 'a',
      isPlaying: true,
    })
    const fermer = store.getState().connectRemote()
    await respirer()

    dernierFil().ouvrir()

    expect(dernierFil().charges[0]).toEqual({
      type: 'etat',
      chant: '10 000 Reasons',
      section: 'Refrain',
      lecture: true,
      doux: false,
      boucle: false,
      pad: false,
      paroles: null,
    })
    fermer()
  })

  it('republie quand quelque chose change, et seulement alors', async () => {
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()
    const apresOuverture = dernierFil().envoyes.length

    // La position avance soixante fois par seconde et n'intéresse personne sur
    // le téléphone : elle ne doit produire aucun message.
    store.setState({ currentTime: 12.5 })
    store.setState({ currentTime: 12.6 })
    expect(dernierFil().envoyes).toHaveLength(apresOuverture)

    store.setState({ isPlaying: true })
    expect(dernierFil().envoyes).toHaveLength(apresOuverture + 1)

    fermer()
  })

  it('publie les paroles de la section en cours', async () => {
    store.setState({
      currentSongSections: [section({ id: 'a', label: 'Refrain' })],
      activeSectionId: 'a',
      currentSongLyrics: [
        {
          id: 'b1',
          label: 'Refrain',
          lines: [
            { text: 'Tu es le Dieu qui relève', chords: null, at: null },
            { text: '', chords: null, at: null },
            { text: 'Celui qui restaure', chords: null, at: null },
          ],
          section_ids: ['a'],
          suppose: false,
        },
      ],
    })
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()

    // Les lignes vides ne traversent pas le fil : elles n'apportent rien à lire
    // et prendraient de la place sur un écran de téléphone.
    expect(dernierFil().charges[0].paroles).toEqual([
      'Tu es le Dieu qui relève',
      'Celui qui restaure',
    ])
    fermer()
  })

  it('publie null quand la section n’a pas de paroles', async () => {
    store.setState({
      currentSongSections: [section({ id: 'a' })],
      activeSectionId: 'a',
      currentSongLyrics: [],
    })
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()

    // `null` et non `[]` : la zone de texte du téléphone disparaît, et la page
    // redevient exactement celle d'avant les paroles.
    expect(dernierFil().charges[0].paroles).toBeNull()
    fermer()
  })

  it('n’émet aucun message de plus à cause des paroles', async () => {
    // Le contrat chiffré du Lot 10 : `paroles` ne change qu'au changement de
    // section, donc le nombre de messages sur le Wi-Fi de la salle est celui
    // d'avant. C'est ce qui rend l'ajout gratuit, et c'est ce qu'on garde ici.
    store.setState({
      currentSongSections: [section({ id: 'a' }), section({ id: 'b', label: 'Pont' })],
      activeSectionId: 'a',
      currentSongLyrics: [
        {
          id: 'b1',
          label: 'Couplet',
          lines: [{ text: 'Une ligne', chords: null, at: 0 }],
          section_ids: ['a'],
          suppose: false,
        },
      ],
    })
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()
    const apresOuverture = dernierFil().envoyes.length

    store.setState({ currentTime: 3 })
    store.setState({ currentTime: 6 })
    expect(dernierFil().envoyes).toHaveLength(apresOuverture)

    store.setState({ activeSectionId: 'b' })
    expect(dernierFil().envoyes).toHaveLength(apresOuverture + 1)

    fermer()
  })

  it('exécute une commande reçue et en accuse réception', async () => {
    const toggleLoop = vi.fn()
    store.setState({ toggleLoop })
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()

    dernierFil().recevoir({ v: 1, type: 'commande', id: 'c3', action: 'boucle' })

    expect(toggleLoop).toHaveBeenCalledOnce()
    expect(dernierFil().charges.at(-1)).toEqual({ type: 'accuse', id: 'c3' })
    fermer()
  })

  it('ignore une action hors vocabulaire', async () => {
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()
    const avant = dernierFil().envoyes.length

    dernierFil().recevoir({ v: 1, type: 'commande', id: 'c4', action: 'formater' })

    expect(dernierFil().envoyes).toHaveLength(avant)
    expect(store.getState().remoteDerniereAction).toBeNull()
    fermer()
  })

  it('redit tout après une reconnexion', async () => {
    // Le relais n'a rien gardé du poste parti : sans cette republication, les
    // téléphones resteraient sur la photo d'avant la coupure.
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()
    const premier = dernierFil()

    premier.onclose?.({ code: 1006, reason: '' })
    expect(store.getState().remoteEtat).toBe('perdu')

    await new Promise((r) => setTimeout(r, 500))
    dernierFil().ouvrir()

    expect(dernierFil().charges[0]).toMatchObject({ type: 'etat' })
    expect(store.getState().remoteEtat).toBe('connecte')
    fermer()
  })

  it('referme tout en quittant', async () => {
    const fermer = store.getState().connectRemote()
    await respirer()
    dernierFil().ouvrir()

    fermer()

    expect(dernierFil().fermee).toBe(true)
    // Plus aucun message après le départ, même si l'état bouge.
    const apres = dernierFil().envoyes.length
    store.setState({ isPlaying: true })
    expect(dernierFil().envoyes).toHaveLength(apres)
  })

  it('renonce sans bruit si le serveur ne donne pas de code', async () => {
    getRemotePairing.mockRejectedValueOnce(new Error('hors ligne'))

    const fermer = store.getState().connectRemote()
    await respirer()

    expect(FausseSocket.instances).toHaveLength(0)
    fermer()
  })
})

describe('renouvellement du code', () => {
  it('retient le nouveau code', async () => {
    await store.getState().rotateRemoteCode()

    expect(store.getState().remoteCode).toBe('1000')
  })
})

describe('pédale MIDI', () => {
  class EntreeFactice {
    readonly id = 'pedale'
    readonly name = 'FCB1010'
    onmidimessage: ((e: { data: number[] }) => void) | null = null

    emettre(...octets: number[]): void {
      this.onmidimessage?.({ data: octets })
    }
  }

  let pedale: EntreeFactice

  function autoriserMidi() {
    pedale = new EntreeFactice()
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: () =>
        Promise.resolve({
          inputs: { values: () => [pedale].values() },
          onstatechange: null,
        }),
    })
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'requestMIDIAccess')
  })

  it('dit clairement quand le navigateur ne sait pas faire', async () => {
    // Safari, à ce jour. Un message précis vaut mieux qu'un réglage inerte.
    const debrancher = store.getState().connectMidi()
    await respirer()

    expect(store.getState().midiEtat).toBe('non_supporte')
    debrancher()
  })

  it('reprend le mapping enregistré et le fait vivre', async () => {
    autoriserMidi()
    const toggleLoop = vi.fn()
    store.setState({
      toggleLoop,
      settings: {
        ...store.getState().settings,
        midi_mappings: '{"note:1:36":"boucle"}',
      },
    })

    const debrancher = store.getState().connectMidi()
    await respirer()
    pedale.emettre(0x90, 36, 100)

    expect(store.getState().midiEtat).toBe('actif')
    expect(store.getState().midiEntrees.map((e) => e.nom)).toEqual(['FCB1010'])
    expect(toggleLoop).toHaveBeenCalledOnce()
    debrancher()
  })

  it('écarte une action inconnue plutôt que de refuser tout le mapping', async () => {
    // Le réglage est une chaîne libre en base : elle peut venir d'une version
    // antérieure, où un geste portait un autre nom.
    autoriserMidi()
    store.setState({
      settings: {
        ...store.getState().settings,
        midi_mappings: '{"note:1:36":"boucle","note:1:40":"tourner_les_pages"}',
      },
    })

    const debrancher = store.getState().connectMidi()
    await respirer()

    expect(store.getState().midiMappings).toEqual({ 'note:1:36': 'boucle' })
    debrancher()
  })

  it('apprend un appui et l’enregistre', async () => {
    autoriserMidi()
    const updateSetting = vi.fn()
    store.setState({ updateSetting })
    const debrancher = store.getState().connectMidi()
    await respirer()

    store.getState().apprendreMidi('section_suivante')
    expect(store.getState().midiApprentissage).toBe('section_suivante')

    pedale.emettre(0xb0, 64, 127)

    expect(store.getState().midiMappings).toEqual({ 'cc:1:64': 'section_suivante' })
    expect(store.getState().midiApprentissage).toBeNull()
    expect(updateSetting).toHaveBeenCalledWith(
      'midi_mappings',
      '{"cc:1:64":"section_suivante"}',
    )
    debrancher()
  })

  it('réassigner déplace le geste au lieu d’en empiler deux', async () => {
    autoriserMidi()
    store.setState({ updateSetting: vi.fn() })
    const debrancher = store.getState().connectMidi()
    await respirer()

    store.getState().apprendreMidi('boucle')
    pedale.emettre(0x90, 36, 100)
    store.getState().apprendreMidi('boucle')
    pedale.emettre(0x90, 40, 100)

    expect(store.getState().midiMappings).toEqual({ 'note:1:40': 'boucle' })
    debrancher()
  })

  it('annuler l’apprentissage rend la pédale à son geste', async () => {
    autoriserMidi()
    const togglePad = vi.fn()
    store.setState({
      togglePad,
      updateSetting: vi.fn(),
      settings: {
        ...store.getState().settings,
        midi_mappings: '{"note:1:36":"pad"}',
      },
    })
    const debrancher = store.getState().connectMidi()
    await respirer()

    store.getState().apprendreMidi('priere')
    store.getState().annulerApprentissageMidi()
    pedale.emettre(0x90, 36, 100)

    expect(store.getState().midiApprentissage).toBeNull()
    expect(togglePad).toHaveBeenCalledOnce()
    debrancher()
  })

  it('oublier une affectation la retire de la base aussi', async () => {
    autoriserMidi()
    const updateSetting = vi.fn()
    store.setState({
      updateSetting,
      settings: {
        ...store.getState().settings,
        midi_mappings: '{"note:1:36":"pad","note:1:40":"boucle"}',
      },
    })
    const debrancher = store.getState().connectMidi()
    await respirer()

    await store.getState().oublierMidi('pad')

    expect(store.getState().midiMappings).toEqual({ 'note:1:40': 'boucle' })
    expect(updateSetting).toHaveBeenCalledWith('midi_mappings', '{"note:1:40":"boucle"}')
    debrancher()
  })

  it('débrancher coupe l’écoute', async () => {
    autoriserMidi()
    const toggleLoop = vi.fn()
    store.setState({
      toggleLoop,
      settings: {
        ...store.getState().settings,
        midi_mappings: '{"note:1:36":"boucle"}',
      },
    })
    const debrancher = store.getState().connectMidi()
    await respirer()

    debrancher()
    pedale.emettre(0x90, 36, 100)

    expect(toggleLoop).not.toHaveBeenCalled()
    expect(store.getState().midiEtat).toBe('inconnu')
  })
})
