/**
 * Tests du moteur de pad.
 *
 * L'enjeu principal est la **libération** : l'ancien `padSlice` répartissait la
 * destruction du graphe entre `initPadFX`, `stopPadAudio` et `disposePadAudio`,
 * avec deux `Set` de module qui survivaient aux chants. Et le démarrage d'un
 * fichier reposait sur un `setInterval` de 50 ms doublé d'un `setTimeout` de
 * garde à 10 s — deux horloges sans propriétaire.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PadEngine } from '../PadEngine'
import { resetPadBuffers } from '../padBuffers'
import * as Tone from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'

/** Tous les types de nœuds d'un graphe de pad complet, fichier compris. */
const TYPES = [
  'PolySynth',
  'Filter',
  'Chorus',
  'FeedbackDelay',
  'Reverb',
  'LFO',
  'Volume',
  'Gain',
  'GrainPlayer',
]

const vivants = () => TYPES.reduce((total, type) => total + toneRegistry().alive(type), 0)

/**
 * Laisse se dérouler la chaîne de promesses qui mène du buffer chargé au
 * démarrage des couches. Elle traverse le cache, le pad granulaire puis le
 * moteur : compter les tours à la main serait compter les détails d'une
 * implémentation qui n'a pas à être figée par un test.
 */
const rendreLaMain = async (): Promise<void> => {
  for (let tour = 0; tour < 12; tour += 1) await Promise.resolve()
}

let pad: PadEngine

beforeEach(() => {
  Tone.resetToneMock()
  // Le cache des pads décodés survit aux graphes : sans ce nettoyage, un pad
  // chargé par un test précédent rendrait le suivant instantané, et les tests
  // du chargement en vol n'auraient plus rien à observer.
  resetPadBuffers()
  // Point d'entrée des grains figé : sans quoi les assertions sur `start()`
  // dépendraient de Math.random().
  pad = new PadEngine({ random: () => 0.5 })
})

describe('cycle de vie', () => {
  it('build() monte la chaîne d’effets et la relie à la destination', () => {
    pad.build(-6)

    expect(pad.hasGraph).toBe(true)
    expect(toneRegistry().alive('Filter')).toBe(1)
    expect(toneRegistry().alive('Chorus')).toBe(1)
    expect(toneRegistry().alive('FeedbackDelay')).toBe(1)
    expect(toneRegistry().alive('Reverb')).toBe(1)
    expect(toneRegistry().alive('LFO')).toBe(1)
    expect(toneRegistry().alive('Volume')).toBe(1)

    const sortie = toneRegistry().instances('Volume')[0]
    expect(sortie.connections).toContain('destination')
    expect(sortie.volume.value).toBe(-6)
  })

  it('reconstruire libère le graphe précédent', () => {
    pad.build(-6)
    pad.build(-6)

    expect(toneRegistry().created('Filter')).toBe(2)
    expect(toneRegistry().alive('Filter')).toBe(1)
    expect(vivants()).toBe(6)
  })

  it('dispose() ne laisse aucun nœud vivant', () => {
    pad.build(-6)
    pad.applyPreset('warm')
    pad.attachFile('/api/settings/pad-files/x/audio')

    pad.dispose()

    expect(pad.hasGraph).toBe(false)
    expect(vivants()).toBe(0)
  })

  it('dispose() est idempotent', () => {
    pad.build(-6)
    pad.dispose()
    expect(() => pad.dispose()).not.toThrow()
  })

  it('stopAll() coupe le son et libère tout', () => {
    pad.build(-6)
    pad.applyPreset('warm')
    pad.attachFile('/api/settings/pad-files/x/audio')

    pad.stopAll()

    expect(vivants()).toBe(0)
  })
})

describe('presets', () => {
  it('recrée le synthé à chaque changement plutôt que de le reconfigurer', () => {
    pad.build(-6)
    pad.applyPreset('warm')
    pad.applyPreset('bright')

    expect(toneRegistry().created('PolySynth')).toBe(2)
    expect(toneRegistry().alive('PolySynth')).toBe(1)
  })

  it('chaque preset impose sa fréquence de filtre et sa plage de LFO', () => {
    pad.build(-6)
    const filtre = toneRegistry().instances('Filter')[0]
    const lfo = toneRegistry().instances('LFO')[0]

    pad.applyPreset('strings')

    expect(filtre.frequency.value).toBe(3500)
    expect(lfo.min).toBe(2500)
    expect(lfo.max).toBe(3500)
  })

  it('sans graphe, applyPreset ne fait rien', () => {
    pad.applyPreset('warm')
    expect(toneRegistry().created('PolySynth')).toBe(0)
  })
})

describe('notes', () => {
  it('ne déclenche que la différence entre l’accord courant et le suivant', () => {
    pad.build(-6)
    pad.applyPreset('warm')
    const synthe = toneRegistry().instances('PolySynth')[0]
    const attaques: unknown[] = []
    const relaches: unknown[] = []
    synthe.triggerAttack = (notes: unknown) => attaques.push(notes)
    synthe.triggerRelease = (notes: unknown) => relaches.push(notes)

    pad.setNotes(['C2', 'E2', 'G2'], ['C2', 'E2', 'A2'])

    expect(relaches).toEqual([['G2']])
    expect(attaques).toEqual([['A2']])
  })

  it('retourne faux sans synthé — l’appelant ne doit pas mémoriser les notes', () => {
    pad.build(-6)
    expect(pad.setNotes([], ['C2'])).toBe(false)
  })
})

