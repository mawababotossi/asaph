/**
 * Tests du moteur audio, hors de tout store.
 *
 * Ce que le Lot 0 ne pouvait pas tester : la machine à états, l'annulation d'un
 * chargement, et la libération du graphe. Ils portent sur le cycle de vie des
 * objets Tone, jamais sur le son — le mock ne simule pas d'audio.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AudioEngine } from '../AudioEngine'
import { LoadAbortedError, stemUrl } from '../SongLoader'
import type { SongAssets, StemName, StemState } from '../types'
import * as Tone from '../../test/mocks/tone'
import type { MockParam } from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'

// Le moteur est typé contre le vrai Tone.js ; à l'exécution, l'alias de
// `vitest.config.ts` y substitue le mock.
const asParam = (param: unknown) => param as unknown as MockParam

const STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

const mixage = (patch: Partial<Record<StemName, Partial<StemState>>> = {}) =>
  Object.fromEntries(
    STEMS.map((name) => [
      name,
      { volume: 100, muted: false, solo: false, pan: 0, ...patch[name] },
    ]),
  ) as Record<StemName, StemState>

const chant = (id = 'song', duration: number | null = 200): SongAssets => ({
  id,
  stems: STEMS,
  duration,
})

let engine: AudioEngine

beforeEach(() => {
  Tone.resetToneMock()
  engine = new AudioEngine()
})

describe('machine à états', () => {
  it('part de idle et passe par loading avant ready', async () => {
    expect(engine.state).toBe('idle')

    Tone.setToneLoadMode('manual')
    const chargement = engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    expect(engine.state).toBe('loading')

    Tone.flushToneLoads()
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
    const second = engine.load(chant('rapide', 120), { stems: mixage(), masterVolume: 80 })

    Tone.flushToneLoads()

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

describe('URL des stems', () => {
  it('pointe la route servie par le backend', () => {
    expect(stemUrl('abc123', 'vocals')).toBe('/api/songs/abc123/stems/vocals.ogg')
  })
})
