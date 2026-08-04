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
import * as Tone from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'

/** Les huit nœuds d'un graphe de pad complet, fichier compris. */
const TYPES = ['PolySynth', 'Filter', 'Chorus', 'FeedbackDelay', 'Reverb', 'LFO', 'Volume', 'Player']

const vivants = () => TYPES.reduce((total, type) => total + toneRegistry().alive(type), 0)

let pad: PadEngine

beforeEach(() => {
  Tone.resetToneMock()
  pad = new PadEngine()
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

      const lecteur = toneRegistry().instances('Player')[0]
      const demarrage = pad.startFile(3)

      await Promise.resolve()
      expect(lecteur.startCalls).toHaveLength(0)
      // Le point du test : aucune horloge n'a été armée pour guetter le chargement.
      expect(vi.getTimerCount()).toBe(0)

      Tone.flushToneLoads()
      await demarrage
      expect(lecteur.startCalls).toEqual([[0, 3]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('ne démarre pas un fichier remplacé pendant son chargement', async () => {
    Tone.setToneLoadMode('manual')
    pad.build(-6)
    pad.attachFile('/api/settings/pad-files/ancien/audio')

    const ancien = toneRegistry().instances('Player')[0]
    const demarrage = pad.startFile()

    pad.attachFile('/api/settings/pad-files/nouveau/audio')
    Tone.flushToneLoads()
    await demarrage

    expect(ancien.startCalls).toHaveLength(0)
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

    vi.useFakeTimers()
    try {
      const ancien = toneRegistry().instances('Player')[0]
      pad.crossfadeTo('/api/settings/pad-files/nouveau/audio', -6, 3)

      // L'ancien s'éteint sur une sortie dédiée, pas sur la sortie principale.
      expect(toneRegistry().created('Volume')).toBe(2)
      expect(ancien.disposed).toBe(false)

      vi.advanceTimersByTime(3200)
      expect(ancien.disposed).toBe(true)
      expect(ancien.stopCalls).toBeGreaterThanOrEqual(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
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
