/**
 * Tests du moteur de kit.
 *
 * Ils travaillent sur `KIT_SYNTHETISE` et non sur le kit par défaut, et c'est
 * délibéré : leurs nombres sont ceux de sa forme — deux nuances, notes 48 et
 * 60, seuils à 80 et 90 — et un test qui suivrait le kit du moment cesserait
 * de vérifier ce qu'il annonce le jour où l'on change de kit. Ce qui doit
 * valoir pour *tous* les kits, présents et à venir, vit dans `kits.test.ts`.
 *
 * Le double de Tone ne simule pas le son : il retient les objets créés, les
 * frappes demandées et leurs instants. C'est exactement ce qu'on peut vérifier
 * honnêtement ici — que la bonne pièce part au bon moment avec la bonne force,
 * et qu'on ne laisse aucun nœud derrière soi. Que le kit sonne juste ne se
 * juge qu'à l'oreille, et aucun test ne le remplacera.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { makeDrumsTranscription } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'
import type { Frappe, Part, Sampler } from '../../test/mocks/tone'
import { KitEngine } from '../KitEngine'
import { KIT_SYNTHETISE, couchePour, urlsDuKit } from '../kits'
import type { Kit } from '../kits'
import { resetKitBuffers } from '../kitBuffers'
import { Transcription } from '../Transcription'

beforeEach(() => {
  Tone.resetToneMock()
  resetKitBuffers()
})

const batterie = () => Transcription.fromDrums(makeDrumsTranscription())!

/**
 * Distingue un sampler d'aperçu de son homologue de lecture : le premier se
 * branche directement sur la destination (`previewOutput.toDestination()`),
 * le second sur `output`, qui reste flottant tant que rien ne l'attache — un
 * repère plus sûr que l'ordre de création depuis que le montage en crée deux
 * par pièce.
 */
function estUnApercu(sampler: Sampler): boolean {
  const cible = sampler.connections[0] as { connections: unknown[] } | undefined
  return cible?.connections.includes('destination') ?? false
}

/** Le sampler de lecture d'une pièce, retrouvé par l'ordre de montage du kit. */
function samplerDe(piece: string): Sampler {
  const rang = Object.keys(KIT_SYNTHETISE.pieces).indexOf(piece)
  return Tone.toneRegistry()
    .instances<Sampler>('Sampler')
    .filter((s) => !estUnApercu(s))[rang]
}

/** Le sampler d'aperçu d'une pièce — voir `estUnApercu`. */
function previewSamplerDe(piece: string): Sampler {
  const rang = Object.keys(KIT_SYNTHETISE.pieces).indexOf(piece)
  return Tone.toneRegistry().instances<Sampler>('Sampler').filter(estUnApercu)[rang]
}

function partCourante(): Part<{ time: number; piece: string; velocity: number }> {
  const parts = Tone.toneRegistry().instances<
    Part<{ time: number; piece: string; velocity: number }>
  >('Part')
  return parts[parts.length - 1]
}

describe('montage', () => {
  it('monte un sampler par pièce, et ne télécharge chaque échantillon qu’une fois', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    expect(kit.pieces.sort()).toEqual(['crash', 'hihat', 'kick', 'snare', 'tom'])
    expect(Tone.toneDownloads()).toBe(urlsDuKit(KIT_SYNTHETISE).length)
    expect(kit.missing).toEqual([])
  })

  it('remonte le kit sans redécoder les échantillons', async () => {
    // C'est ce qui rend l'aller-retour stem ↔ kit instantané : le cache
    // n'évince rien, un second montage ne coûte que des nœuds Tone.
    const premier = await KitEngine.monter(KIT_SYNTHETISE)
    premier.dispose()
    const telechargements = Tone.toneDownloads()

    await KitEngine.monter(KIT_SYNTHETISE)

    expect(Tone.toneDownloads()).toBe(telechargements)
  })

  it('donne à chaque pièce ses deux nuances', async () => {
    await KitEngine.monter(KIT_SYNTHETISE)

    expect(samplerDe('snare').notes).toEqual(['48', '60'])
  })

  it('corrige le niveau de chaque pièce', async () => {
    // Les échantillons sont normalisés à la même crête : sans correction, la
    // charleston sonnerait aussi fort que la grosse caisse.
    await KitEngine.monter(KIT_SYNTHETISE)

    expect(samplerDe('hihat').volume.value).toBe(KIT_SYNTHETISE.trim.hihat)
    expect(samplerDe('hihat').volume.value).toBeLessThan(samplerDe('kick').volume.value)
  })

  it('un échantillon manquant rend sa pièce muette sans emporter le kit', async () => {
    for (const url of KIT_SYNTHETISE.pieces.crash.map((c) => c.url)) {
      Tone.failToneLoad(url)
    }

    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    expect(kit.missing).toEqual(['crash'])
    expect(kit.pieces).not.toContain('crash')
    // Le reste joue : refuser tout le kit pour une cymbale absente rendrait la
    // bascule impossible là où elle serait presque parfaite.
    expect(kit.pieces.sort()).toEqual(['hihat', 'kick', 'snare', 'tom'])
  })

  it('une seule nuance perdue laisse la pièce jouable', async () => {
    Tone.failToneLoad(KIT_SYNTHETISE.pieces.snare[1].url)

    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    expect(kit.pieces).toContain('snare')
    expect(samplerDe('snare').notes).toEqual(['48'])
  })
})

