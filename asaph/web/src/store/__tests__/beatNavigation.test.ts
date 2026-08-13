/**
 * Navigation musicale quantifiée — le cœur du Lot 5.
 *
 * Le chant de test porte une grille à 120 BPM en 4/4 : temps toutes les
 * demi-secondes, mesures toutes les deux secondes. Les instants attendus se
 * lisent donc à l'œil, ce qui est le seul moyen de garder ces tests relisibles
 * dans six mois.
 *
 * Ce qui est vérifié ici, c'est **l'instant visé et la conduite du saut**. Ce
 * qui ne peut pas l'être, c'est le rendu sonore : il n'y a pas de Web Audio
 * sous jsdom. La preuve que le raccord supprime le clic tient donc à une
 * propriété structurelle — la tête de lecture ne bouge qu'une fois le master
 * au silence — vérifiée côté moteur dans `AudioEngine.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { SectionNavMode } from '../../types'
import { makeBeatGrid, makeSong } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

/** Le chant de référence : sections à 0-12, 12-48, 48-84, grille régulière. */
const chantAvecGrille = () => makeSong({ beatgrid: makeBeatGrid() })

async function attendrePret(s: Store, timeoutMs = 2000): Promise<void> {
  const limite = Date.now() + timeoutMs
  while (!s.getState().isReady) {
    if (Date.now() > limite) throw new Error('le chant n’est jamais devenu prêt')
    await new Promise((r) => setTimeout(r, 5))
  }
}

function reglerMode(s: Store, mode: SectionNavMode): void {
  s.setState({ settings: { ...s.getState().settings, section_nav_mode: mode } })
}

/** Déclenche le saut armé comme le ferait le Transport arrivé à l'échéance. */
function honorerEcheance(): void {
  const evenement = Tone.Transport.scheduled[0]
  if (!evenement) throw new Error('aucun saut n’est armé')
  Tone.Transport.seconds = evenement.time
  evenement.callback()
}

beforeEach(() => {
  store = createRootStore()
  // Chaque test dit lui-même quand la lecture commence : sans cela, le chant
  // démarrerait dès son chargement et la moitié des assertions porteraient sur
  // un état qu'aucun geste n'a demandé.
  store.setState({ padAutoTransition: false, autoplay: false })
})

describe('grille du chant', () => {
  it('est posée au chargement et mise à disposition du store', async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)

    const grille = store.getState().beatGrid
    expect(grille).not.toBeNull()
    expect(grille!.bpm).toBe(120)
    expect(grille!.nextBoundary(1.2, 'bar')).toBe(2)
  })

  it('reste absente pour un chant importé avant le Lot 5', async () => {
    await store.getState().loadSong(makeSong())
    await attendrePret(store)

    expect(store.getState().beatGrid).toBeNull()
  })

  it('suit le curseur de tempo par homothétie', async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)

    store.getState().setTempoAdjustment(1.25)

    // À 125 %, la mesure qui tombait à 2 s dans le contenu s'entend à 1,6 s
    // sur l'horloge du Transport.
    expect(store.getState().beatGrid!.nextBoundary(1.5, 'bar')).toBeCloseTo(1.6, 6)

    store.getState().resetTempo()
    expect(store.getState().beatGrid!.nextBoundary(1.5, 'bar')).toBe(2)
  })

  it('borne la vitesse à moitié tempo, plancher voulu pour corriger à l’oreille', async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)

    store.getState().setTempoAdjustment(0.1)

    expect(store.getState().tempoAdjustment).toBe(0.5)
  })
})