describe('fichier de pad', () => {
  it('n’est démarré qu’une fois chargé, sans sondage', async () => {
    vi.useFakeTimers()
    try {
      Tone.setToneLoadMode('manual')
      pad.build(-6)
      pad.attachFile('/api/settings/pad-files/x/audio')

      const couches = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')
      const demarrage = pad.startFile()

      await Promise.resolve()
      expect(couches.every((c) => c.startCalls.length === 0)).toBe(true)
      // Le point du test : aucune horloge n'a été armée pour guetter le chargement.
      expect(vi.getTimerCount()).toBe(0)

      Tone.flushToneLoads()
      await demarrage
      // Chaque couche entre au point tiré par `random` — ici 0.5, soit la
      // moitié du fichier — et non à un offset fixe.
      const attendu = 0.5 * Tone.MOCK_STEM_DURATION
      expect(couches.map((c) => c.startCalls)).toEqual(couches.map(() => [[0, attendu]]))
    } finally {
      vi.useRealTimers()
    }
  })

  it('superpose plusieurs couches à des vitesses distinctes', () => {
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/x/audio')

    const vitesses = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer').map((c) => c.playbackRate)

    expect(vitesses.length).toBeGreaterThan(1)
    // C'est l'absence de rapport simple entre ces vitesses qui empêche les
    // couches de se resynchroniser, donc la boucle de se répéter.
    expect(new Set(vitesses).size).toBe(vitesses.length)
  })

  it('transpose toutes les couches d’un coup', () => {
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/x/audio', 'warm', 0)

    pad.transposeFile(2)

    const couches = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')
    expect(couches.map((c) => c.detune)).toEqual(couches.map(() => 200))
  })

  it('remplacer le fichier libère le précédent', () => {
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')
    pad.attachFile('/api/settings/pad-files/nouveau/audio')

    const anciennes = toneRegistry()
      .instances<Tone.GrainPlayer>('GrainPlayer')
      .filter((c) => c.url?.includes('ancien'))

    expect(anciennes.length).toBeGreaterThan(0)
    expect(anciennes.every((c) => c.disposed)).toBe(true)
  })

  it('ne démarre pas un fichier remplacé pendant son chargement', async () => {
    Tone.setToneLoadMode('manual')
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')

    const anciennes = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')
    const demarrage = pad.startFile()

    pad.attachFile('/api/settings/pad-files/nouveau/audio')
    Tone.flushToneLoads()
    await demarrage

    expect(anciennes.every((c) => c.startCalls.length === 0)).toBe(true)
  })

  it('startFile() sans fichier ne lève pas', async () => {
    pad.build(-6)
    await expect(pad.startFile()).resolves.toBeUndefined()
  })
})

describe('fondu enchaîné', () => {
  it('éteint l’ancien lecteur puis le libère, sans laisser d’horloge', async () => {
    Tone.setToneLoadMode('manual')
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')
    const pret = pad.startFile()
    Tone.flushToneLoads()
    await pret

    const anciennes = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')

    // Horloge simulée en place **avant** l'enchaînement : c'est lui qui arme la
    // minuterie d'extinction, et une minuterie armée avant le gel de l'horloge
    // ne se déclencherait jamais.
    vi.useFakeTimers()
    try {
      pad.crossfadeTo('/api/settings/pad-files/nouveau/audio', -6, 3)

      // L'ancien s'éteint sur une sortie dédiée, pas sur la sortie principale.
      expect(toneRegistry().created('Volume')).toBe(2)
      expect(anciennes.some((c) => c.disposed)).toBe(false)

      Tone.flushToneLoads()
      await rendreLaMain()

      vi.advanceTimersByTime(3200)
      expect(anciennes.every((c) => c.disposed)).toBe(true)
      expect(anciennes.every((c) => c.stopCalls >= 1)).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ne coupe pas l’ancien tant que le nouveau n’a pas de son', async () => {
    // Le cas qui laissait un trou : l'ancien pad s'éteignait dès l'appel, sur
    // sa durée de fondu, pendant que le nouveau décodait encore ses quinze
    // minutes de MP3. Trois secondes plus tard il ne restait rien — et c'est
    // précisément l'instant où le pad est censé couvrir le changement de chant.
    Tone.setToneLoadMode('manual')
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')
    const pret = pad.startFile()
    Tone.flushToneLoads()
    await pret

    const anciennes = toneRegistry().instances<Tone.GrainPlayer>('GrainPlayer')
    const sorties = () => toneRegistry().instances('Volume')

    vi.useFakeTimers()
    try {
      pad.crossfadeTo('/api/settings/pad-files/nouveau/audio', -6, 3)
      vi.advanceTimersByTime(10_000)

      // Le nouveau fichier n'est jamais arrivé : l'ancien tient toujours, et
      // aucune rampe d'extinction n'a été demandée.
      expect(anciennes.every((c) => c.disposed)).toBe(false)
      expect(sorties().every((v) => v.volume.rampCalls.length === 0)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('un fichier déjà décodé entre sans que l’ancien attende', async () => {
    // Deuxième passage sur le même pad : plus de téléchargement, plus de
    // décodage, donc plus de délai avant que le fondu ne commence.
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/a/audio')
    await pad.startFile()

    pad.crossfadeTo('/api/settings/pad-files/b/audio', -6, 3)
    await pad.startFile()

    const avant = Tone.toneDownloads()
    pad.crossfadeTo('/api/settings/pad-files/a/audio', -6, 3)
    await pad.startFile()

    expect(Tone.toneDownloads()).toBe(avant)
    expect(pad.isFileAudible).toBe(true)
  })

  it('un dispose() pendant le fondu emporte aussi les nœuds en cours d’extinction', async () => {
    Tone.setToneLoadMode('manual')
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')
    const pret = pad.startFile()
    Tone.flushToneLoads()
    await pret

    vi.useFakeTimers()
    try {
      pad.crossfadeTo('/api/settings/pad-files/nouveau/audio', -6, 3)

      pad.dispose()

      expect(vivants()).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
