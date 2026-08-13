/**
 * Tests du moteur de basse.
 *
 * Le double de Tone ne simule pas le son : il retient les notes demandées, leur
 * hauteur, leur durée et leur instant. C'est exactement ce qu'on peut vérifier
 * honnêtement ici. Que la basse sonne juste ne se juge qu'à l'oreille.
 *
 * Deux vérifications portent tout le reste, et elles n'existent pas côté kit :
 *
 * **La note a une fin.** `triggerAttackRelease` et non `triggerAttack` — sans
 * quoi une ligne de croches deviendrait une bouillie de notes tenues, chaque
 * corde sonnant ses quatre secondes d'échantillon par-dessus la suivante.
 *
 * **La hauteur suit la vitesse de lecture.** Les stems audio se transposent
 * quand on ralentit ; un échantillon déclenché, non. Sur une batterie l'écart
 * s'entend à peine ; ici il produit une fausse note contre le reste de la
 * bande. C'est le seul endroit du code qui applique cette correction.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { makeBassTranscription } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'
import type { Filter, Part, Sampler } from '../../test/mocks/tone'
import { ATTAQUE, AVANCE, BassEngine, COUPURE_HZ, DUREE_AUDITION, RELACHE } from '../BassEngine'
import { BassLine } from '../BassLine'
import { BASSE_FINGER, urlsDeLaBasse } from '../basses'
import { resetKitBuffers } from '../kitBuffers'

beforeEach(() => {
  Tone.resetToneMock()
  resetKitBuffers()
})

const ligne = () => BassLine.from(makeBassTranscription())!

/**
 * Vrai pour un nœud dont la chaîne rejoint la destination — donc pour
 * `previewSampler`/`previewFiltre`, branchés sur `previewOutput.toDestination()`,
 * et faux pour leurs homologues de lecture, dont `output` reste flottant tant
 * que rien ne l'attache au canal `bass`. Un repère plus sûr que l'ordre de
 * création depuis que le montage crée deux voix par instrument.
 */
function meneALaDestination(noeud: { connections: unknown[] }, profondeur = 5): boolean {
  if (profondeur === 0) return false
  return noeud.connections.some((suivant) => {
    if (suivant === 'destination') return true
    if (typeof suivant !== 'object' || suivant === null || !('connections' in suivant)) return false
    return meneALaDestination(suivant as { connections: unknown[] }, profondeur - 1)
  })
}

function sampler(): Sampler {
  return Tone.toneRegistry()
    .instances<Sampler>('Sampler')
    .filter((s) => !meneALaDestination(s))[0]
}

function previewSampler(): Sampler {
  // `.filter(meneALaDestination)` passerait l'index d'`Array.filter` en second
  // argument, écrasant `profondeur` — d'où l'arrow explicite à un seul argument.
  return Tone.toneRegistry()
    .instances<Sampler>('Sampler')
    .filter((s) => meneALaDestination(s))[0]
}

type Evenement = { time: number; duration: number; midi: number; velocity: number }

function partCourante(): Part<Evenement> {
  const parts = Tone.toneRegistry().instances<Part<Evenement>>('Part')
  return parts[parts.length - 1]
}

/** Fréquence attendue d'une note MIDI, pour comparer sans réécrire la formule. */
function hz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

describe('montage', () => {
  it('monte un seul sampler de lecture, avec une prise par demi-ton', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)

    // Un second sampler existe pour l'aperçu au clic — voir `meneALaDestination`.
    expect(Tone.toneRegistry().instances<Sampler>('Sampler')).toHaveLength(2)
    expect(sampler().notes).toEqual(BASSE_FINGER.notes.map((n) => String(n.midi)))
    expect(moteur.playable).toBe(true)
    expect(moteur.missing).toEqual([])
  })

  /**
   * L'enveloppe étouffée, demandée à l'écoute : « le début de la note ne
   * devrait pas être perceptible ».
   *
   * Le double ne fabrique pas de son, donc ce test ne prouve pas qu'on
   * n'entend rien — cela ne se juge qu'à l'oreille. Il prouve la seule chose
   * qu'il puisse prouver honnêtement : que l'enveloppe est bien demandée, et
   * qu'elle n'est pas restée au défaut de Tone (attaque nulle, extinction de
   * 100 ms, courbe exponentielle), lequel donne exactement le pincement franc
   * qu'on cherche à supprimer.
   */
  it('demande une montée progressive plutôt qu’un pincement', async () => {
    await BassEngine.monter(BASSE_FINGER)

    expect(sampler().enveloppe).toEqual({
      attack: ATTAQUE,
      release: RELACHE,
      curve: 'linear',
    })
    expect(ATTAQUE).toBeGreaterThan(0.02)
  })

  it('voile le haut du spectre entre le sampler et la sortie', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)

    // Un second filtre existe pour l'aperçu au clic, avec le même réglage.
    const filtres = Tone.toneRegistry().instances<Filter>('Filter')
    expect(filtres).toHaveLength(2)
    for (const filtre of filtres) {
      expect(filtre.reglages).toMatchObject({
        type: 'lowpass',
        frequency: COUPURE_HZ,
      })
    }
    expect(moteur.playable).toBe(true)
  })

  it('ne télécharge chaque échantillon qu’une fois', async () => {
    await BassEngine.monter(BASSE_FINGER)
    await BassEngine.monter(BASSE_FINGER)

    expect(Tone.toneDownloads()).toBe(urlsDeLaBasse(BASSE_FINGER).length)
  })

  it('applique le trim de l’instrument au sampler', async () => {
    await BassEngine.monter({ ...BASSE_FINGER, trim: -4 })

    expect(sampler().volume.value).toBe(-4)
  })

  /**
   * Une prise manquante n'empêche pas de jouer : le sampler transpose
   * simplement davantage, ce qui est son métier. Tout perdre, en revanche, doit
   * se dire — l'appelant refusera la bascule au lieu d'installer un canal muet.
   */
  it('reste jouable s’il manque une prise, et le signale', async () => {
    const manquante = BASSE_FINGER.notes[3].url
    Tone.failToneLoad(manquante)

    const moteur = await BassEngine.monter(BASSE_FINGER)

    expect(moteur.playable).toBe(true)
    expect(moteur.missing).toEqual([manquante])
    expect(sampler().notes).toHaveLength(BASSE_FINGER.notes.length - 1)
  })

  it('n’est pas jouable quand aucune prise n’arrive', async () => {
    for (const url of urlsDeLaBasse(BASSE_FINGER)) Tone.failToneLoad(url)

    const moteur = await BassEngine.monter(BASSE_FINGER)

    expect(moteur.playable).toBe(false)
    expect(Tone.toneRegistry().instances<Sampler>('Sampler')).toHaveLength(0)
  })
})