describe('saut à la prochaine mesure', () => {
  beforeEach(async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)
    reglerMode(store, 'next_bar')
    await store.getState().togglePlay()
  })

  it('arme le saut sur la mesure suivante, sans bouger tout de suite', () => {
    Tone.Transport.seconds = 1.2

    store.getState().queueSection('chorus1')

    expect(store.getState().queuedSectionId).toBe('chorus1')
    expect(store.getState().jumpAt).toBe(2)
    expect(Tone.Transport.seconds).toBe(1.2)
  })

  it('annonce l’attente en temps musicaux', () => {
    Tone.Transport.seconds = 0.2

    store.getState().queueSection('chorus1')

    // 0,5 · 1,0 · 1,5 · 2,0 : quatre temps avant la mesure.
    expect(store.getState().beatsUntilJump).toBe(4)

    Tone.Transport.seconds = 1.1
    store.getState()._updateTime()
    expect(store.getState().beatsUntilJump).toBe(2)
  })

  it('saute pour de bon à l’échéance, raccord compris', () => {
    vi.useFakeTimers()
    try {
      Tone.Transport.seconds = 1.2
      store.getState().queueSection('chorus1')

      honorerEcheance()
      expect(Tone.Transport.seconds).not.toBe(48) // le son se ferme d'abord

      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(48)
      expect(store.getState().activeSectionId).toBe('chorus1')
      expect(store.getState().queuedSectionId).toBeNull()
      expect(store.getState().jumpAt).toBeNull()
      expect(store.getState().beatsUntilJump).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('laisse au raccord le temps de fermer le son', () => {
    // À 1,99 s, la mesure de 2 s est à 10 ms : trop près pour un fondu de
    // 25 ms. On vise la suivante plutôt que de claquer.
    Tone.Transport.seconds = 1.99

    store.getState().queueSection('chorus1')

    expect(store.getState().jumpAt).toBe(4)
  })

  it('le dernier geste gagne', () => {
    Tone.Transport.seconds = 1.2
    store.getState().queueSection('chorus1')
    store.getState().queueSection('verse1')

    expect(store.getState().queuedSectionId).toBe('verse1')
    expect(Tone.Transport.scheduled).toHaveLength(1)
  })

  it('un saut immédiat désarme celui qui attendait', () => {
    vi.useFakeTimers()
    try {
      Tone.Transport.seconds = 1.2
      store.getState().queueSection('chorus1')
      store.getState().seekToSection('verse1')
      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(12)
      expect(store.getState().jumpAt).toBeNull()
      expect(Tone.Transport.scheduled).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('saut au prochain temps', () => {
  beforeEach(async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)
    reglerMode(store, 'next_beat')
    await store.getState().togglePlay()
  })

  it('vise le temps et non la mesure', () => {
    Tone.Transport.seconds = 1.2

    store.getState().queueSection('chorus1')

    expect(store.getState().jumpAt).toBe(1.5)
    expect(store.getState().beatsUntilJump).toBe(1)
  })
})

describe('replis', () => {
  it('saute tout de suite quand le chant n’a pas de grille', async () => {
    vi.useFakeTimers()
    try {
      // `loadSong` est asynchrone : les minuteries factices doivent attendre
      // que le chant soit prêt, d'où le passage en temps réel le temps du
      // chargement.
      vi.useRealTimers()
      await store.getState().loadSong(makeSong())
      await attendrePret(store)
      reglerMode(store, 'next_bar')
      await store.getState().togglePlay()

      vi.useFakeTimers()
      Tone.Transport.seconds = 1.2
      store.getState().queueSection('chorus1')
      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(48)
      expect(store.getState().jumpAt).toBeNull()
      expect(store.getState().queuedSectionId).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('saute tout de suite passé le dernier temps de la grille', async () => {
    vi.useRealTimers()
    // Une grille qui s'arrête à 8 secondes, alors que le chant en dure 195.
    await store.getState().loadSong(
      makeSong({ beatgrid: { ...makeBeatGrid(), beats: [0, 0.5, 1], downbeats: [0] } }),
    )
    await attendrePret(store)
    reglerMode(store, 'next_bar')
    await store.getState().togglePlay()

    vi.useFakeTimers()
    try {
      Tone.Transport.seconds = 60
      store.getState().queueSection('chorus1')
      vi.advanceTimersByTime(25)

      expect(Tone.Transport.seconds).toBe(48)
    } finally {
      vi.useRealTimers()
    }
  })

  it('saute tout de suite à l’arrêt, quel que soit le mode', async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)
    reglerMode(store, 'next_bar')

    store.getState().queueSection('chorus1')

    expect(Tone.Transport.seconds).toBe(48)
    expect(store.getState().jumpAt).toBeNull()
  })

  it('« finir la section » ne dépend d’aucune grille et n’arme rien', async () => {
    await store.getState().loadSong(chantAvecGrille())
    await attendrePret(store)
    reglerMode(store, 'finish_first')
    await store.getState().togglePlay()

    Tone.Transport.seconds = 1.2
    store.getState().queueSection('chorus1')

    expect(store.getState().queuedSectionId).toBe('chorus1')
    expect(store.getState().jumpAt).toBeNull()
    expect(Tone.Transport.scheduled).toHaveLength(0)
  })
})

describe('boucle recalée sur les mesures', () => {
  beforeEach(async () => {
    await store.getState().loadSong(
      makeSong({
        beatgrid: makeBeatGrid(),
        sections: [{ id: 's1', label: 'Pont', start: 12.3, end: 19.6, type: 'bridge', color: '' }],
      }),
    )
    await attendrePret(store)
  })

  it('cale les deux bornes sur le temps fort le plus proche', () => {
    store.setState({ activeSectionId: 's1' })

    store.getState().toggleLoop()

    // 12,3 → 12 et 19,6 → 20 : une boucle de quatre mesures pile.
    expect(Tone.Transport.loopStart).toBe(12)
    expect(Tone.Transport.loopEnd).toBe(20)
    expect(Tone.Transport.loop).toBe(true)
  })

  it('ne boucle pas sur le vide quand la section est plus courte qu’une mesure', () => {
    store.setState({
      activeSectionId: 'court',
      currentSongSections: [
        { id: 'court', label: 'Break', start: 12.1, end: 12.6, type: 'manual', color: '' },
      ],
    })

    store.getState().toggleLoop()

    // Recalées, les deux bornes tomberaient sur 12 : une boucle de durée nulle,
    // donc un silence dont on ne sort plus. La section brute est le moindre mal.
    expect(Tone.Transport.loopStart).toBe(12.1)
    expect(Tone.Transport.loopEnd).toBe(12.6)
  })

  it('retombe sur le battement déduit du BPM quand il n’y a pas de grille', async () => {
    await store.getState().loadSong(
      makeSong({
        bpm: 120,
        sections: [{ id: 's1', label: 'Pont', start: 12.3, end: 19.6, type: 'bridge', color: '' }],
      }),
    )
    await attendrePret(store)
    store.setState({ activeSectionId: 's1' })

    store.getState().toggleLoop()

    // Arrondi au demi-temps : le comportement d'avant le Lot 5, conservé.
    expect(Tone.Transport.loopStart).toBe(12.5)
    expect(Tone.Transport.loopEnd).toBe(19.5)
  })
})
