/**
 * Tests du pad granulaire.
 *
 * Le mock ne produit pas de son : ce qui est vérifiable ici, c'est que les
 * *décisions* du moteur sont les bonnes — combien de couches, à quelles
 * vitesses, à quelle hauteur, à quel endroit du fichier — et qu'aucune horloge
 * ni aucun nœud ne survit à un `dispose()`. La qualité sonore, elle, ne se
 * teste pas ici ; elle se teste à l'oreille.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GranularPad, semitoneDistance } from '../GranularPad'
import { resetPadBuffers } from '../padBuffers'
import * as Tone from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'

const couches = () => toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')

let pad: GranularPad

beforeEach(() => {
  Tone.resetToneMock()
  // Le son décodé survit volontairement au pad qui l'a demandé : sans ce
  // nettoyage, un test hériterait du cache du précédent et ne mesurerait plus
  // ce qu'il croit mesurer.
  resetPadBuffers()
  pad = new GranularPad({ random: () => 0.25 })
})

afterEach(() => {
  pad.dispose()
  vi.useRealTimers()
})

describe('semitoneDistance', () => {
  it('passe par le plus court chemin, jamais par le tour complet', () => {
    // Si vers Do : un demi-ton vers le haut, pas onze vers le bas.
    expect(semitoneDistance('B', 'C')).toBe(1)
    // Do vers Si : un demi-ton vers le bas.
    expect(semitoneDistance('C', 'B')).toBe(-1)
    expect(semitoneDistance('C', 'D')).toBe(2)
    expect(semitoneDistance('C', 'C')).toBe(0)
  })

  it('reste dans [-6, +6]', () => {
    const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    for (const from of notes) {
      for (const to of notes) {
        const ecart = semitoneDistance(from, to)
        expect(ecart).not.toBeNull()
        expect(Math.abs(ecart as number)).toBeLessThanOrEqual(6)
      }
    }
  })

  it('rend null sur une note inconnue plutôt que de transposer au hasard', () => {
    expect(semitoneDistance('H', 'C')).toBeNull()
    expect(semitoneDistance('C', 'Bb')).toBeNull() // les bémols sont normalisés en amont
  })
})

describe('chargement', () => {
  it('monte une couche par strate de la texture, toutes sur le même fichier', () => {
    pad.load('/pad.mp3', 'warm')

    expect(couches().length).toBeGreaterThan(1)
    expect(couches().every((c) => c.url === '/pad.mp3')).toBe(true)
    expect(pad.isLoaded).toBe(true)
    expect(pad.output).not.toBeNull()
  })

  it('ne télécharge le fichier qu’une fois, quel que soit le nombre de couches', () => {
    pad.load('/pad.mp3', 'strings')

    // Un pad dure un quart d'heure et pèse une quinzaine de mégaoctets : une
    // requête par couche, ce serait quatre fois le même téléchargement et
    // quatre fois le même décodage.
    expect(couches().length).toBeGreaterThan(2)
    expect(Tone.toneDownloads()).toBe(1)
  })

  it('remet le son à toutes les couches, pas seulement à la dernière', async () => {
    pad.load('/pad.mp3', 'strings')
    await pad.start()

    // Le partage de buffer dans Tone.js ne prévient que le dernier inscrit :
    // sans remise explicite, les trois premières couches restaient vides et le
    // pad ne sortait qu'un quart de sa texture — quand il sortait quelque chose.
    expect(couches().every((c) => c.loaded)).toBe(true)
  })

  it('les textures diffèrent par leur nombre de couches', () => {
    pad.load('/pad.mp3', 'warm')
    const chaudes = couches().length

    pad.load('/pad.mp3', 'strings')
    const cordes = toneRegistry().alive('GrainPlayer')

    expect(cordes).toBeGreaterThan(chaudes)
  })

  it('donne à chaque couche une vitesse de parcours distincte', () => {
    pad.load('/pad.mp3', 'strings')

    const vitesses = couches().map((c) => c.playbackRate)
    // Deux couches à la même vitesse se resynchroniseraient, ce qui rendrait
    // la boucle à nouveau périodique — tout ce qu'on cherche à éviter.
    expect(new Set(vitesses).size).toBe(vitesses.length)
  })

  it('le recouvrement vaut la moitié du grain', () => {
    pad.load('/pad.mp3', 'warm')

    for (const c of couches()) {
      expect(c.overlap).toBeCloseTo(c.grainSize / 2)
    }
  })

  it('recharger libère les couches précédentes', () => {
    pad.load('/ancien.mp3', 'warm')
    pad.load('/nouveau.mp3', 'warm')

    const anciennes = couches().filter((c) => c.url === '/ancien.mp3')
    expect(anciennes.length).toBeGreaterThan(0)
    expect(anciennes.every((c) => c.disposed)).toBe(true)
  })
})

describe('démarrage', () => {
  it('entre à un point tiré au hasard, pas à un offset fixe', async () => {
    pad.load('/pad.mp3', 'warm')
    await pad.start()

    const attendu = 0.25 * Tone.MOCK_STEM_DURATION
    for (const c of couches()) {
      expect(c.startCalls).toEqual([[0, attendu]])
    }
  })

  it('n’arme aucune horloge en attendant le fichier', async () => {
    vi.useFakeTimers()
    Tone.setToneLoadMode('manual')

    pad.load('/pad.mp3', 'warm')
    const demarrage = pad.start()
    await Promise.resolve()

    expect(couches().every((c) => c.startCalls.length === 0)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)

    Tone.flushToneLoads()
    await demarrage
    expect(couches().every((c) => c.startCalls.length === 1)).toBe(true)
  })

  it('ne démarre pas des couches remplacées pendant le chargement', async () => {
    Tone.setToneLoadMode('manual')

    pad.load('/ancien.mp3', 'warm')
    const demarrage = pad.start()

    pad.load('/nouveau.mp3', 'warm')
    Tone.flushToneLoads()
    await demarrage

    const anciennes = couches().filter((c) => c.url === '/ancien.mp3')
    expect(anciennes.every((c) => c.startCalls.length === 0)).toBe(true)
  })

  it('start() sans chargement ne lève pas', async () => {
    await expect(pad.start()).resolves.toBeUndefined()
  })
})

describe('transposition', () => {
  it('applique la tonalité dès le chargement', () => {
    pad.load('/pad.mp3', 'warm', 3)

    // La couche de base est à +3 demi-tons ; les couches d'octave ajoutent
    // leur propre décalage par-dessus.
    expect(couches()[0].detune).toBe(300)
  })

  it('sans glissando, la transposition est immédiate', () => {
    pad.load('/pad.mp3', 'warm')
    pad.setTranspose(-2)

    expect(couches()[0].detune).toBe(-200)
  })

  it('conserve le décalage propre de chaque couche en transposant', () => {
    pad.load('/pad.mp3', 'bright', 0)
    const initiaux = couches().map((c) => c.detune)

    pad.setTranspose(1)

    // Toutes montent d'exactement cent cents : l'octave de la couche d'air
    // n'est ni perdue ni comptée deux fois.
    expect(couches().map((c) => c.detune)).toEqual(initiaux.map((d) => d + 100))
  })

  it('glisse progressivement vers la tonalité visée', () => {
    vi.useFakeTimers()
    pad.load('/pad.mp3', 'warm')

    pad.setTranspose(2, 1)

    // À mi-parcours la nappe est en route sans être arrivée : c'est ce qui
    // distingue une modulation d'un saut.
    vi.advanceTimersByTime(500)
    const milieu = couches()[0].detune
    expect(milieu).toBeGreaterThan(0)
    expect(milieu).toBeLessThan(200)

    vi.advanceTimersByTime(600)
    expect(couches()[0].detune).toBe(200)
    // Le glissando ne laisse pas son horloge derrière lui.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('un second glissando annule le premier', () => {
    vi.useFakeTimers()
    pad.load('/pad.mp3', 'warm')

    pad.setTranspose(5, 4)
    vi.advanceTimersByTime(200)
    pad.setTranspose(-1, 1)
    vi.advanceTimersByTime(1100)

    expect(couches()[0].detune).toBe(-100)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('transposer sans fichier ne lève pas', () => {
    expect(() => pad.setTranspose(4, 2)).not.toThrow()
  })
})

describe('libération', () => {
  it('dispose() ne laisse aucun nœud vivant', () => {
    pad.load('/pad.mp3', 'strings')
    pad.dispose()

    expect(toneRegistry().alive('GrainPlayer')).toBe(0)
    expect(toneRegistry().alive('Filter')).toBe(0)
    expect(toneRegistry().alive('Gain')).toBe(0)
    expect(pad.isLoaded).toBe(false)
    expect(pad.output).toBeNull()
  })

  it('dispose() emporte un glissando en cours', () => {
    vi.useFakeTimers()
    // Chargement manuel : sinon les minuteries du mock qui simulent l'arrivée
    // du buffer se compteraient avec celle du glissando.
    Tone.setToneLoadMode('manual')
    pad.load('/pad.mp3', 'warm')

    pad.setTranspose(4, 5)
    expect(vi.getTimerCount()).toBe(1)

    pad.dispose()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('dispose() est idempotent', () => {
    pad.load('/pad.mp3', 'warm')
    pad.dispose()
    expect(() => pad.dispose()).not.toThrow()
  })
})
