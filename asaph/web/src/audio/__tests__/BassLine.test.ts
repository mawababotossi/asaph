/**
 * Tests de la basse transcrite, côté modèle.
 *
 * Module pur : ni Tone, ni DOM, ni réseau. Mêmes deux enjeux que
 * `Transcription`, avec une aggravation sur le premier.
 *
 * **L'arithmétique.** `withRate` divise les instants *et* les durées, et rien
 * d'autre du code ne le fait. Sur la batterie, une division fautive décalerait
 * les frappes ; ici elle ferait en plus tenir les notes trop longtemps ou trop
 * peu, ce qui transforme une ligne de croches en bouillie ou en staccato.
 *
 * **La défense.** Rien de ce qui arrive du serveur ne doit pouvoir empêcher un
 * chant de se charger. Une transcription illisible se comporte comme une
 * absence.
 */

import { describe, expect, it } from 'vitest'

import { makeBassTranscription } from '../../test/factories'
import type { TranscriptionPayload } from '../../types'
import { BassLine } from '../BassLine'

function basse(overrides: Partial<TranscriptionPayload> = {}): BassLine | null {
  return BassLine.from(makeBassTranscription(overrides))
}

describe('lecture de ce que rend le serveur', () => {
  it('retrouve chaque note avec sa durée, sa hauteur et sa force', () => {
    const b = basse()!

    expect(b.length).toBe(8)
    expect(b.notes[0]).toEqual({ time: 0, duration: 0.45, midi: 28, velocity: 100 })
    expect(b.confidence).toBe(0.71)
    expect(b.source).toBe('auto')
  })

  it('ordonne les notes même si le serveur ne l’a pas fait', () => {
    const b = basse({
      data: {
        notes: [
          [2, 0.4, 33, 90],
          [0, 0.4, 28, 90],
          [1, 0.4, 31, 90],
        ],
      },
    })!

    expect(b.notes.map((n) => n.time)).toEqual([0, 1, 2])
  })

  it('donne l’étendue jouée et le dernier instant', () => {
    const b = basse()!

    expect(b.range).toEqual({ low: 28, high: 33 })
    expect(b.lastNote).toBe(3.5)
  })

  it('compte les notes d’un intervalle, borne haute exclue', () => {
    const b = basse()!

    expect(b.countBetween(0, 2)).toBe(4)
    expect(b.countBetween(2, 2)).toBe(0)
  })

  it.each([
    { cas: 'une autre nature', payload: { kind: 'drums' as const } },
    { cas: 'des données absentes', payload: { data: null } },
    { cas: 'des données qui ne sont pas un objet', payload: { data: 'basse' } },
    { cas: 'aucune note', payload: { data: { notes: [] } } },
    { cas: 'des notes qui ne sont pas un tableau', payload: { data: { notes: 3 } } },
  ])('rend null pour $cas', ({ payload }) => {
    expect(basse(payload as Partial<TranscriptionPayload>)).toBeNull()
  })

  it('rend null plutôt que vide quand rien n’est exploitable', () => {
    expect(basse({ data: { notes: [[-1, 0.4, 28, 90]] } })).toBeNull()
  })

  /**
   * Les notes fautives sont écartées **une par une**.
   *
   * Sept cents notes justes valent mieux que rien parce que la sept cent unième
   * porte une hauteur hors de l'étendue MIDI.
   */
  it.each([
    { cas: 'trop courte', note: [1, 0.001, 30, 90] },
    { cas: 'de durée absente', note: [1, null, 30, 90] },
    { cas: 'd’instant négatif', note: [-1, 0.4, 30, 90] },
    { cas: 'hors de l’étendue MIDI', note: [1, 0.4, 200, 90] },
    { cas: 'de hauteur négative', note: [1, 0.4, -3, 90] },
    { cas: 'trop courte en tuple', note: [1, 0.4, 30] },
    { cas: 'qui n’est pas un tableau', note: { time: 1 } },
  ])('écarte une note $cas sans perdre les autres', ({ note }) => {
    const b = basse({ data: { notes: [[0, 0.4, 28, 90], note, [2, 0.4, 33, 90]] } })!

    expect(b.length).toBe(2)
    expect(b.notes.map((n) => n.midi)).toEqual([28, 33])
  })

  it('borne les vélocités dans la plage jouable', () => {
    const b = basse({
      data: {
        notes: [
          [0, 0.4, 28, 0],
          [1, 0.4, 31, 400],
        ],
      },
    })!

    expect(b.notes.map((n) => n.velocity)).toEqual([1, 127])
  })
})

