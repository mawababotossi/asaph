/**
 * Tests de la bascule stem ↔ basse échantillonnée, du graphe jusqu'au moteur.
 *
 * Même invariant que la batterie, et c'est bien pour cela que ces tests
 * existent séparément : **un canal, deux sources**. La basse se branche sur le
 * `PanVol` de `bass`, pas sur un canal à elle. Le second instrument transcrit
 * est le moment de vérité de ce choix — s'il avait fallu toucher à `StemGraph`
 * pour l'ajouter, c'est que le premier avait été câblé de travers.
 *
 * Deux canaux vivent ici côte à côte, et le test le vérifie explicitement :
 * basculer la basse ne doit rien faire à la batterie, et réciproquement.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { makeBassTranscription, makeDrumsTranscription } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'
import type { MockNode, MockParam, Part } from '../../test/mocks/tone'
import { AudioEngine } from '../AudioEngine'
import { BassLine } from '../BassLine'
import { BASSE_PAR_DEFAUT, urlsDeLaBasse } from '../basses'
import { resetKitBuffers } from '../kitBuffers'
import { Transcription } from '../Transcription'
import { SILENCE_DB } from '../types'
import type { SongAssets, StemName, StemState } from '../types'

const asNode = (node: unknown) => node as unknown as MockNode
const asParam = (param: unknown) => param as unknown as MockParam

const STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

const mixage = () =>
  Object.fromEntries(
    STEMS.map((name) => [name, { volume: 100, muted: false, solo: false, pan: 0 }]),
  ) as Record<StemName, StemState>

const chant = (id = 'song', stems: StemName[] = STEMS): SongAssets => ({
  id,
  stems,
  duration: 200,
})

const ligne = () => BassLine.from(makeBassTranscription())!

type Evenement = { time: number; duration: number; midi: number; velocity: number }

/** La dernière séquence programmée, celle qui vaut. */
function partCourante(): Part<Evenement> {
  const parts = Tone.toneRegistry().instances<Part<Evenement>>('Part')
  return parts[parts.length - 1]
}

let engine: AudioEngine

beforeEach(() => {
  Tone.resetToneMock()
  resetKitBuffers()
  engine = new AudioEngine()
})

afterEach(() => {
  engine.unload()
})

/** Charge un chant et bascule sur la basse. Rend le succès de la bascule. */
async function basculerSurLaBasse(assets = chant()): Promise<boolean> {
  await engine.load(assets, { stems: mixage(), masterVolume: 80 })
  return engine.enableBass(ligne())
}

describe('un canal, deux sources', () => {
  it('branche la basse sur le canal du stem qu’elle remplace', async () => {
    await basculerSurLaBasse()

    const canal = engine.graph!.channel('bass')
    expect(asNode(engine.bassInstrument!.output).connections).toContain(canal)
  })

  it('ne crée aucun canal de mixage supplémentaire', async () => {
    await basculerSurLaBasse()

    expect(Tone.toneRegistry().alive('PanVol')).toBe(STEMS.length)
  })

  it('éteint le stem et allume la basse, sans coupure franche', async () => {
    await basculerSurLaBasse()

    const stem = asParam(engine.graph!.player('bass')!.volume)
    const basse = asParam(engine.bassInstrument!.output.volume)
    expect(stem.rampCalls.at(-1)).toEqual({ value: SILENCE_DB, duration: 0.025 })
    expect(basse.rampCalls.at(-1)).toEqual({ value: 0, duration: 0.025 })
    expect(engine.bassSource).toBe('kit')
  })

  it('rend la parole au stem sans démonter l’instrument', async () => {
    await basculerSurLaBasse()

    engine.disableBass()

    expect(engine.bassSource).toBe('audio')
    expect(engine.bassInstrument).not.toBeNull()
    expect(asParam(engine.graph!.player('bass')!.volume).value).toBe(0)
    expect(asParam(engine.bassInstrument!.output.volume).value).toBe(SILENCE_DB)
  })
})

describe('les deux canaux transcrits cohabitent', () => {
  it('bascule la basse sans toucher à la batterie', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    await engine.enableDrumKit(Transcription.fromDrums(makeDrumsTranscription())!)

    await engine.enableBass(ligne())

    expect(engine.drumSource).toBe('kit')
    expect(engine.bassSource).toBe('kit')
    // Toujours six tranches : deux sources de remplacement, aucun canal en plus.
    expect(Tone.toneRegistry().alive('PanVol')).toBe(STEMS.length)
  })

  it('éteindre la basse laisse la batterie sur le kit', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    await engine.enableDrumKit(Transcription.fromDrums(makeDrumsTranscription())!)
    await engine.enableBass(ligne())

    engine.disableBass()

    expect(engine.drumSource).toBe('kit')
    expect(engine.bassSource).toBe('audio')
  })
})

describe('ce qui empêche la bascule', () => {
  it('refuse quand aucun chant n’est chargé', async () => {
    expect(await engine.enableBass(ligne())).toBe(false)
    expect(engine.bassSource).toBe('audio')
  })

  it('refuse quand le chant n’a pas de canal basse', async () => {
    await engine.load(chant('sans-basse', ['vocals', 'drums', 'other']), {
      stems: mixage(),
      masterVolume: 80,
    })

    expect(await engine.enableBass(ligne())).toBe(false)
    expect(engine.bassSource).toBe('audio')
  })

  /**
   * Aucun échantillon ne se charge : mieux vaut le stem audio qu'un canal muet.
   *
   * Le kit de batterie peut se permettre de perdre une pièce — un kit sans
   * cymbale reste jouable. Une basse sans une seule prise n'est rien.
   */
  it('refuse quand aucun échantillon n’arrive', async () => {
    for (const url of urlsDeLaBasse(BASSE_PAR_DEFAUT)) Tone.failToneLoad(url)

    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    expect(await engine.enableBass(ligne())).toBe(false)
    expect(engine.bassSource).toBe('audio')
  })

  it('n’a aucun effet quand on éteint une basse qui n’existe pas', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    engine.disableBass()

    expect(engine.bassSource).toBe('audio')
    expect(engine.bassInstrument).toBeNull()
  })
})

describe('vitesse de lecture', () => {
  it('reprogramme les notes sur l’horloge du Transport', async () => {
    await basculerSurLaBasse()

    engine.setPlaybackRate(2)

    // Les instants sont divisés : à double vitesse, la note de 0,5 s du contenu
    // s'entend à 0,25 s sur l'horloge du Transport, qui, lui, n'a pas bougé.
    expect(partCourante().events.map((e) => e.time)).toEqual([
      0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75,
    ])
  })

  it('repart à vitesse normale au chant suivant', async () => {
    await basculerSurLaBasse()
    engine.setPlaybackRate(1.5)

    await basculerSurLaBasse(chant('autre'))

    expect(partCourante().events[1].time).toBe(0.5)
  })
})

describe('libération', () => {
  it('libère la basse avec le chant', async () => {
    await basculerSurLaBasse()
    const sortie = engine.bassInstrument!.output

    engine.unload()

    expect(asNode(sortie).disposed).toBe(true)
    expect(engine.bassInstrument).toBeNull()
  })
})
