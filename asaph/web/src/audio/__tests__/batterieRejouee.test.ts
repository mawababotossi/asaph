/**
 * Tests de la bascule stem ↔ kit, du graphe jusqu'au moteur.
 *
 * L'invariant que ces tests protègent est celui qui décide de tout le reste :
 * **un canal, deux sources**. Le kit se branche sur le `PanVol` de `drums`, pas
 * sur un canal à lui. Tant que c'est vrai, le fader, le panoramique, la
 * coupure et les presets d'ambiance continuent de fonctionner sans une
 * ligne de code en plus — et l'écran de scène ne gagne aucune commande. Le jour
 * où quelqu'un branchera le kit ailleurs, ce sont ces tests qui tomberont, et
 * pas le mixeur, six semaines plus tard, un dimanche matin.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { makeDrumsTranscription } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'
import type { MockNode, MockParam } from '../../test/mocks/tone'
import { AudioEngine } from '../AudioEngine'
import { resetKitBuffers } from '../kitBuffers'
import { Transcription } from '../Transcription'
import { SILENCE_DB } from '../types'
import type { SongAssets, StemName, StemState } from '../types'

const asNode = (node: unknown) => node as unknown as MockNode
const asParam = (param: unknown) => param as unknown as MockParam

const STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

const mixage = (patch: Partial<Record<StemName, Partial<StemState>>> = {}) =>
  Object.fromEntries(
    STEMS.map((name) => [
      name,
      { volume: 100, muted: false, pan: 0, ...patch[name] },
    ]),
  ) as Record<StemName, StemState>

const chant = (id = 'song', stems: StemName[] = STEMS): SongAssets => ({
  id,
  stems,
  duration: 200,
})

const batterie = () => Transcription.fromDrums(makeDrumsTranscription())!

let engine: AudioEngine

beforeEach(() => {
  Tone.resetToneMock()
  resetKitBuffers()
  engine = new AudioEngine()
})

afterEach(() => {
  engine.unload()
})

/** Charge un chant et bascule sur le kit. Rend le succès de la bascule. */
async function basculerSurLeKit(assets = chant()): Promise<boolean> {
  await engine.load(assets, { stems: mixage(), masterVolume: 80 })
  return engine.enableDrumKit(batterie())
}

describe('un canal, deux sources', () => {
  it('branche le kit sur le canal du stem qu’il remplace', async () => {
    await basculerSurLeKit()

    const canal = engine.graph!.channel('drums')
    expect(asNode(engine.drumKit!.output).connections).toContain(canal)
  })

  it('ne crée aucun canal de mixage supplémentaire', async () => {
    // Six tranches avant, six tranches après : c'est ce qui garde le mixeur,
    // le solo et les presets d'ambiance intacts.
    await basculerSurLeKit()

    expect(Tone.toneRegistry().alive('PanVol')).toBe(STEMS.length)
  })

  it('éteint le stem et allume le kit, sans coupure franche', async () => {
    await basculerSurLeKit()

    const stem = asParam(engine.graph!.player('drums')!.volume)
    const kit = asParam(engine.drumKit!.output.volume)
    // Une rampe de part et d'autre : déplacer le son d'une source à l'autre au
    // milieu d'une onde produirait un clic, et sur la sono d'une église un clic
    // passe par tous les haut-parleurs à la fois.
    expect(stem.rampCalls.at(-1)).toEqual({ value: SILENCE_DB, duration: 0.025 })
    expect(kit.rampCalls.at(-1)).toEqual({ value: 0, duration: 0.025 })
    expect(engine.drumSource).toBe('kit')
  })

  it('rend la parole au stem sans démonter le kit', async () => {
    // Le kit reste monté : la bascule doit être instantanée dans les deux sens,
    // c'est là tout son intérêt quand on compare les deux sons à l'oreille.
    await basculerSurLeKit()

    engine.disableDrumKit()

    expect(engine.drumSource).toBe('audio')
    expect(engine.drumKit).not.toBeNull()
    expect(asParam(engine.graph!.player('drums')!.volume).value).toBe(0)
    expect(asParam(engine.drumKit!.output.volume).value).toBe(SILENCE_DB)
  })

  it('naît muet : brancher ne doit jamais faire de bruit', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    const avant = Tone.toneRegistry().created('Volume')

    // On observe le niveau de départ à travers la rampe : le nœud est posé au
    // silence, puis monté par la bascule.
    await engine.enableDrumKit(batterie())

    expect(Tone.toneRegistry().created('Volume')).toBeGreaterThan(avant)
    expect(asParam(engine.drumKit!.output.volume).rampCalls[0].value).toBe(0)
  })
})