describe('homothétie de vitesse', () => {
  it('divise les instants et les durées par le taux', () => {
    const b = basse()!.withRate(2)

    expect(b.notes[1].time).toBe(0.25)
    expect(b.notes[1].duration).toBe(0.225)
  })

  /**
   * La hauteur ne bouge pas ici, et c'est le point.
   *
   * Les stems audio se transposent avec la vitesse ; l'échantillon, non. C'est
   * au moteur de multiplier la fréquence demandée. Si cette classe transposait
   * *aussi*, la correction serait appliquée deux fois et la basse sonnerait
   * franchement faux — pas « un peu bizarre » comme sur une batterie.
   */
  it('ne touche pas à la hauteur', () => {
    const b = basse()!.withRate(1.3)

    expect(b.notes.map((n) => n.midi)).toEqual(basse()!.notes.map((n) => n.midi))
  })

  it('rend la même instance à vitesse normale ou absurde', () => {
    const b = basse()!

    expect(b.withRate(1)).toBe(b)
    expect(b.withRate(0)).toBe(b)
    expect(b.withRate(-2)).toBe(b)
  })

  it('ne modifie pas l’instance d’origine', () => {
    const b = basse()!
    b.withRate(2)

    expect(b.notes[1].time).toBe(0.5)
  })

  it('garde la confiance et la provenance', () => {
    const b = basse({ source: 'manual' })!.withRate(1.5)

    expect(b.confidence).toBe(0.71)
    expect(b.source).toBe('manual')
  })
})

describe('édition', () => {
  it('ajoute une note et la range à sa place dans le temps', () => {
    const b = BassLine.from(
      makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90], [2, 0.4, 28, 90]] } }),
    )!

    const apres = b.withNote({ time: 1, duration: 0.4, midi: 31, velocity: 100 })

    expect(apres.notes.map((n) => n.time)).toEqual([0, 1, 2])
    expect(apres.source).toBe('manual')
  })

  it('borne hauteur et vélocité d’une note ajoutée, comme à la lecture', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    const apres = b.withNote({ time: 1, duration: 0.4, midi: 200, velocity: 0 })

    const ajoutee = apres.notes.find((n) => n.time === 1)!
    expect(ajoutee.midi).toBe(127)
    expect(ajoutee.velocity).toBe(1)
  })

  it('impose la durée minimale plutôt qu’une note muette', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    const apres = b.withNote({ time: 1, duration: 0, midi: 28, velocity: 90 })

    expect(apres.notes.find((n) => n.time === 1)!.duration).toBeGreaterThan(0)
  })

  it('retire exactement la note passée, pas une autre qui lui ressemble', () => {
    const b = BassLine.from(
      makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90], [0, 0.4, 28, 90]] } }),
    )!
    const [premiere] = b.notes

    const apres = b.withoutNote(premiere)

    expect(apres.length).toBe(1)
    expect(apres.notes).not.toContain(premiere)
  })

  it('déplace une note en temps et en hauteur', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    const apres = b.moved(b.notes[0], 1.5, 33)

    expect(apres.notes[0].time).toBe(1.5)
    expect(apres.notes[0].midi).toBe(33)
    expect(apres.notes[0].duration).toBe(0.4)
  })

  it('change la force d’une note sans toucher à ce qui la définit', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[1.237, 0.4, 28, 90]] } }))!

    const apres = b.withVelocity(b.notes[0], 60)

    expect(apres.notes).toEqual([{ time: 1.237, duration: 0.4, midi: 28, velocity: 60 }])
    expect(apres.source).toBe('manual')
  })

  it('recopie une mesure en mettant aussi les durées à l’échelle', () => {
    // Une ronde recopiée dans une mesure deux fois plus courte reste une
    // ronde : elle ne devient pas une blanche suivie d'un silence.
    const b = BassLine.from(
      makeBassTranscription({ data: { notes: [[0, 2, 28, 90], [10, 0.5, 35, 70]] } }),
    )!

    const apres = b.withBarCopied([0, 2], [10, 11])

    expect(apres.notes).toEqual([
      { time: 0, duration: 2, midi: 28, velocity: 90 },
      { time: 10, duration: 1, midi: 28, velocity: 90 },
    ])
  })

  it('ne copie pas une mesure sur une qui la recouvre', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    expect(b.withBarCopied([0, 2], [1, 3])).toBe(b)
  })

  it('borne la force ainsi changée', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    expect(b.withVelocity(b.notes[0], 900).notes[0].velocity).toBe(127)
    expect(b.withVelocity(b.notes[0], -3).notes[0].velocity).toBe(1)
  })

  it('déplacer sans préciser de hauteur garde celle d’origine', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    const apres = b.moved(b.notes[0], 1.5)

    expect(apres.notes[0].midi).toBe(28)
  })

  it('ne laisse jamais un déplacement passer avant le début du chant', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[1, 0.4, 28, 90]] } }))!

    const apres = b.moved(b.notes[0], -5)

    expect(apres.notes[0].time).toBe(0)
  })

  it('laisse l’original intact', () => {
    const b = BassLine.from(makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90]] } }))!

    b.withNote({ time: 1, duration: 0.4, midi: 30, velocity: 90 })

    expect(b.length).toBe(1)
  })

  it('sérialise vers la forme attendue par le serveur', () => {
    const b = BassLine.from(
      makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90], [1, 0.5, 31, 80]] } }),
    )!

    expect(b.toBassData()).toEqual({
      notes: [[0, 0.4, 28, 90], [1, 0.5, 31, 80]],
    })
  })
})

