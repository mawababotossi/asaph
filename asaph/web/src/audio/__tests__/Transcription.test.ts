/**
 * Tests de la batterie transcrite, côté modèle.
 *
 * Module pur : ces tests ne touchent ni Tone, ni le DOM, ni le réseau. Ils
 * protègent deux choses, et elles n'ont pas le même poids.
 *
 * La première est arithmétique : `withRate` divise, et rien d'autre du code ne
 * le fait. Une division en trop, ou au mauvais endroit, décalerait toute la
 * batterie d'un morceau sans qu'aucun test d'intégration ne s'en aperçoive —
 * il n'y a pas de « bonne » position absolue à vérifier, seulement une
 * cohérence avec les stems.
 *
 * La seconde est défensive : rien de ce qui arrive du serveur ne doit pouvoir
 * empêcher un chant de se charger. Une transcription illisible se comporte
 * comme une absence, exactement comme une grille rythmique illisible.
 */

import { describe, expect, it } from 'vitest'

import { makeDrumsTranscription } from '../../test/factories'
import type { TranscriptionPayload } from '../../types'
import { Transcription } from '../Transcription'

/** Raccourci : construire à partir d'un payload retouché. */
function batterie(overrides: Partial<TranscriptionPayload> = {}): Transcription | null {
  return Transcription.fromDrums(makeDrumsTranscription(overrides))
}

describe('lecture de ce que rend le serveur', () => {
  it('retrouve chaque frappe avec sa pièce et sa force', () => {
    const t = batterie()!

    expect(t.length).toBe(24)
    expect(t.hits[0]).toEqual({ time: 0, piece: 'kick', velocity: 104 })
    expect(t.confidence).toBe(0.83)
    expect(t.source).toBe('auto')
  })

  it('traduit les index de pièce en noms, dans l’ordre déclaré par la donnée', () => {
    // C'est la donnée qui porte ses propres noms de pièces, pas le client :
    // ajouter une pièce côté serveur ne doit rien casser ici.
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['ride', 'kick'], hits: [[0.5, 0, 90], [1.0, 1, 100]] },
      }),
    )!

    expect(t.hits.map((h) => h.piece)).toEqual(['ride', 'kick'])
  })

  it('rend les frappes triées, quel que soit l’ordre reçu', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[2, 0, 90], [0.5, 0, 90], [1, 0, 90]] },
      }),
    )!

    expect(t.hits.map((h) => h.time)).toEqual([0.5, 1, 2])
  })

  it('ne compte que les frappes de l’intervalle demandé', () => {
    const t = batterie()!

    // [0, 1[ à 120 BPM : une grosse caisse, une caisse claire, quatre croches.
    expect(t.countBetween(0, 1)).toBe(6)
  })
})

describe('ce qui ne doit jamais lever', () => {
  it('rend null sur une transcription absente', () => {
    expect(Transcription.fromDrums(null)).toBeNull()
    expect(Transcription.fromDrums(undefined)).toBeNull()
  })

  it('rend null sur une nature qui n’est pas la batterie', () => {
    expect(batterie({ kind: 'bass' })).toBeNull()
  })

  it('rend null sur des données de forme inattendue', () => {
    expect(batterie({ data: null })).toBeNull()
    expect(batterie({ data: {} })).toBeNull()
    expect(batterie({ data: { pieces: [], hits: [] } })).toBeNull()
    expect(batterie({ data: 'ceci n’est pas une batterie' })).toBeNull()
  })

  it('rend null quand plus aucune frappe n’est exploitable', () => {
    // Un kit sans frappe donnerait un canal muet — bien pire que le stem qu'on
    // remplace. Mieux vaut dire qu'il n'y a rien.
    expect(
      batterie({ data: { pieces: ['kick'], hits: [[0.5, 7, 90]] } }),
    ).toBeNull()
  })

  it('écarte les frappes malformées sans condamner les autres', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: {
          pieces: ['kick', 'snare'],
          hits: [
            [0.5, 0, 90],
            [1.0, 9, 90], // pièce inconnue
            [-1, 0, 90], // avant le début du chant
            [Number.NaN, 1, 90], // instant illisible
            [2.0, 1, 100],
          ],
        },
      }),
    )!

    expect(t.hits.map((h) => h.time)).toEqual([0.5, 2])
  })

  it('ramène les vélocités hors plage dans le domaine MIDI', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[0, 0, 0], [1, 0, 900], [2, 0, 63.6]] },
      }),
    )!

    expect(t.hits.map((h) => h.velocity)).toEqual([1, 127, 64])
  })
})