describe('programmation', () => {
  it('programme une frappe par événement jouable', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.schedule(batterie())

    expect(kit.scheduled).toBe(24)
    expect(partCourante().startCalls).toEqual([[0]])
  })

  it('écarte les pièces que le kit ne sait pas jouer', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    const inconnue = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['cowbell', 'kick'], hits: [[0, 0, 90], [1, 1, 90]] },
      }),
    )

    kit.schedule(inconnue)

    // Une pièce inconnue est un silence, jamais un autre son : jouer un tom à
    // la place d'une cloche serait pire que ne rien jouer.
    expect(kit.scheduled).toBe(1)
  })

  it('remplace la programmation précédente au lieu de s’y ajouter', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.schedule(batterie())
    const premiere = partCourante()
    kit.schedule(batterie())

    expect(premiere.disposed).toBe(true)
    expect(Tone.toneRegistry().alive('Part')).toBe(1)
  })

  it('déprogrammer tout ne laisse aucune séquence vivante', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.schedule(batterie())

    kit.schedule(null)

    expect(kit.scheduled).toBe(0)
    expect(Tone.toneRegistry().alive('Part')).toBe(0)
  })
})

describe('frappe', () => {
  /** Joue la première seconde de la séquence et rend ce que chaque pièce a reçu. */
  async function jouerLaPremiereSeconde(): Promise<Map<string, Frappe[]>> {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.schedule(batterie())
    partCourante().jouerA(0, 1)

    return new Map(
      Object.keys(KIT_SYNTHETISE.pieces).map((piece) => [piece, samplerDe(piece).frappes]),
    )
  }

  it('frappe la bonne pièce au bon instant', async () => {
    const frappes = await jouerLaPremiereSeconde()

    expect(frappes.get('kick')!.map((f) => f.time)).toEqual([0])
    expect(frappes.get('snare')!.map((f) => f.time)).toEqual([0.5])
    expect(frappes.get('hihat')!.map((f) => f.time)).toEqual([0, 0.25, 0.5, 0.75])
    expect(frappes.get('crash')).toEqual([])
  })

  it('traduit la vélocité en gain', async () => {
    const frappes = await jouerLaPremiereSeconde()

    expect(frappes.get('kick')![0].velocity).toBeCloseTo(104 / 127, 6)
  })

  it('choisit la nuance sur la force de la frappe', async () => {
    // Une frappe forte est un autre échantillon, pas le même monté en volume :
    // sans cela, un morceau nuancé s'entendrait comme une boîte à rythmes.
    const frappes = await jouerLaPremiereSeconde()
    const doux = 440 * Math.pow(2, (48 - 69) / 12)
    const fort = 440 * Math.pow(2, (60 - 69) / 12)

    // Charleston à 70 et 48, sous le seuil de 80 : la couche douce.
    expect(frappes.get('hihat')!.map((f) => f.note as number)).toEqual([
      doux, doux, doux, doux,
    ])
    // Grosse caisse à 104, au-dessus du seuil de 90 : la couche forte.
    expect(frappes.get('kick')![0].note).toBeCloseTo(fort, 6)
  })

  it('transpose l’échantillon comme les stems quand la vitesse change', async () => {
    // Les stems audio changent de hauteur avec la vitesse, un échantillon
    // déclenché non : sans cette transposition, le kit resterait à sa hauteur
    // pendant que tout le reste descend.
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.setPlaybackRate(1.1)
    kit.schedule(batterie())

    partCourante().jouerA(0, 0.1)

    // La première grosse caisse est à 104, donc sur la couche forte (note 60).
    const attendue = 440 * Math.pow(2, (60 - 69) / 12) * 1.1
    expect(samplerDe('kick').frappes[0].note).toBeCloseTo(attendue, 6)
  })

  it('ignore une vitesse absurde plutôt que de muer le kit', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.setPlaybackRate(0)
    kit.schedule(batterie())

    partCourante().jouerA(0, 0.1)

    expect(samplerDe('kick').frappes[0].note).toBeCloseTo(
      440 * Math.pow(2, (60 - 69) / 12),
      6,
    )
  })
})

