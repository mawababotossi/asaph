/**
 * Tests du pad en mode fichier.
 *
 * L'enjeu de ces tests est une seule décision, prise à chaque changement de
 * tonalité : **glisser sur le fichier courant, ou enchaîner vers un autre ?**
 *
 * Elle n'existait pas avant : le pad fichier était un `Player` en boucle, donc
 * la seule réponse possible était le fondu enchaîné. Depuis que la lecture est
 * granulaire, une petite transposition peut se jouer en modulant, ce qui sonne
 * comme un clavier qui monte d'un ton plutôt que comme une nappe qu'on
 * remplace par une autre. Les tests ci-dessous fixent la frontière entre les
 * deux, et vérifient qu'un pack incomplet reste jouable dans les douze
 * tonalités.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import { resetPadBuffers } from '../../audio/padBuffers'
import { makeSong } from '../../test/factories'
import type { AppSettings, PadFile } from '../../types'
import * as Tone from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

const PACK = 'pack-1'

const fichier = (note: string): PadFile => ({
  id: `f-${note}`,
  filename: `${note}.mp3`,
  filepath: `/data/${note}.mp3`,
  pack_id: PACK,
  note,
  created_at: '2026-01-01T00:00:00Z',
})

/** Le pack complet, tel qu'on l'obtient en important les douze tonalités. */
const DOUZE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map(fichier)

const reglages = (source: string): Partial<AppSettings> => ({
  pad_source: source,
  crossfade_duration: 3,
  pad_fade_in_speed: 0,
  pad_fade_out_speed: 0,
})

const couches = () => toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')

/** Les couches vivantes, c'est-à-dire celles qu'on entend réellement. */
const couchesVivantes = () => couches().filter((c) => !c.disposed)

/**
 * Laisse se dérouler la chaîne de promesses qui mène du buffer chargé au
 * démarrage des couches — cache, pad granulaire, moteur. Compter les tours à
 * la main figerait un détail d'implémentation.
 */
const rendreLaMain = async (): Promise<void> => {
  for (let tour = 0; tour < 12; tour += 1) await Promise.resolve()
}

/**
 * Laisse le mock livrer les fichiers en attente. Il les délivre par
 * `setTimeout`, donc une simple frontière `await` — qui n'épuise que les
 * microtâches — ne suffit pas à les voir arriver.
 */
const laisserArriverLesFichiers = async (): Promise<void> => {
  await new Promise((resoudre) => setTimeout(resoudre, 0))
  await rendreLaMain()
}

/**
 * Téléchargements de pads seulement : charger un chant en déclenche d'autres,
 * pour ses stems, qui n'ont rien à dire sur le cache des nappes.
 */
const telechargementsDePads = () => Tone.toneDownloads((url) => url.includes('/pad-files/'))

/** Un chant dans une tonalité donnée, pour les changements de chant. */
const chant = (id: string, key: string) => makeSong({ id, key })

const monter = (fichiers: PadFile[], source = PACK) => {
  store.setState({
    padFiles: fichiers,
    settings: reglages(source) as AppSettings,
  })
}

beforeEach(() => {
  Tone.resetToneMock()
  // Le cache des pads décodés est un module, pas un membre du store : il faut
  // le vider explicitement pour qu'un test ne joue pas le fichier d'un autre.
  resetPadBuffers()
  store = createRootStore()
})

describe('démarrage', () => {
  it('choisit le fichier de la tonalité du chant et ne transpose pas', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'E' })

    await store.getState().startPad(0)

    expect(store.getState().padActiveFileId).toBe('f-E')
    expect(couchesVivantes()[0].detune).toBe(0)
    expect(couchesVivantes().every((c) => c.url?.includes('f-E'))).toBe(true)
  })

  it('un pack d’un seul fichier couvre quand même la tonalité demandée', async () => {
    // C'est le cas qui n'était pas jouable avant : sans le fichier de la
    // bonne tonalité, le pad sonnait faux ou ne sonnait pas.
    monter([fichier('C')])
    store.setState({ currentSongKey: 'D' })

    await store.getState().startPad(0)

    expect(store.getState().padActiveFileId).toBe('f-C')
    expect(couchesVivantes()[0].detune).toBe(200)
  })

  it('transpose par le plus court chemin', async () => {
    monter([fichier('C')])
    store.setState({ currentSongKey: 'B' })

    await store.getState().startPad(0)

    // Si depuis Do : un demi-ton vers le bas, pas onze vers le haut.
    expect(couchesVivantes()[0].detune).toBe(-100)
  })

  it('la tonalité manquante du pack est reconstruite depuis la voisine', async () => {
    // Le pack public le plus propre (Pixabay / Arisen_Worship) n'a pas de La :
    // il se joue quand même, en transposant le Sib d'un demi-ton.
    monter(DOUZE.filter((f) => f.note !== 'A'))
    store.setState({ currentSongKey: 'A' })

    await store.getState().startPad(0)

    const detune = couchesVivantes()[0].detune
    expect(Math.abs(detune)).toBe(100)
  })

  it('sans fichier dans le pack, le pad s’active sans lever', async () => {
    monter([], 'pack-vide')

    await expect(store.getState().startPad(0)).resolves.toBeUndefined()
    expect(store.getState().padEnabled).toBe(true)
    expect(couches()).toHaveLength(0)
  })
})