describe('homothétie de vitesse', () => {
  it('divise chaque instant par le taux de lecture', () => {
    // Les players avancent `rate` fois plus vite que le Transport : ce qui est
    // à 2 s dans le contenu s'entend à 1,82 s sur l'horloge, et c'est cette
    // horloge que le séquenceur vise.
    const t = batterie()!.withRate(1.1)

    expect(t.hits[0].time).toBeCloseTo(0, 9)
    expect(t.hits.find((h) => h.piece === 'snare')!.time).toBeCloseTo(0.5 / 1.1, 9)
  })

  it('ne touche ni aux pièces, ni aux forces, ni à la confiance', () => {
    const base = batterie()!
    const rapide = base.withRate(1.25)

    expect(rapide.hits.map((h) => h.piece)).toEqual(base.hits.map((h) => h.piece))
    expect(rapide.hits.map((h) => h.velocity)).toEqual(base.hits.map((h) => h.velocity))
    expect(rapide.confidence).toBe(base.confidence)
  })

  it('rend la même instance à vitesse normale ou absurde', () => {
    // Immuable, donc partageable : rien ne justifie de recopier trois mille
    // frappes pour ne rien changer.
    const base = batterie()!

    expect(base.withRate(1)).toBe(base)
    expect(base.withRate(0)).toBe(base)
    expect(base.withRate(-2)).toBe(base)
  })

  it('laisse l’original intact', () => {
    const base = batterie()!
    const avant = base.hits[0].time

    base.withRate(2)

    expect(base.hits[0].time).toBe(avant)
  })
})

describe('accesseurs', () => {
  it('énumère les pièces effectivement frappées', () => {
    // Cinq pièces déclarées, trois jouées : le kit n'a pas à monter de cymbale
    // pour un motif qui n'en contient pas.
    expect(batterie()!.pieces.sort()).toEqual(['hihat', 'kick', 'snare'])
  })

  it('annonce l’instant de la dernière frappe', () => {
    expect(batterie()!.lastHit).toBe(3.75)
  })
})