describe('ce qui empêche la bascule', () => {
  it('refuse quand aucun chant n’est chargé', async () => {
    expect(await engine.enableDrumKit(batterie())).toBe(false)
    expect(engine.drumSource).toBe('audio')
  })

  it('refuse quand le chant n’a pas de canal batterie', async () => {
    // Un chant importé en stems séparées peut très bien n'en avoir aucune.
    await engine.load(chant('sans-batterie', ['vocals', 'piano']), {
      stems: mixage(),
      masterVolume: 80,
    })

    expect(await engine.enableDrumKit(batterie())).toBe(false)
    expect(engine.drumSource).toBe('audio')
  })

  it('n’a aucun effet quand on éteint un kit qui n’existe pas', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    engine.disableDrumKit()

    expect(engine.drumSource).toBe('audio')
    expect(asParam(engine.graph!.player('drums')!.volume).rampCalls).toEqual([])
  })
})

describe('vitesse de lecture', () => {
  it('reprogramme les frappes sur l’horloge du Transport', async () => {
    await basculerSurLeKit()

    engine.setPlaybackRate(1.1)

    // Les players avancent 1,1 fois plus vite que le Transport : la caisse
    // claire du contenu, à 0,5 s, s'entend à 0,4545 s sur l'horloge.
    const parts = Tone.toneRegistry().instances<
      Tone.Part<{ time: number; piece: string }>
    >('Part')
    const active = parts.at(-1)!
    expect(active.events.find((e) => e.piece === 'snare')!.time).toBeCloseTo(0.5 / 1.1, 9)
  })

  it('ne laisse pas la séquence précédente derrière elle', async () => {
    await basculerSurLeKit()

    engine.setPlaybackRate(1.1)
    engine.setPlaybackRate(0.9)

    expect(Tone.toneRegistry().alive('Part')).toBe(1)
  })

  it('repart à vitesse normale au chant suivant', async () => {
    // Le graphe suivant naît à vitesse 1 : si le moteur croyait encore 1,1, il
    // programmerait les frappes du nouveau chant à l'échelle de l'ancien.
    await basculerSurLeKit()
    engine.setPlaybackRate(1.1)

    await engine.load(chant('autre'), { stems: mixage(), masterVolume: 80 })
    await engine.enableDrumKit(batterie())

    const parts = Tone.toneRegistry().instances<
      Tone.Part<{ time: number; piece: string }>
    >('Part')
    expect(parts.at(-1)!.events.find((e) => e.piece === 'snare')!.time).toBe(0.5)
  })
})

describe('presets d’ambiance', () => {
  it('baisse le kit, et non le stem déjà muet', async () => {
    // Sans cela, le mode prière ne baisserait rien pendant que le kit joue —
    // et le retour au mode normal ressusciterait le stem, qu'on entendrait par
    // dessus le kit.
    await basculerSurLeKit()

    engine.rampStem('drums', -12, 2)

    expect(asParam(engine.drumKit!.output.volume).rampCalls.at(-1)).toEqual({
      value: -12,
      duration: 2,
    })
    expect(asParam(engine.graph!.player('drums')!.volume).value).toBe(SILENCE_DB)
  })

  it('une bascule pendant le preset reprend son niveau, pas le plein', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })
    engine.rampStem('drums', -12, 2)

    await engine.enableDrumKit(batterie())

    expect(asParam(engine.drumKit!.output.volume).rampCalls.at(-1)!.value).toBe(-12)
  })
})

