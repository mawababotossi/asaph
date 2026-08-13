/**
 * Le verrou du déroulé : la préparation est faite, et l'ordre écrit devient le
 * seul ordre de lecture possible.
 *
 * Ce qui se joue ici n'est pas une commodité mais la promesse du programme. Un
 * déroulé qu'on peut contredire d'un clic sur une forme d'onde n'est pas un
 * déroulé, c'est une suggestion : le dimanche matin, on veut que le culte
 * commence par le chant écrit en premier et qu'il enchaîne dans l'ordre écrit,
 * sans qu'un geste malheureux puisse en décider autrement.
 *
 * Le verrou ferme donc trois portes, et ce fichier les vérifie une à une : le
 * déroulé ne se parcourt plus que de proche en proche, les sections ne se
 * demandent plus pour elles-mêmes, et un chant absent du programme reste
 * pourtant libre — il n'y a chez lui aucun ordre à protéger.
 *
 * Le chant de test est découpé en trois sections qui se touchent : intro 0-12,
 * couplet 12-48, refrain 48-84.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import { makeBeatGrid, makeSong } from '../../test/factories'
import type { Programme, ProgrammeStep, Song } from '../../types'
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

const CHANT_A = makeSong({ id: 'a', title: 'Ma Victoire', key: 'G', beatgrid: makeBeatGrid() })
const CHANT_B = makeSong({ id: 'b', title: 'Tu es le même', key: 'D', beatgrid: makeBeatGrid() })

let compteur = 0
function etape(song_id: string, section_id: string): ProgrammeStep {
  compteur += 1
  return { id: `e${compteur}`, song_id, section_id, loop: false }
}

/** Met un programme en scène, sans passer par le réseau. */
function enScene(steps: ProgrammeStep[]): Programme {
  const programme: Programme = {
    id: 'p1',
    name: 'Dimanche',
    steps,
    is_active: true,
    created_at: '2026-08-12T09:00:00Z',
  }
  store.setState({
    songs: [CHANT_A, CHANT_B] as Song[],
    programmes: [programme],
    programmeActifId: 'p1',
    etapeCouranteId: null,
    etapeEnFileId: null,
  })
  return programme
}

/**
 * Le déroulé de référence : deux blocs, cinq étapes.
 *
 *   e1 intro A · e2 couplet A · e3 refrain A ‖ e4 intro B · e5 refrain B
 */
function derouleDeReference(): ProgrammeStep[] {
  return enScene([
    etape('a', 'intro'),
    etape('a', 'verse1'),
    etape('a', 'chorus1'),
    etape('b', 'intro'),
    etape('b', 'chorus1'),
  ]).steps
}