describe('édition', () => {
  it('ajoute une frappe et la range à sa place dans le temps', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90], [2, 0, 90]] } }),
    )!

    const apres = t.withHit({ time: 1, piece: 'kick', velocity: 100 })

    expect(apres.hits.map((h) => h.time)).toEqual([0, 1, 2])
    expect(apres.source).toBe('manual')
  })

  it('ajoute une pièce qui n’existait pas encore', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90]] } }),
    )!

    const apres = t.withHit({ time: 0.5, piece: 'cowbell', velocity: 90 })

    expect(apres.pieces).toContain('cowbell')
  })

  it('borne la vélocité d’une frappe ajoutée, comme à la lecture', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90]] } }),
    )!

    const apres = t.withHit({ time: 1, piece: 'kick', velocity: 900 })

    expect(apres.hits.find((h) => h.time === 1)!.velocity).toBe(127)
  })

  it('retire exactement la frappe passée, pas une autre qui lui ressemble', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[0, 0, 90], [0, 0, 90], [1, 0, 90]] },
      }),
    )!
    const [premiere] = t.hits

    const apres = t.withoutHit(premiere)

    expect(apres.length).toBe(2)
    expect(apres.hits).not.toContain(premiere)
  })

  it('déplace une frappe dans le temps sans toucher aux autres', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick', 'snare'], hits: [[0, 0, 90], [1, 1, 80]] } }),
    )!
    const frappe = t.hits.find((h) => h.piece === 'kick')!

    const apres = t.moved(frappe, 1.5)

    expect(apres.hits.map((h) => h.time)).toEqual([1, 1.5])
    expect(apres.hits.find((h) => h.piece === 'kick')!.velocity).toBe(90)
  })

  it('ne laisse jamais un déplacement passer avant le début du chant', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[1, 0, 90]] } }),
    )!

    const apres = t.moved(t.hits[0], -5)

    expect(apres.hits[0].time).toBe(0)
  })

  it('change la force d’une frappe sans la déplacer d’un millième', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[1.237, 0, 90]] } }),
    )!

    const apres = t.withVelocity(t.hits[0], 60)

    // L'instant est reconduit tel quel : adoucir une frappe ne doit surtout pas
    // la recaler sur la grille au passage — voir l'en-tête de la classe.
    expect(apres.hits).toEqual([{ time: 1.237, piece: 'kick', velocity: 60 }])
    expect(apres.source).toBe('manual')
  })

  it('borne la force ainsi changée, comme partout ailleurs', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90]] } }),
    )!

    expect(t.withVelocity(t.hits[0], 900).hits[0].velocity).toBe(127)
    expect(t.withVelocity(t.hits[0], -3).hits[0].velocity).toBe(1)
  })

  it('ne touche pas aux frappes voisines en changeant une force', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick', 'snare'], hits: [[0, 0, 90], [1, 1, 80]] },
      }),
    )!
    const kick = t.hits.find((h) => h.piece === 'kick')!

    const apres = t.withVelocity(kick, 40)

    expect(apres.hits.find((h) => h.piece === 'snare')!.velocity).toBe(80)
  })

  it('laisse l’original intact', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90]] } }),
    )!

    t.withHit({ time: 1, piece: 'kick', velocity: 100 })

    expect(t.length).toBe(1)
  })

  it('recopie une mesure dans une autre, proportionnellement', () => {
    // Une mesure source de 2 s recopiée dans une cible de 1 s : le motif se
    // resserre, il ne déborde pas. Un tempo qui respire ne donne pas deux
    // mesures de même longueur, et un décalage fixe ferait sortir la dernière
    // croche de la mesure.
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[0, 0, 90], [1, 0, 80], [10, 0, 70]] },
      }),
    )!

    const apres = t.withBarCopied([0, 2], [10, 11])

    expect(apres.hits.map((h) => [h.time, h.velocity])).toEqual([
      [0, 90], [1, 80], [10, 90], [10.5, 80],
    ])
    expect(apres.source).toBe('manual')
  })

  it('efface ce que la mesure cible contenait', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick', 'snare'], hits: [[0, 0, 90], [10, 1, 60], [10.5, 1, 60]] },
      }),
    )!

    const apres = t.withBarCopied([0, 2], [10, 12])

    // Rien de la caisse claire ne survit dans la cible : le collage remplace,
    // il ne superpose pas.
    expect(apres.hits.filter((h) => h.time >= 10).map((h) => h.piece)).toEqual(['kick'])
  })

  it('laisse la mesure source intacte', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90], [1, 0, 80]] } }),
    )!

    const apres = t.withBarCopied([0, 2], [10, 12])

    expect(apres.countBetween(0, 2)).toBe(2)
  })

  it('ne copie pas une mesure sur elle-même, ni sur une qui la recouvre', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 90]] } }),
    )!

    expect(t.withBarCopied([0, 2], [0, 2])).toBe(t)
    expect(t.withBarCopied([0, 2], [1, 3])).toBe(t)
  })

  it('range une frappe posée sur la borne dans la mesure suivante', () => {
    // Intervalles semi-ouverts partout, comme `countBetween` : sans cela, la
    // frappe de la barre de mesure se copierait deux fois.
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[2, 0, 90]] } }),
    )!

    expect(t.withBarCopied([0, 2], [10, 12]).countBetween(10, 12)).toBe(0)
  })

  it('sérialise vers la forme attendue par le serveur, index cohérents avec les pièces', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick', 'snare'], hits: [[0, 0, 90], [1, 1, 80]] } }),
    )!

    expect(t.toDrumsData()).toEqual({
      pieces: ['kick', 'snare'],
      hits: [[0, 0, 90], [1, 1, 80]],
    })
  })

  it('ne garde dans « pieces » que ce qui est encore frappé', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({ data: { pieces: ['kick', 'snare'], hits: [[0, 0, 90], [1, 1, 80]] } }),
    )!
    const snare = t.hits.find((h) => h.piece === 'snare')!

    const apres = t.withoutHit(snare)

    expect(apres.toDrumsData().pieces).toEqual(['kick'])
  })
})