/**
 * La confiance par note — cinquième élément optionnel, produit par la voie
 * crepe_notes seulement. Mêmes deux règles que côté batterie : elle survit à
 * l'aller-retour serveur, elle meurt au premier geste humain.
 */
describe('confiance par note', () => {
  function avecDoute(): BassLine {
    return BassLine.from(
      makeBassTranscription({
        data: { notes: [[0, 0.4, 28, 90], [1, 0.4, 31, 40, 0.15], [2, 0.4, 33, 80, 0.95]] },
      }),
    )!
  }

  it('lit le cinquième élément quand il est là, rien quand il manque', () => {
    const b = avecDoute()

    expect(b.notes[0].confidence).toBeUndefined()
    expect(b.notes[1].confidence).toBe(0.15)
    expect(b.notes[2].confidence).toBe(0.95)
  })

  it('borne la confiance dans [0, 1]', () => {
    const b = BassLine.from(
      makeBassTranscription({ data: { notes: [[0, 0.4, 28, 90, -2], [1, 0.4, 31, 90, 5]] } }),
    )!

    expect(b.notes[0].confidence).toBe(0)
    expect(b.notes[1].confidence).toBe(1)
  })

  it('repart telle quelle dans la sérialisation, absente où elle l’était', () => {
    expect(avecDoute().toBassData().notes).toEqual([
      [0, 0.4, 28, 90],
      [1, 0.4, 31, 40, 0.15],
      [2, 0.4, 33, 80, 0.95],
    ])
  })

  it('meurt quand on dose la force, quand on déplace, et sur les copies d’un collage', () => {
    const b = avecDoute()

    expect(b.withVelocity(b.notes[1], 70).notes[1].confidence).toBeUndefined()
    expect(b.moved(b.notes[1], 1.5).notes[1].confidence).toBeUndefined()

    const collee = b.withBarCopied([0, 3], [10, 13])
    expect(collee.notes.find((n) => n.time === 11)!.confidence).toBeUndefined()
    // La mesure source, elle, garde son doute : on n'a rien tranché chez elle.
    expect(collee.notes.find((n) => n.time === 1)!.confidence).toBe(0.15)
  })

  it('survit à un changement de vitesse — ce n’est pas une correction', () => {
    expect(avecDoute().withRate(2).notes[1].confidence).toBe(0.15)
  })
})