async function attendrePret(timeoutMs = 2000): Promise<void> {
  const limite = Date.now() + timeoutMs
  while (!store.getState().isReady) {
    if (Date.now() > limite) throw new Error('le chant n’a jamais été prêt')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Les étapes ouvertes à la main, dans l'ordre du déroulé. */
const ouvertes = (): string[] =>
  store
    .getState()
    .etapesAtteignables()
    .map((e) => e.etape.id)

beforeEach(() => {
  Tone.resetToneMock()
  compteur = 0
  store = createRootStore()
  store.setState({ padAutoTransition: false, autoplay: false })
})

describe('ce que le verrou laisse ouvert', () => {
  it('est verrouillé d’entrée : une session repart toujours protégée', () => {
    expect(store.getState().programmeVerrouille).toBe(true)
  })

  it('rien n’a commencé : le culte ne peut partir que de sa première étape', () => {
    const [premiere] = derouleDeReference()

    expect(ouvertes()).toEqual([premiere.id])
  })

  it('en cours de déroulé : le voisinage immédiat, et les chants d’à côté', () => {
    const [e1, e2, e3, e4] = derouleDeReference()
    store.getState().setEtapeCourante(e2.id)

    // La précédente pour se reprendre, la courante, la suivante parce qu'elle
    // *est* le déroulé, et la première du bloc d'après pour abréger un chant
    // qu'on sent fini. L'étape 5 est hors de portée : on ne saute pas un chant.
    expect(ouvertes()).toEqual([e1.id, e2.id, e3.id, e4.id])
  })

  it('ne compte pas deux fois l’étape qui ouvre le bloc suivant', () => {
    const [, e2, e3, e4, e5] = derouleDeReference()
    store.getState().setEtapeCourante(e3.id)

    // e4 est à la fois l'étape suivante et la première du bloc d'après ; e2 la
    // précédente. Cinq candidats, quatre distincts, aucun doublon.
    expect(ouvertes()).toEqual([e2.id, e3.id, e4.id])
    expect(ouvertes()).not.toContain(e5.id)
  })

  it('déverrouillé, le déroulé entier redevient à portée', () => {
    const steps = derouleDeReference()
    store.getState().setEtapeCourante(steps[1].id)
    store.getState().basculerVerrouProgramme()

    expect(ouvertes()).toEqual(steps.map((s) => s.id))
  })
})

describe('les gestes que le verrou refuse', () => {
  it('ne va pas à une étape hors de portée', async () => {
    const [, e2, , , e5] = derouleDeReference()
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    store.getState().setEtapeCourante(e2.id)
    store.getState().seek(20)

    store.getState().allerAEtape(e5.id)

    // Ni saut, ni chargement du chant B : le geste n'a pas eu lieu.
    expect(store.getState().currentSongId).toBe('a')
    expect(store.getState().currentTime).toBe(20)
    expect(store.getState().etapeCouranteId).toBe(e2.id)
  })

  it('va à l’étape suivante, qui est le déroulé lui-même', async () => {
    const [, e2, e3] = derouleDeReference()
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    store.getState().setEtapeCourante(e2.id)

    store.getState().allerAEtape(e3.id)

    expect(store.getState().currentTime).toBe(48)
    expect(store.getState().etapeCouranteId).toBe(e3.id)
  })

  it('revient d’un cran : une entrée ratée se rattrape', async () => {
    const [e1, e2] = derouleDeReference()
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    store.getState().setEtapeCourante(e2.id)

    store.getState().allerAEtape(e1.id)

    expect(store.getState().currentTime).toBe(0)
    expect(store.getState().etapeCouranteId).toBe(e1.id)
  })

  it('ne demande plus une section pour elle-même', async () => {
    const [, e2] = derouleDeReference()
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    store.getState().setEtapeCourante(e2.id)
    store.getState().seek(20)

    // Le refrain est bien au programme — mais pas maintenant, et surtout pas
    // par ce chemin-là : c'est celui de la forme d'onde et de la timeline.
    store.getState().queueSection('chorus1')

    expect(store.getState().currentTime).toBe(20)
    expect(store.getState().queuedSectionId).toBeNull()
  })

  it('déverrouillé, la même section se demande de nouveau', async () => {
    derouleDeReference()
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    store.getState().basculerVerrouProgramme()

    store.getState().queueSection('chorus1')

    expect(store.getState().currentTime).toBe(48)
  })
})

describe('ce que le verrou ne concerne pas', () => {
  it('un chant absent du programme se joue en entier', async () => {
    enScene([etape('b', 'chorus1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    store.getState().queueSection('chorus1')

    // Aucun déroulé ne prétend ordonner ce chant : le figer ne protégerait rien.
    expect(store.getState().currentTime).toBe(48)
  })

  it('sans programme en scène, tout reste libre', async () => {
    store.setState({ songs: [CHANT_A, CHANT_B] as Song[] })
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    store.getState().queueSection('chorus1')

    expect(store.getState().currentTime).toBe(48)
  })

  it('l’enchaînement automatique n’est pas un geste humain', async () => {
    const [e1, e2] = enScene([etape('a', 'intro'), etape('a', 'verse1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(e1.id)

    // L'intro finit là où le couplet commence : la tête de lecture y coule
    // seule, et le verrou n'a pas à s'y opposer — c'est l'ordre écrit qui
    // s'exécute, pas quelqu'un qui le contourne.
    Tone.Transport.seconds = 12
    store.getState()._updateTime()

    expect(store.getState().etapeCouranteId).toBe(e2.id)
  })
})