describe('coupure d’une pièce', () => {
  it('n’envoie plus rien au sampler de la pièce coupée, sans toucher aux autres', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.setPieceMuted('hihat', true)
    kit.schedule(batterie())
    partCourante().jouerA(0, 1)

    expect(samplerDe('hihat').frappes).toEqual([])
    expect(samplerDe('kick').frappes.map((f) => f.time)).toEqual([0])
    expect(samplerDe('snare').frappes.map((f) => f.time)).toEqual([0.5])
  })

  it('rétablit une pièce coupée', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.setPieceMuted('hihat', true)
    kit.setPieceMuted('hihat', false)
    kit.schedule(batterie())
    partCourante().jouerA(0, 1)

    expect(samplerDe('hihat').frappes.map((f) => f.time)).toEqual([0, 0.25, 0.5, 0.75])
  })

  it('expose les pièces coupées', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.setPieceMuted('hihat', true)
    expect(kit.muted).toEqual(new Set(['hihat']))

    kit.setPieceMuted('hihat', false)
    expect(kit.muted).toEqual(new Set())
  })
})

describe('aperçu au clic', () => {
  it('frappe la pièce sur l’instant, à la vélocité donnée', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.auditionner('kick', 104)

    expect(previewSamplerDe('kick').frappes).toHaveLength(1)
    expect(previewSamplerDe('kick').frappes[0].velocity).toBeCloseTo(104 / 127, 6)
  })

  it('ne passe jamais par le sampler de lecture, branché au canal `drums`', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.auditionner('kick', 104)

    expect(samplerDe('kick').frappes).toEqual([])
  })

  it('reste muet pour une pièce coupée', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.setPieceMuted('hihat', true)

    kit.auditionner('hihat', 100)

    expect(previewSamplerDe('hihat').frappes).toEqual([])
  })
})

describe('libération', () => {
  it('ne laisse aucun nœud vivant', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)
    kit.schedule(batterie())

    kit.dispose()

    expect(Tone.toneRegistry().alive('Sampler')).toBe(0)
    expect(Tone.toneRegistry().alive('Part')).toBe(0)
    expect(Tone.toneRegistry().alive('Volume')).toBe(0)
  })

  it('est idempotent, et sourd à ce qui vient après', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.dispose()
    kit.dispose()
    kit.schedule(batterie())

    expect(kit.scheduled).toBe(0)
    expect(Tone.toneRegistry().alive('Part')).toBe(0)
  })

  it('laisse les échantillons en cache, puisqu’ils resserviront', async () => {
    const kit = await KitEngine.monter(KIT_SYNTHETISE)

    kit.dispose()

    expect(Tone.toneRegistry().alive('ToneAudioBuffer')).toBe(
      urlsDuKit(KIT_SYNTHETISE).length,
    )
  })
})

describe('manifeste', () => {
  it('choisit la couche la plus forte dont le seuil est atteint', () => {
    expect(couchePour(KIT_SYNTHETISE, 'kick', 1)!.midi).toBe(48)
    expect(couchePour(KIT_SYNTHETISE, 'kick', 89)!.midi).toBe(48)
    expect(couchePour(KIT_SYNTHETISE, 'kick', 90)!.midi).toBe(60)
    expect(couchePour(KIT_SYNTHETISE, 'kick', 127)!.midi).toBe(60)
  })

  it('ne propose rien pour une pièce que le kit ignore', () => {
    expect(couchePour(KIT_SYNTHETISE, 'cowbell', 100)).toBeNull()
  })

})

describe('kit vide', () => {
  it('se monte sans lever et ne joue rien', async () => {
    const vide: Kit = { id: 'vide', name: 'Vide', credit: '', pieces: {}, trim: {} }

    const kit = await KitEngine.monter(vide)
    kit.schedule(batterie())

    expect(kit.pieces).toEqual([])
    expect(kit.scheduled).toBe(0)
  })
})
