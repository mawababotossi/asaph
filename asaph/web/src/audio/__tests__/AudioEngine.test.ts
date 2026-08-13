/**
 * Tests du moteur audio, hors de tout store.
 *
 * Ce que le Lot 0 ne pouvait pas tester : la machine à états, l'annulation d'un
 * chargement, et la libération du graphe. Ils portent sur le cycle de vie des
 * objets Tone, jamais sur le son — le mock ne simule pas d'audio.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AudioEngine } from '../AudioEngine'
import { LoadAbortedError, preferredCodec, resetCodecNegocie, stemUrl } from '../SongLoader'
import type { SongAssets, StemName, StemState } from '../types'
import * as Tone from '../../test/mocks/tone'
import type { MockNode, MockParam } from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'
import { annoncerMemoire } from '../../test/setup'

// Le moteur est typé contre le vrai Tone.js ; à l'exécution, l'alias de
// `vitest.config.ts` y substitue le mock.
const asParam = (param: unknown) => param as unknown as MockParam
const asNode = (node: unknown) => node as unknown as MockNode

const STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

const mixage = (patch: Partial<Record<StemName, Partial<StemState>>> = {}) =>
  Object.fromEntries(
    STEMS.map((name) => [
      name,
      { volume: 100, muted: false, pan: 0, ...patch[name] },
    ]),
  ) as Record<StemName, StemState>

const chant = (id = 'song', duration: number | null = 200): SongAssets => ({
  id,
  stems: STEMS,
  duration,
})

/**
 * Attend que la vague tardive se soit branchée.
 *
 * Elle n'est jamais attendue par `load()` — c'est tout l'intérêt : le chant est
 * déclaré prêt sans elle. Les tests qui décrivent le graphe complet doivent
 * donc l'attendre explicitement.
 */
function attendreStemsTardifs(moteur: AudioEngine, timeoutMs = 1000): Promise<void> {
  if (moteur.pendingStems.length === 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const limite = setTimeout(() => {
      stop()
      reject(new Error('Les stems tardifs ne sont jamais arrivés'))
    }, timeoutMs)
    const stop = moteur.on('stemsattached', () => {
      if (moteur.pendingStems.length > 0) return
      clearTimeout(limite)
      stop()
      resolve()
    })
  })
}

/**
 * Laisse le chargeur atteindre la création du conteneur Tone.
 *
 * Depuis le cache disque du Lot 4, `loadStemSubset` interroge l'OPFS avant de
 * créer les `Players` : une micro-tâche s'intercale entre l'appel à `load()` et
 * l'existence du conteneur que `flushToneLoads()` doit débloquer.
 */
async function laisserCreerLesPlayers(fois = 5): Promise<void> {
  for (let i = 0; i < fois; i++) await Promise.resolve()
}

let engine: AudioEngine

beforeEach(() => {
  Tone.resetToneMock()
  engine = new AudioEngine()
})

// Les stems se décodent en série : une vague tardive laissée en vol survit
// désormais à la fin du test, et son conteneur naîtrait dans le registre du
// test suivant. `unload()` l'interrompt.
afterEach(() => {
  engine.unload()
})

describe('machine à états', () => {
  it('part de idle et passe par loading avant ready', async () => {
    expect(engine.state).toBe('idle')

    Tone.setToneLoadMode('manual')
    const chargement = engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    expect(engine.state).toBe('loading')

    await laisserCreerLesPlayers()
    await Tone.drainToneLoads()
    await chargement
    expect(engine.state).toBe('ready')
  })

  it('ignore start() tant qu’aucun chant n’est chargé', async () => {
    await engine.start()

    expect(engine.state).toBe('idle')
    expect(Tone.Transport.calls.start).toBe(0)
  })

  it('passe à playing puis paused', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    await engine.start()
    expect(engine.state).toBe('playing')

    engine.pause()
    expect(engine.state).toBe('paused')
  })

  it('revient à idle après unload()', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    engine.unload()

    expect(engine.state).toBe('idle')
    expect(engine.graph).toBeNull()
    expect(engine.duration).toBe(0)
  })
})