describe('entrée immédiate', () => {
  it('démarre sur un pad déjà décodé plutôt que d’attendre le bon fichier', async () => {
    // Décoder onze minutes de MP3 coûte cinq secondes de calcul. Les attendre,
    // c'est cinq secondes de silence à l'instant où l'on vient de cliquer.
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)
    await laisserArriverLesFichiers()
    await store.getState().stopPad()

    // Le pad en Do est décodé ; on demande maintenant du Fa#, six demi-tons
    // plus loin — le pire cas possible, et le seul fichier utilisable tout de
    // suite reste celui en Do.
    Tone.setToneLoadMode('manual')
    store.setState({ currentSongKey: 'F#' })
    await store.getState().startPad(0)

    expect(store.getState().padActiveFileId).toBe('f-C')
    // Des couches vivantes, donc du son, sans qu'aucun fichier soit arrivé.
    expect(couchesVivantes().length).toBeGreaterThan(0)
    expect(couchesVivantes().every((c) => c.url?.includes('f-C'))).toBe(true)
    // Et à la bonne hauteur : la transposition fait le travail du fichier.
    expect(Math.abs(couchesVivantes()[0].detune)).toBe(600)
  })

  it('rejoint le fichier de la bonne tonalité une fois qu’il est décodé', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)
    await laisserArriverLesFichiers()
    await store.getState().stopPad()

    store.setState({ currentSongKey: 'F#' })
    await store.getState().startPad(0)
    expect(store.getState().padActiveFileId).toBe('f-C')

    // Le fichier en Fa# finit d'arriver : le timbre se corrige de lui-même, par
    // fondu enchaîné, sans que personne ait attendu.
    await laisserArriverLesFichiers()

    expect(store.getState().padActiveFileId).toBe('f-F#')
    expect(couchesVivantes().some((c) => c.url?.includes('f-F#'))).toBe(true)
  })

  it('ne rejoint rien si la tonalité a changé pendant le décodage', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)
    await laisserArriverLesFichiers()
    await store.getState().stopPad()

    Tone.setToneLoadMode('manual')
    store.setState({ currentSongKey: 'F#' })
    await store.getState().startPad(0)

    // Cinq secondes de décodage, c'est le temps de changer encore d'avis.
    store.getState().setPadKey('A')
    const actifApresChangement = store.getState().padActiveFileId

    Tone.flushToneLoads()
    await rendreLaMain()

    // C'est la décision la plus récente qui l'emporte, pas le rattrapage parti
    // avant elle.
    expect(store.getState().padActiveFileId).toBe(actifApresChangement)
  })
})

describe('changement de tonalité', () => {
  it('module en glissant tant que l’écart reste petit', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    const avant = couchesVivantes()
    store.getState().setPadKey('D')

    // Le fichier ne change pas : c'est la nappe elle-même qui monte d'un ton.
    expect(store.getState().padActiveFileId).toBe('f-C')
    expect(couchesVivantes()).toEqual(avant)
    expect(avant.every((c) => !c.disposed)).toBe(true)
  })

  it('enchaîne vers un autre fichier au-delà de deux tons', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    store.getState().setPadKey('G')

    // Do vers Sol fait sept demi-tons : trop pour le granulaire, on reprend le
    // fichier enregistré en Sol.
    expect(store.getState().padActiveFileId).toBe('f-G')
    expect(couchesVivantes().some((c) => c.url?.includes('f-G'))).toBe(true)
    // Le fichier sortant reste vivant le temps de s'éteindre : c'est ce qui
    // évite le trou au milieu de l'enchaînement.
    expect(couchesVivantes().some((c) => c.url?.includes('f-C'))).toBe(true)
  })

  it('le glissando arrive bien à la tonalité visée', async () => {
    vi.useFakeTimers()
    try {
      monter(DOUZE)
      store.setState({ currentSongKey: 'C' })
      await store.getState().startPad(0)

      store.getState().setPadKey('D')
      vi.advanceTimersByTime(3500)

      expect(couchesVivantes()[0].detune).toBe(200)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('revenir en AUTO ramène le pad sur la tonalité du chant', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    store.getState().setPadKey('D')
    store.getState().setPadKey(null)

    expect(store.getState().padActiveFileId).toBe('f-C')
  })

  it('le pad éteint ignore les changements de tonalité', () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })

    store.getState().setPadKey('G')

    expect(couches()).toHaveLength(0)
  })
})