describe('programmation', () => {
  it('programme une note par événement, dans l’ordre', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())

    expect(moteur.scheduled).toBe(8)
    expect(partCourante().events.map((e) => e.time)).toEqual([
      0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5,
    ])
  })

  it('remplace la programmation précédente au lieu de l’empiler', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())
    const premiere = partCourante()

    moteur.schedule(ligne())

    expect(premiere.disposed).toBe(true)
    expect(moteur.scheduled).toBe(8)
  })

  it('déprogramme tout quand on ne lui donne plus rien', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())
    moteur.schedule(null)

    expect(moteur.scheduled).toBe(0)
  })
})

describe('jeu', () => {
  it('joue la note à sa hauteur, avec sa durée et sa force', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())

    partCourante().jouerA(0, 0.1)

    expect(sampler().frappes).toEqual([
      { note: hz(28), duration: 0.45 + AVANCE, time: 0, velocity: 100 / 127 },
    ])
  })

  /**
   * La correction de vitesse, et le fait qu'elle ne s'applique qu'à la hauteur.
   *
   * La ligne reçue est déjà dans le temps du Transport — c'est `withRate` qui
   * l'y a mise. Remultiplier la durée ici reviendrait à diviser deux fois.
   */
  it('transpose la hauteur avec la vitesse, sans retoucher la durée', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.setPlaybackRate(1.25)
    moteur.schedule(ligne().withRate(1.25))

    partCourante().jouerA(0, 0.1)

    const [jouee] = sampler().frappes
    expect(jouee.note).toBeCloseTo(hz(28) * 1.25, 6)
    expect(jouee.duration).toBeCloseTo(0.45 / 1.25 + AVANCE, 6)
  })

  /**
   * Le risque que l'attaque douce fait courir, et sa correction.
   *
   * Une montée de 45 ms place l'instant *perçu* 22 ms après le départ de
   * l'échantillon. Sans avance, toute la basse jouerait ce retard-là — c'est
   * précisément le défaut que le recalage sur les attaques, côté transcription,
   * corrige à seize millisecondes près. Il serait absurde de le réintroduire
   * ici pour un réglage de timbre.
   *
   * La durée s'allonge d'autant : avancer le départ sans allonger raccourcirait
   * la note, et une note plus courte que prévu rouvre le défaut « saccadé ».
   */
  it('avance le départ pour que l’instant perçu reste celui de la note', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())

    // La deuxième croche, à 0,5 s : la première est calée à zéro et ne peut pas
    // reculer, ce qui masquerait justement ce qu'on vérifie.
    partCourante().jouerA(0.5, 0.6)

    const [jouee] = sampler().frappes
    expect(jouee.time).toBeCloseTo(0.5 - AVANCE, 6)
    expect(jouee.duration).toBeCloseTo(0.45 + AVANCE, 6)
  })

  it('ne programme jamais une note avant le début du contexte audio', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())

    partCourante().jouerA(0, 0.1)

    expect(sampler().frappes[0].time).toBe(0)
  })

  it('ignore une vitesse absurde plutôt que de faire taire la basse', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.setPlaybackRate(0)
    moteur.schedule(ligne())

    partCourante().jouerA(0, 0.1)

    expect(sampler().frappes[0].note).toBeCloseTo(hz(28), 6)
  })
})

describe('aperçu au clic', () => {
  it('joue la note sur l’instant, avec une durée fixe et hors grille', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)

    moteur.auditionner(28, 100)

    expect(previewSampler().frappes).toEqual([
      { note: hz(28), duration: DUREE_AUDITION, time: 0, velocity: 100 / 127 },
    ])
  })

  it('ne passe jamais par le sampler de lecture, branché au canal `bass`', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)

    moteur.auditionner(28, 100)

    expect(sampler().frappes).toEqual([])
  })

  it('reste muette sans sampler jouable', async () => {
    for (const url of urlsDeLaBasse(BASSE_FINGER)) Tone.failToneLoad(url)
    const moteur = await BassEngine.monter(BASSE_FINGER)

    // Ne doit pas lever, faute de sampler à qui parler.
    moteur.auditionner(28, 100)

    expect(moteur.playable).toBe(false)
  })
})

describe('libération', () => {
  it('libère la séquence, le sampler et la sortie', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.schedule(ligne())
    const part = partCourante()

    moteur.dispose()

    expect(part.disposed).toBe(true)
    expect(sampler().disposed).toBe(true)
    expect(moteur.output.disposed).toBe(true)
  })

  it('supporte d’être libérée deux fois, et ne reprogramme plus rien', async () => {
    const moteur = await BassEngine.monter(BASSE_FINGER)
    moteur.dispose()
    moteur.dispose()
    moteur.schedule(ligne())

    expect(moteur.scheduled).toBe(0)
  })
})