describe('load', () => {
  it('retient la durée du serveur quand elle existe', async () => {
    const { duration } = await engine.load(chant('a', 200), { stems: mixage(), masterVolume: 80 })
    expect(duration).toBe(200)
  })

  it('retombe sur le plus long stem quand le serveur ne dit rien', async () => {
    const { duration } = await engine.load(chant('a', null), { stems: mixage(), masterVolume: 80 })
    expect(duration).toBe(Tone.MOCK_STEM_DURATION)
  })

  it('applique le mixage initial au câblage, sans passer par une seconde écriture', async () => {
    await engine.load(chant(), {
      stems: mixage({ drums: { volume: 40, pan: -0.5 }, guitar: { muted: true } }),
      masterVolume: 55,
    })
    // `guitar` est coupé : il arrive dans la vague tardive.
    await attendreStemsTardifs(engine)

    const graphe = engine.graph!
    expect(graphe.channel('drums')!.pan.value).toBe(-0.5)
    expect(graphe.channel('drums')!.volume.value).toBeCloseTo(Tone.gainToDb(0.4), 5)
    expect(graphe.channel('guitar')!.mute).toBe(true)
    expect(Tone.Destination.volume.value).toBeCloseTo(Tone.gainToDb(0.55), 5)
  })

  it('laisse chaque stem traverser le panoramique en stéréo', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    // Sans cette correction, le `StereoPannerNode` de Tone replie (G + D) / 2
    // avant le panoramique : mesuré au OfflineAudioContext, 0,500 au lieu de
    // 0,707 de RMS sur des canaux identiques, et 0,000 sur des canaux opposés.
    for (const nom of STEMS) {
      const panner = (engine.graph!.channel(nom) as unknown as { _panner: Tone.PanVol['_panner'] })._panner
      expect(panner.channelCount, nom).toBe(2)
    }
  })

  it('ne laisse aucun nœud derrière lui quand le câblage échoue', async () => {
    const casse: SongAssets = { id: 'x', stems: [...STEMS, 'fantome' as StemName], duration: 100 }

    await expect(engine.load(casse, { stems: mixage(), masterVolume: 80 })).rejects.toThrow()

    expect(engine.state).toBe('idle')
    expect(engine.graph).toBeNull()
    expect(toneRegistry().alive('Players')).toBe(0)
    expect(toneRegistry().alive('Volume')).toBe(0)
  })

  it('annule le chargement précédent : le dernier appel gagne', async () => {
    Tone.setToneLoadMode('manual')

    const premier = engine.load(chant('lent'), { stems: mixage(), masterVolume: 80 })
    // Le premier conteneur doit exister avant d'être abandonné : sans cette
    // attente, le second `load()` l'annulerait avant sa création et le test ne
    // prouverait plus qu'il a bien été libéré.
    await laisserCreerLesPlayers()
    const second = engine.load(chant('rapide', 120), { stems: mixage(), masterVolume: 80 })
    await laisserCreerLesPlayers()

    await Tone.drainToneLoads()

    await expect(premier).rejects.toBeInstanceOf(LoadAbortedError)
    const { duration } = await second
    expect(duration).toBe(120)
    // Le conteneur abandonné a été libéré, pas seulement oublié.
    expect(toneRegistry().alive('Players')).toBe(1)
  })
})

describe('libération', () => {
  it('après dix chargements, un seul graphe est vivant', async () => {
    for (let i = 0; i < 10; i++) {
      await engine.load(chant(`song-${i}`), { stems: mixage(), masterVolume: 80 })
    }

    expect(toneRegistry().created('Players')).toBe(10)
    expect(toneRegistry().alive('Players')).toBe(1)
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
  })

  it('dispose() ne laisse rien vivant', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    engine.dispose()

    expect(toneRegistry().alive('Players')).toBe(0)
    expect(toneRegistry().alive('PanVol')).toBe(0)
    expect(toneRegistry().alive('Volume')).toBe(0)
  })

  it('dispose() est idempotent', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    engine.dispose()
    expect(() => engine.dispose()).not.toThrow()
  })
})