/**
 * La confiance par frappe : ce que la détection croyait de chaque coup.
 *
 * Quatrième élément **optionnel** du tuple — seule la détection par sous-stems
 * le produit. Deux règles font tout l'intérêt de la chose : elle survit à
 * l'aller-retour serveur (sinon le premier enregistrement éteindrait les
 * liserés des frappes pas encore écoutées), et elle meurt au premier geste
 * humain (le doute d'une machine n'a pas de sens sur une décision prise).
 */
describe('confiance par frappe', () => {
  function avecDoute(): Transcription {
    return Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick', 'tom'], hits: [[0, 0, 100], [1, 1, 40, 0.2], [2, 0, 90, 0.9]] },
      }),
    )!
  }

  it('lit le quatrième élément quand il est là, rien quand il manque', () => {
    const t = avecDoute()

    expect(t.hits[0].confidence).toBeUndefined()
    expect(t.hits[1].confidence).toBe(0.2)
    expect(t.hits[2].confidence).toBe(0.9)
  })

  it('borne la confiance dans [0, 1] et ignore ce qui n’est pas un nombre', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: {
          pieces: ['kick'],
          hits: [[0, 0, 90, -1], [1, 0, 90, 7], [2, 0, 90, 'sûr' as unknown as number]],
        },
      }),
    )!

    expect(t.hits[0].confidence).toBe(0)
    expect(t.hits[1].confidence).toBe(1)
    expect(t.hits[2].confidence).toBeUndefined()
  })

  it('repart telle quelle dans la sérialisation, absente où elle l’était', () => {
    // Sans cet aller-retour, enregistrer une page corrigée éteindrait les
    // liserés de doute de toutes les pages qu'on n'a pas encore écoutées.
    expect(avecDoute().toDrumsData().hits).toEqual([
      [0, 0, 100],
      [1, 1, 40, 0.2],
      [2, 0, 90, 0.9],
    ])
  })

  it('meurt quand on dose la force à la main', () => {
    const t = avecDoute()

    const apres = t.withVelocity(t.hits[1], 80)

    const retouchee = apres.hits.find((h) => h.time === 1)!
    expect(retouchee.confidence).toBeUndefined()
    expect(retouchee.velocity).toBe(80)
  })

  it('meurt quand on déplace la frappe', () => {
    const t = avecDoute()

    const apres = t.moved(t.hits[1], 1.5)

    expect(apres.hits.find((h) => h.time === 1.5)!.confidence).toBeUndefined()
  })

  it('meurt sur les copies d’un collage, mais pas sur la mesure source', () => {
    const t = Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[0.5, 0, 90, 0.3]] },
      }),
    )!

    const apres = t.withBarCopied([0, 2], [2, 4])

    expect(apres.hits.find((h) => h.time === 0.5)!.confidence).toBe(0.3)
    expect(apres.hits.find((h) => h.time === 2.5)!.confidence).toBeUndefined()
  })

  it('survit à un changement de vitesse — ce n’est pas une correction', () => {
    const t = avecDoute().withRate(2)

    expect(t.hits[1].confidence).toBe(0.2)
  })
})