describe('changement de chant', () => {
  it('suit la tonalité du nouveau chant en mode AUTO', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    // Le mode fichier ne suivait pas : la nappe restait dans l'ancienne
    // tonalité jusqu'à ce qu'on touche la grille des clés à la main.
    store.getState().syncPadToSongKey('F')

    expect(store.getState().padActiveFileId).toBe('f-F')
  })

  it('module en glissant si le chant suivant est proche', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    store.getState().syncPadToSongKey('D')

    expect(store.getState().padActiveFileId).toBe('f-C')
    expect(couchesVivantes().every((c) => c.url?.includes('f-C'))).toBe(true)
  })

  it('ne s’arrête pas pour laisser la place au chant suivant', async () => {
    // Le pad était coupé net au chargement du chant suivant, puis relancé de
    // zéro : le fichier était retéléchargé et redécodé, et la nappe qui devait
    // couvrir le passage claquait au lieu de le couvrir.
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    const avant = couchesVivantes()
    expect(avant.length).toBeGreaterThan(0)

    await store.getState().loadSong(chant('chant-2', 'D'))

    expect(store.getState().padEnabled).toBe(true)
    // Les mêmes couches, toujours vivantes : rien n'a été reconstruit.
    expect(couchesVivantes()).toEqual(avant)
  })

  it('remonte le pad qu’on avait effacé derrière les stems', async () => {
    // Le pad s'efface dès qu'on lance la lecture. Changer de chant pendant
    // cette descente lui demandait de couvrir le passage alors qu'il glissait
    // au silence : allumé dans l'interface, muet dans la salle.
    monter(DOUZE)
    // Sans lecture automatique : le pad se remet légitimement à s'effacer dès
    // que les stems repartent, et c'est son niveau *au moment de la bascule*
    // qui est en cause ici.
    store.setState({ currentSongKey: 'C', padVolume: 80, autoplay: false })
    await store.getState().startPad(0)

    const sortie = () => toneRegistry().instances('Volume').filter((v) => !v.disposed)[0]
    const nominal = sortie().volume.value

    store.getState().fadeOutPad(4, () => false)
    expect(sortie().volume.value).toBeLessThan(nominal)

    // Tonalité proche : le recalage glisse et ne touche pas au niveau, donc
    // c'est bien le rappel de niveau qui doit le rattraper.
    await store.getState().loadSong(chant('chant-2', 'D'))

    expect(sortie().volume.value).toBe(nominal)
  })

  it('ne redécode pas un pad déjà entendu en changeant de chant', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    // Do vers Sol : trop loin pour glisser, on enchaîne vers le fichier en Sol.
    await store.getState().loadSong(chant('chant-2', 'G'))
    const apresPremierPassage = telechargementsDePads()

    // Et retour, comme un set qui alterne deux tonalités.
    await store.getState().loadSong(chant('chant-3', 'C'))

    expect(store.getState().padActiveFileId).toBe('f-C')
    expect(telechargementsDePads()).toBe(apresPremierPassage)
  })

  it('la nappe qui couvre la transition entre dans la tonalité du chant suivant', async () => {
    // Elle entrait dans celle du chant qui venait de finir, puis se recalait au
    // chargement du suivant : la transition changeait de tonalité en cours de
    // route, à l'endroit précis où l'on comptait sur elle pour tenir la salle.
    monter(DOUZE)
    store.setState({
      songs: [chant('chant-1', 'C'), chant('chant-2', 'G')],
      currentSongId: 'chant-1',
      currentSongKey: 'C',
      duration: 195,
    })
    Tone.Transport.seconds = 195

    store.getState()._updateTime()
    await rendreLaMain()

    expect(store.getState().padActiveFileId).toBe('f-G')
  })

  it('sans chant d’après, la transition reste dans la tonalité courante', async () => {
    monter(DOUZE)
    store.setState({
      songs: [chant('chant-1', 'C')],
      currentSongId: 'chant-1',
      currentSongKey: 'C',
      duration: 195,
    })
    Tone.Transport.seconds = 195

    store.getState()._updateTime()
    await rendreLaMain()

    expect(store.getState().padActiveFileId).toBe('f-C')
  })

  it('ne suit pas quand la tonalité a été verrouillée à la main', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)
    store.getState().setPadKey('G')

    store.getState().syncPadToSongKey('F')

    expect(store.getState().padActiveFileId).toBe('f-G')
  })
})