describe('chant décodé d’avance', () => {
  const options = () => ({ stems: mixage(), masterVolume: 80 })

  it('décode sans rien câbler ni toucher au Transport', async () => {
    await engine.load(chant('en-cours'), options())
    Tone.Transport.seconds = 42

    await engine.prepare(chant('apres'), options())

    expect(engine.preparedSongId).toBe('apres')
    // Le graphe courant est toujours seul câblé : un `PanVol` par stem, un
    // `Volume` de master. Le conteneur préparé n'est branché sur rien.
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
    expect(Tone.Transport.seconds).toBe(42)
  })

  it('la bascule prend la main sans retélécharger', async () => {
    await engine.load(chant('en-cours'), options())
    await engine.prepare(chant('apres'), options())
    const telecharges = Tone.toneDownloads()

    const resultat = await engine.swapTo(chant('apres'), options(), 30)

    expect(resultat).not.toBeNull()
    expect(Tone.toneDownloads()).toBe(telecharges)
    expect(Tone.Transport.seconds).toBe(30)
    expect(engine.preparedSongId).toBeNull()
  })

  it('la bascule ne laisse qu’un graphe vivant', async () => {
    await engine.load(chant('en-cours'), options())
    await engine.prepare(chant('apres'), options())

    await engine.swapTo(chant('apres'), options(), 0)

    expect(toneRegistry().alive('Players')).toBe(1)
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
  })

  it('la bascule rend null quand rien n’était préparé', async () => {
    await engine.load(chant('en-cours'), options())

    expect(await engine.swapTo(chant('apres'), options(), 0)).toBeNull()
    // Et le chant courant est intact : l'appelant peut encore charger l'autre.
    expect(engine.state).toBe('ready')
  })

  it('un chargement consomme le conteneur préparé du même chant', async () => {
    await engine.prepare(chant('apres'), options())
    const telecharges = Tone.toneDownloads()

    await engine.load(chant('apres'), { stems: mixage(), masterVolume: 80 })

    expect(Tone.toneDownloads()).toBe(telecharges)
    expect(engine.preparedSongId).toBeNull()
  })

  it('un chargement libère le conteneur préparé d’un autre chant', async () => {
    // Garder « au cas où » ferait cohabiter deux chants décodés dont un seul
    // sera joué : c'est ce cumul qui fait tomber l'onglet.
    await engine.prepare(chant('apres'), options())

    await engine.load(chant('ailleurs'), { stems: mixage(), masterVolume: 80 })

    expect(engine.preparedSongId).toBeNull()
    expect(toneRegistry().alive('Players')).toBe(1)
  })

  it('dispose() rend la mémoire du chant préparé', async () => {
    await engine.prepare(chant('apres'), options())

    engine.dispose()

    expect(engine.preparedSongId).toBeNull()
    expect(toneRegistry().alive('Players')).toBe(0)
  })
})

describe('transport', () => {
  beforeEach(async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
  })

  it('la pause ne suspend le Transport qu’après le fondu', () => {
    vi.useFakeTimers()
    try {
      engine.pause(1)

      expect(asParam(engine.graph!.master.volume).rampCalls.at(-1)).toEqual({
        value: -60,
        duration: 1,
      })
      expect(Tone.Transport.calls.pause).toBe(0)

      vi.advanceTimersByTime(1000)
      expect(Tone.Transport.calls.pause).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reprendre avant la fin du fondu annule la mise en pause', async () => {
    vi.useFakeTimers()
    try {
      engine.pause(1)
      vi.advanceTimersByTime(500)
      await engine.start()
      vi.advanceTimersByTime(1000)

      // La minuterie de pause a été désarmée : le Transport n'a jamais été suspendu.
      expect(Tone.Transport.calls.pause).toBe(0)
      expect(Tone.Transport.state).toBe('started')
    } finally {
      vi.useRealTimers()
    }
  })

  it('un fondu d’entrée part du silence', async () => {
    await engine.start(3)

    const rampes = asParam(engine.graph!.master.volume).rampCalls
    expect(rampes.at(-1)).toEqual({ value: 0, duration: 3 })
  })

  it('définit une région de boucle sans l’activer', () => {
    engine.setLoopPoints(10, 20)

    expect(Tone.Transport.loopStart).toBe(10)
    expect(Tone.Transport.loopEnd).toBe(20)
    expect(Tone.Transport.loop).toBe(false)

    engine.setLooping(true)
    expect(Tone.Transport.loop).toBe(true)
  })
})