describe('écoute comparée', () => {
  /** Les panoramiques vivants de la comparaison, gauche puis droite. */
  const panners = () =>
    Tone.toneRegistry()
      .instances('Panner')
      .filter((p) => !p.disposed)

  it('panne le stem à gauche, le kit à droite, tous deux audibles', async () => {
    await basculerSurLeKit()

    engine.setDrumComparison(true)

    const canal = engine.graph!.channel('drums')
    const stem = engine.graph!.player('drums')!
    const kit = engine.drumKit!.output

    const [gauche, droite] = panners()
    expect(asParam(gauche.pan).value).toBe(-1)
    expect(asParam(droite.pan).value).toBe(1)
    expect(asNode(stem).connections).toContain(gauche)
    expect(asNode(kit).connections).toContain(droite)
    expect(gauche.connections).toContain(canal)
    expect(droite.connections).toContain(canal)
    // Les deux sources au niveau du canal : chaque oreille en reçoit une, et
    // c'est ce qui rend un raté audible en un seul passage.
    expect(asParam(stem.volume).rampCalls.at(-1)!.value).toBe(0)
    expect(asParam(kit.volume).rampCalls.at(-1)!.value).toBe(0)
  })

  it('en sortir rend le canal à sa source courante, sans panoramique', async () => {
    await basculerSurLeKit()
    engine.setDrumComparison(true)

    engine.setDrumComparison(false)

    const canal = engine.graph!.channel('drums')
    const stem = engine.graph!.player('drums')!
    expect(asNode(stem).connections).toContain(canal)
    expect(asNode(engine.drumKit!.output).connections).toContain(canal)
    // La source était le kit : le stem redevient muet, le kit garde la parole.
    expect(asParam(stem.volume).value).toBe(SILENCE_DB)
    expect(asParam(engine.drumKit!.output.volume).value).toBe(0)
    expect(Tone.toneRegistry().alive('Panner')).toBe(0)
  })

  it('revenir au stem défait la comparaison', async () => {
    await basculerSurLeKit()
    engine.setDrumComparison(true)

    engine.disableDrumKit()

    expect(Tone.toneRegistry().alive('Panner')).toBe(0)
    expect(asParam(engine.graph!.player('drums')!.volume).value).toBe(0)
    expect(asParam(engine.drumKit!.output.volume).value).toBe(SILENCE_DB)
  })

  it('reprogrammer le kit pendant la comparaison ne la défait pas', async () => {
    // Chaque retouche de l'éditeur repasse par enableDrumKit pour reprogrammer
    // les frappes : la comparaison doit y survivre, sinon corriger en écoutant
    // serait impossible — précisément ce que ce mode existe pour permettre.
    await basculerSurLeKit()
    engine.setDrumComparison(true)

    await engine.enableDrumKit(batterie())

    expect(engine.graph!.channelComparison('drums')).toBe(true)
    expect(Tone.toneRegistry().alive('Panner')).toBe(2)
  })

  it('un preset d’ambiance baisse les deux oreilles', async () => {
    await basculerSurLeKit()
    engine.setDrumComparison(true)

    engine.rampStem('drums', -12, 2)

    expect(asParam(engine.graph!.player('drums')!.volume).rampCalls.at(-1)!.value).toBe(-12)
    expect(asParam(engine.drumKit!.output.volume).rampCalls.at(-1)!.value).toBe(-12)
  })

  it('sans kit monté, il n’y a rien à comparer', async () => {
    await engine.load(chant(), { stems: mixage(), masterVolume: 80 })

    engine.setDrumComparison(true)

    expect(Tone.toneRegistry().alive('Panner')).toBe(0)
    expect(engine.graph!.channelComparison('drums')).toBe(false)
  })

  it('les panoramiques meurent avec le chant', async () => {
    await basculerSurLeKit()
    engine.setDrumComparison(true)

    engine.unload()

    expect(Tone.toneRegistry().alive('Panner')).toBe(0)
  })
})

describe('libération', () => {
  it('le kit meurt avec le chant', async () => {
    await basculerSurLeKit()

    engine.unload()

    expect(engine.drumKit).toBeNull()
    expect(Tone.toneRegistry().alive('Sampler')).toBe(0)
    expect(Tone.toneRegistry().alive('Part')).toBe(0)
  })

  it('mais pas les échantillons, qui resserviront au chant suivant', async () => {
    const duKit = (url: string) => url.startsWith('/kits/')
    await basculerSurLeKit()
    const telechargements = Tone.toneDownloads(duKit)

    engine.unload()
    await engine.load(chant('autre'), { stems: mixage(), masterVolume: 80 })
    await engine.enableDrumKit(batterie())

    expect(telechargements).toBeGreaterThan(0)
    expect(Tone.toneDownloads(duKit)).toBe(telechargements)
  })
})