describe('texture', () => {
  it('changer de preset remonte les couches sans couper le son', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    const avant = couchesVivantes().length
    store.getState().setPadPreset('strings')

    expect(store.getState().padPreset).toBe('strings')
    expect(couchesVivantes().length).toBeGreaterThan(avant)
  })

  it('le preset ne touche à rien quand le pad est éteint', () => {
    monter(DOUZE)

    store.getState().setPadPreset('bright')

    expect(store.getState().padPreset).toBe('bright')
    expect(couches()).toHaveLength(0)
  })
})

describe('pad continu', () => {
  /** Le nœud de sortie du pad, celui dont le niveau se règle. */
  const sortie = () => toneRegistry().instances('Volume').filter((v) => !v.disposed)[0]

  const monterAvecLecture = async (continu: boolean) => {
    monter(DOUZE)
    store.setState({
      currentSongKey: 'C',
      padVolume: 80,
      autoplay: true,
      settings: { ...reglages(PACK), pad_continuous: continu } as AppSettings,
    })
    await store.getState().startPad(0)
    return sortie().volume.value
  }

  it('la lecture efface le pad ordinaire', async () => {
    // Le comportement d'origine, gardé sous les yeux : c'est de lui que le pad
    // continu se distingue, et le distinguer n'a de sens que s'il existe.
    const nominal = await monterAvecLecture(false)

    await store.getState().loadSong(chant('chant-2', 'D'))

    expect(sortie().volume.value).toBeLessThan(nominal)
  })

  it('la lecture ne touche pas au pad continu', async () => {
    const nominal = await monterAvecLecture(true)

    await store.getState().loadSong(chant('chant-2', 'D'))

    expect(store.getState().padEnabled).toBe(true)
    expect(sortie().volume.value).toBe(nominal)
  })

  it('le pad continu suit la tonalité de chaque chant', async () => {
    await monterAvecLecture(true)

    // Ré est à un ton : le pad module sur le fichier courant.
    await store.getState().loadSong(chant('chant-2', 'D'))
    expect(store.getState().padActiveFileId).toBe('f-C')

    // Sol est trop loin : il enchaîne vers le fichier enregistré en Sol.
    await store.getState().loadSong(chant('chant-3', 'G'))
    await laisserArriverLesFichiers()
    expect(store.getState().padActiveFileId).toBe('f-G')
    expect(store.getState().padEnabled).toBe(true)
  })

  it('seul le bouton du pad arrête le pad continu', async () => {
    await monterAvecLecture(true)
    await store.getState().loadSong(chant('chant-2', 'D'))

    store.getState().togglePad()

    expect(store.getState().padEnabled).toBe(false)
  })

  it('la pause remonte le pad que la lecture avait effacé', async () => {
    // Le garde-fou de `fadeOutPad` annule la destruction quand la lecture s'est
    // arrêtée entre-temps, mais pas la rampe déjà lancée : sans ce rappel, la
    // nappe restait allumée dans l'interface et muette dans la salle.
    monter(DOUZE)
    store.setState({ currentSongKey: 'C', padVolume: 80, autoplay: false })
    await store.getState().startPad(0)
    const nominal = sortie().volume.value

    store.getState().fadeOutPad(4, () => store.getState().isPlaying)
    expect(sortie().volume.value).toBeLessThan(nominal)

    store.setState({ isPlaying: true, isReady: true })
    await store.getState().togglePlay()

    expect(store.getState().isPlaying).toBe(false)
    expect(sortie().volume.value).toBe(nominal)
  })
})

describe('libération', () => {
  it('stopPad() ne laisse aucune couche vivante', async () => {
    monter(DOUZE)
    store.setState({ currentSongKey: 'C' })
    await store.getState().startPad(0)

    await store.getState().stopPad()

    expect(toneRegistry().alive('GrainPlayer')).toBe(0)
    expect(toneRegistry().alive('Gain')).toBe(0)
  })

  it('un enchaînement suivi d’un arrêt ne laisse ni nœud ni horloge', async () => {
    vi.useFakeTimers()
    // Chargement manuel : sinon les minuteries du mock qui simulent l'arrivée
    // des buffers se compteraient avec celle du fondu.
    Tone.setToneLoadMode('manual')
    try {
      monter(DOUZE)
      store.setState({ currentSongKey: 'C' })
      await store.getState().startPad(0)

      store.getState().setPadKey('G')
      // Le fondu attend le nouveau fichier pour éteindre l'ancien : tant que
      // le mock ne l'a pas livré, aucune horloge d'extinction n'est armée.
      expect(vi.getTimerCount()).toBe(0)

      Tone.flushToneLoads()
      await rendreLaMain()
      expect(vi.getTimerCount()).toBe(1)

      await store.getState().stopPad()

      expect(toneRegistry().alive('GrainPlayer')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