/**
 * Le raccord de 25 ms, mesuré sur ce qu'on peut mesurer.
 *
 * Le critère du plan — « pas de discontinuité > 0,1 en amplitude sur un rendu
 * `OfflineAudioContext` » — n'est pas atteignable ici : jsdom n'a pas de Web
 * Audio, et le mock Tone ne produit aucun échantillon (c'est un choix assumé,
 * expliqué en tête de `mocks/tone.ts`). Ce qui est vérifié à la place, c'est la
 * **propriété qui rend le clic impossible** : la tête de lecture ne bouge
 * jamais avant que le master ne soit descendu au silence. Le rendu hors ligne
 * reste à faire sur navigateur réel.
 */
describe('raccord au saut', () => {
  beforeEach(async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
  })

  it('ferme le son, déplace la tête de lecture, puis rouvre', async () => {
    await engine.start()
    vi.useFakeTimers()
    try {
      const rampes = asParam(engine.graph!.master.volume).rampCalls
      const avant = rampes.length

      engine.jumpTo(48)

      // Rien n'a bougé : seul le fondu de sortie est parti.
      expect(rampes.slice(avant)).toEqual([{ value: -60, duration: 0.025 }])
      expect(Tone.Transport.seconds).toBe(0)

      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(48)
      expect(rampes.at(-1)).toEqual({ value: 0, duration: 0.025 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('saute sans fondu à l’arrêt : il n’y a rien à raccorder', () => {
    const avant = asParam(engine.graph!.master.volume).rampCalls.length

    engine.jumpTo(48)

    expect(Tone.Transport.seconds).toBe(48)
    expect(asParam(engine.graph!.master.volume).rampCalls).toHaveLength(avant)
  })

  it('ne rouvre pas le son sur un chant qu’on vient de quitter', async () => {
    await engine.start()
    vi.useFakeTimers()
    try {
      const master = asParam(engine.graph!.master.volume)
      engine.jumpTo(48)
      engine.unload()
      vi.advanceTimersByTime(25)

      expect(master.rampCalls.at(-1)).toEqual({ value: -60, duration: 0.025 })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('saut armé', () => {
  beforeEach(async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    await engine.start()
  })

  it('programme le déplacement pour qu’il tombe sur l’instant visé', () => {
    engine.armJump(48, 12)

    // Le fondu part 25 ms avant l'échéance : c'est le déplacement lui-même,
    // et non le début du fondu, qui doit tomber sur le temps fort.
    expect(Tone.Transport.scheduled).toHaveLength(1)
    expect(Tone.Transport.scheduled[0].time).toBeCloseTo(11.975, 6)
    expect(engine.armedJump).toEqual({ target: 48, at: 12 })
  })

  it('ne programme jamais avant le début du chant', () => {
    engine.armJump(48, 0.01)

    expect(Tone.Transport.scheduled[0].time).toBe(0)
  })

  it('saute et prévient quand l’échéance arrive', () => {
    vi.useFakeTimers()
    try {
      const prevenu = vi.fn()
      engine.armJump(48, 12, prevenu)

      Tone.Transport.scheduled[0].callback()
      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(48)
      expect(prevenu).toHaveBeenCalledOnce()
      expect(engine.armedJump).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('le dernier saut armé remplace le précédent', () => {
    engine.armJump(48, 12)
    engine.armJump(96, 16)

    expect(Tone.Transport.scheduled).toHaveLength(1)
    expect(engine.armedJump).toEqual({ target: 96, at: 16 })
  })

  it('cancelJump désarme et n’est pas rejouable', () => {
    engine.armJump(48, 12)
    engine.cancelJump()
    engine.cancelJump()

    expect(Tone.Transport.scheduled).toHaveLength(0)
    expect(engine.armedJump).toBeNull()
  })

  it('la pause désarme le saut', () => {
    engine.armJump(48, 12)
    engine.pause(0.1)

    expect(engine.armedJump).toBeNull()
    expect(Tone.Transport.scheduled).toHaveLength(0)
  })

  it('changer de chant désarme le saut', async () => {
    engine.armJump(48, 12)
    await engine.load(chant('autre'), { stems: mixage(), masterVolume: 80 })

    expect(engine.armedJump).toBeNull()
  })
})

describe('évènements', () => {
  it('émet ready avec la durée retenue', async () => {
    const recu: number[] = []
    engine.on('ready', ({ duration }) => recu.push(duration))

    await engine.load(chant('a', 180), { stems: mixage(), masterVolume: 80 })

    expect(recu).toEqual([180])
  })

  it('émet la position au démarrage', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    const recu: number[] = []
    engine.on('time', (t) => recu.push(t))

    Tone.Transport.seconds = 42
    await engine.start()

    expect(recu[0]).toBe(42)
  })

  it('un désabonnement coupe la réception', async () => {
    const recu: number[] = []
    const stop = engine.on('loadprogress', (r) => recu.push(r))
    stop()

    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    expect(recu).toEqual([])
  })
})

describe('chargement par priorité', () => {
  it('déclare le chant prêt sans attendre les stems coupés', async () => {
    const resultat = await engine.load(chant(), {
      stems: mixage({ vocals: { muted: true }, guitar: { muted: true } }),
      masterVolume: 80,
    })

    expect(resultat.stems).toEqual(['drums', 'bass', 'piano', 'other'])
    expect(resultat.pending).toEqual(['vocals', 'guitar'])
    expect(engine.state).toBe('ready')
    // Un seul conteneur pour l'instant : la seconde vague n'est pas arrivée.
    expect(engine.graph!.stems).toEqual(['drums', 'bass', 'piano', 'other'])
  })

  it('branche les stems coupés en cours de route, sans toucher aux premiers', async () => {
    await engine.load(chant(), { stems: mixage({ vocals: { muted: true } }), masterVolume: 80 })
    const premierCanal = engine.graph!.channel('drums')

    const branches: StemName[][] = []
    engine.on('stemsattached', (arrives) => branches.push(arrives))
    await attendreStemsTardifs(engine)

    expect(branches).toEqual([['vocals']])
    expect(engine.pendingStems).toEqual([])
    expect(engine.graph!.player('vocals')).not.toBeNull()
    expect(engine.graph!.channel('vocals')!.mute).toBe(true)
    // Le canal de la première vague est le même objet : rien n'a été recâblé.
    expect(engine.graph!.channel('drums')).toBe(premierCanal)
  })

  it('arrime les stems tardifs au Transport, comme les premiers', async () => {
    await engine.load(chant(), { stems: mixage({ vocals: { muted: true } }), masterVolume: 80 })
    await attendreStemsTardifs(engine)

    // `sync().start(0)` : même horloge que les stems de la première vague,
    // c'est ce qui interdit toute dérive au branchement à chaud.
    const tardif = asNode(engine.graph!.player('vocals'))
    const premier = asNode(engine.graph!.player('drums'))
    expect(tardif.startCalls).toEqual(premier.startCalls)
    expect(tardif.startCalls).toEqual([[0]])
  })

  it('charge tout d’un coup quand aucun stem n’est audible', async () => {
    const tousCoupes = mixage(
      Object.fromEntries(STEMS.map((name) => [name, { muted: true }])) as Parameters<
        typeof mixage
      >[0],
    )

    const resultat = await engine.load(chant(), { stems: tousCoupes, masterVolume: 80 })

    // Sans ce repli, `ready` porterait sur un graphe vide : un chant « prêt »
    // et définitivement muet.
    expect(resultat.stems).toEqual(STEMS)
    expect(resultat.pending).toEqual([])
  })

  it('sur une machine à l’étroit, laisse dormir les stems coupés', async () => {
    // Un stem décodé pèse ~190 Mo pour un chant de neuf minutes, et celui-là
    // est coupé : personne ne l'entend. Le décoder d'office, c'est ce qui fait
    // tomber l'onglet en plein culte.
    annoncerMemoire(4)

    const resultat = await engine.load(chant(), {
      stems: mixage({ vocals: { muted: true } }),
      masterVolume: 80,
    })
    await new Promise((r) => setTimeout(r, 20))

    expect(resultat.pending).toEqual(['vocals'])
    expect(engine.pendingStems).toEqual(['vocals'])
    // Un seul conteneur : celui de la première vague.
    expect(toneRegistry().created('Players')).toBe(1)
  })

  it('va chercher le stem coupé au moment où on le réclame', async () => {
    annoncerMemoire(4)
    await engine.load(chant(), {
      stems: mixage({ vocals: { muted: true } }),
      masterVolume: 80,
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(engine.pendingStems).toEqual(['vocals'])

    engine.demanderStems(['vocals'])
    await attendreStemsTardifs(engine)

    expect(engine.pendingStems).toEqual([])
    expect(engine.graph!.player('vocals')).not.toBeNull()
  })

  it('ne redemande pas un stem déjà parti le chercher', async () => {
    annoncerMemoire(4)
    await engine.load(chant(), {
      stems: mixage({ vocals: { muted: true } }),
      masterVolume: 80,
    })
    await new Promise((r) => setTimeout(r, 20))

    engine.demanderStems(['vocals'])
    engine.demanderStems(['vocals'])
    await attendreStemsTardifs(engine)

    // Deux conteneurs au lieu d'un, ce serait deux fois le décodage — et le
    // second, sans canal à occuper, se ferait libérer aussitôt.
    expect(toneRegistry().created('Players')).toBe(2)
  })

  it('ignore une demande portant sur un stem déjà branché', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    engine.demanderStems(['drums'])
    await new Promise((r) => setTimeout(r, 20))

    expect(toneRegistry().created('Players')).toBe(1)
  })

  it('respecte une liste de priorité explicite', async () => {
    const resultat = await engine.load(chant(), {
      stems: mixage(),
      masterVolume: 80,
      priority: ['piano', 'bass'],
    })

    expect(resultat.stems).toEqual(['piano', 'bass'])
    expect(resultat.pending).toEqual(['vocals', 'drums', 'guitar', 'other'])
  })

  it('ignore une priorité étrangère au chant plutôt que de tout retarder', async () => {
    const resultat = await engine.load(
      { id: 'court', stems: ['drums', 'bass'], duration: 100 },
      { stems: mixage(), masterVolume: 80, priority: ['piano'] },
    )

    expect(resultat.stems).toEqual(['drums', 'bass'])
    expect(resultat.pending).toEqual([])
  })

  it('abandonne la vague tardive d’un chant qu’on a quitté, sans rien laisser derrière', async () => {
    Tone.setToneLoadMode('manual')
    const premier = engine.load(chant('a'), {
      stems: mixage({ vocals: { muted: true } }),
      masterVolume: 80,
    })
    await laisserCreerLesPlayers()
    // Seulement la première vague : la tardive doit rester en vol.
    await Tone.drainToneLoads(5)
    await premier

    // Le chant change alors que la vague tardive de « a » est encore en vol.
    await laisserCreerLesPlayers()
    const second = engine.load(chant('b'), { stems: mixage(), masterVolume: 80 })
    await laisserCreerLesPlayers()
    await Tone.drainToneLoads()
    await second
    Tone.setToneLoadMode('auto')
    await new Promise((r) => setTimeout(r, 20))

    expect(engine.graph!.stems).toEqual(STEMS)
    // Deux conteneurs seulement — la première vague de « a » et celle de « b ».
    // Depuis que les stems se décodent un par un, l'annulation est vue entre
    // deux d'entre eux : la vague tardive de « a » s'arrête en chemin, sans
    // décoder le reste ni construire le conteneur qu'il aurait fallu libérer.
    expect(toneRegistry().created('Players')).toBe(2)
    expect(toneRegistry().alive('Players')).toBe(1)
  })
})

describe('URL des stems', () => {
  /** Substitue une réponse de `canPlayType` le temps d'un test. */
  const simulerCanPlayType = (reponse: string) => {
    resetCodecNegocie()
    const espion = vi
      .spyOn(HTMLMediaElement.prototype, 'canPlayType')
      .mockReturnValue(reponse as CanPlayTypeResult)
    return () => {
      espion.mockRestore()
      resetCodecNegocie()
    }
  }

  it('demande l\'Opus quand le navigateur le lit', () => {
    const restaurer = simulerCanPlayType('probably')
    expect(stemUrl('abc123', 'vocals')).toBe('/api/songs/abc123/stems/vocals.opus')
    restaurer()
  })

  it('se replie sur le Vorbis quand l\'Opus n\'est pas lisible', () => {
    const restaurer = simulerCanPlayType('')
    expect(stemUrl('abc123', 'vocals')).toBe('/api/songs/abc123/stems/vocals.ogg')
    restaurer()
  })

  it('ne sonde le navigateur qu\'une fois par session', () => {
    resetCodecNegocie()
    const espion = vi
      .spyOn(HTMLMediaElement.prototype, 'canPlayType')
      .mockReturnValue('probably' as CanPlayTypeResult)

    stemUrl('a', 'vocals')
    stemUrl('b', 'drums')
    preferredCodec()

    expect(espion).toHaveBeenCalledTimes(1)
    espion.mockRestore()
    resetCodecNegocie()
  })
})
