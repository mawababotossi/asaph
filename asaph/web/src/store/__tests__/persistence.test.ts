/**
 * La reprise après crash.
 *
 * Ces tests décrivent un dimanche : la session s'écrit pendant qu'on joue, on
 * la relit après un redémarrage, et on retrouve le chant à la seconde près
 * sans que le son reparte tout seul. Les cas tordus — session d'un autre
 * culte, format d'une version antérieure, chant supprimé entre-temps —
 * comptent autant que le cas nominal : ce sont eux qui décideront si la
 * proposition de reprise est digne de confiance.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { makeSong } from '../../test/factories'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import {
  CLE_SESSION,
  INTERVALLE_ECRITURE_MS,
  VALIDITE_MS,
  VERSION_SESSION,
  brancherLaPersistance,
  enregistrerLaSession,
  lireLaSession,
  oublierLaSession,
  photographier,
  reprendreLaSession,
} from '../persistence'
import type { Session, StockageLike } from '../persistence'

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(cible, prop: string) {
      if (!(prop in cible)) cible[prop] = vi.fn().mockResolvedValue(undefined)
      return cible[prop]
    },
  }),
}))

/** Un stockage de laboratoire, qu'on peut faire échouer à volonté. */
class StockageFactice implements StockageLike {
  readonly contenu = new Map<string, string>()
  echoue = false
  ecritures = 0

  getItem = (cle: string): string | null => {
    if (this.echoue) throw new Error('stockage indisponible')
    return this.contenu.get(cle) ?? null
  }

  setItem = (cle: string, valeur: string): void => {
    if (this.echoue) throw new Error('quota dépassé')
    this.ecritures += 1
    this.contenu.set(cle, valeur)
  }

  removeItem = (cle: string): void => {
    if (this.echoue) throw new Error('stockage indisponible')
    this.contenu.delete(cle)
  }
}

const T0 = 1_700_000_000_000

function session(surcharges: Partial<Session> = {}): Session {
  return {
    v: VERSION_SESSION,
    horodatage: T0,
    songId: 'song-1',
    titre: '10 000 Reasons',
    position: 134.2,
    stems: { vocals: { volume: 100, muted: true, solo: false, pan: 0 } },
    masterVolume: 72,
    ...surcharges,
  }
}

// ---------------------------------------------------------------------------
// Relecture
// ---------------------------------------------------------------------------

describe('lireLaSession', () => {
  let stockage: StockageFactice

  beforeEach(() => {
    stockage = new StockageFactice()
  })

  it('relit ce qu’elle vient d’écrire', () => {
    enregistrerLaSession(session(), stockage)

    expect(lireLaSession(T0 + 1000, stockage)).toEqual(session())
  })

  it('rend nul quand rien n’a été écrit', () => {
    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('refuse une session de plus de quatre heures', () => {
    // Au-delà, elle appartient au dimanche précédent.
    enregistrerLaSession(session(), stockage)

    expect(lireLaSession(T0 + VALIDITE_MS + 1, stockage)).toBeNull()
    expect(lireLaSession(T0 + VALIDITE_MS - 1, stockage)).not.toBeNull()
  })

  it('refuse une session horodatée dans le futur', () => {
    // Horloge changée entre-temps : on ne sait pas de quand elle date.
    enregistrerLaSession(session({ horodatage: T0 + 60_000 }), stockage)

    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('refuse un format d’une autre version', () => {
    // Relire de travers une position calculée autrement serait pire que ne
    // rien proposer du tout.
    enregistrerLaSession(session({ v: VERSION_SESSION + 1 }), stockage)

    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('refuse un contenu illisible', () => {
    stockage.contenu.set(CLE_SESSION, '{ceci n’est pas du json')

    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('refuse une session amputée d’un champ essentiel', () => {
    for (const champ of ['songId', 'position', 'masterVolume', 'stems', 'horodatage']) {
      const partielle: Record<string, unknown> = { ...session() }
      delete partielle[champ]
      stockage.contenu.set(CLE_SESSION, JSON.stringify(partielle))

      expect(lireLaSession(T0, stockage), champ).toBeNull()
    }
  })

  it('refuse une position qui n’est pas un nombre fini', () => {
    stockage.contenu.set(CLE_SESSION, JSON.stringify({ ...session(), position: 'début' }))

    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('survit à un stockage qui lève', () => {
    stockage.echoue = true

    expect(() => lireLaSession(T0, stockage)).not.toThrow()
    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('survit à l’absence totale de stockage', () => {
    expect(lireLaSession(T0, null)).toBeNull()
    expect(() => enregistrerLaSession(session(), null)).not.toThrow()
    expect(() => oublierLaSession(null)).not.toThrow()
  })

  it('n’ébruite pas un quota dépassé', () => {
    stockage.echoue = true

    expect(() => enregistrerLaSession(session(), stockage)).not.toThrow()
  })

  it('oublie ce qu’on lui demande d’oublier', () => {
    enregistrerLaSession(session(), stockage)

    oublierLaSession(stockage)

    expect(lireLaSession(T0, stockage)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Écriture pendant le culte
// ---------------------------------------------------------------------------

describe('brancherLaPersistance', () => {
  let store: UseBoundStore<StoreApi<RootStore>>
  let stockage: StockageFactice
  let horloge: number
  let debrancher: () => void

  beforeEach(() => {
    store = createRootStore()
    stockage = new StockageFactice()
    horloge = T0
    debrancher = brancherLaPersistance(store, {
      stockage,
      maintenant: () => horloge,
    })
  })

  afterEach(() => debrancher())

  it('n’écrit rien tant qu’aucun chant n’est chargé', () => {
    store.setState({ currentTime: 12 })

    expect(stockage.ecritures).toBe(0)
  })

  it('écrit dès qu’un chant devient courant', () => {
    store.setState({ currentSongId: 'song-1', currentSongTitle: 'Cornerstone' })

    expect(lireLaSession(horloge, stockage)).toMatchObject({
      songId: 'song-1',
      titre: 'Cornerstone',
    })
  })

  it('n’écrit pas à chaque image pendant la lecture', () => {
    // La position bouge soixante fois par seconde : écrire à chaque fois ferait
    // des milliers d'écritures par chant pour une précision dont personne n'a
    // l'usage.
    store.setState({ currentSongId: 'song-1', isPlaying: true })
    const apresPremiere = stockage.ecritures

    for (let i = 1; i <= 30; i += 1) {
      horloge = T0 + i * 16
      store.setState({ currentTime: i * 0.016 })
    }

    expect(stockage.ecritures).toBe(apresPremiere)
  })

  it('écrit au moins une fois par seconde pendant la lecture', () => {
    // C'est ce qui donne la précision de ±1 s exigée par le critère.
    store.setState({ currentSongId: 'song-1', isPlaying: true })

    horloge = T0 + INTERVALLE_ECRITURE_MS
    store.setState({ currentTime: 1 })
    horloge = T0 + 2 * INTERVALLE_ECRITURE_MS
    store.setState({ currentTime: 2 })

    expect(lireLaSession(horloge, stockage)?.position).toBe(2)
  })

  it('écrit sans attendre quand le mixage change', () => {
    store.setState({ currentSongId: 'song-1' })
    const avant = stockage.ecritures

    store.getState().toggleMute('drums')

    expect(stockage.ecritures).toBeGreaterThan(avant)
    expect(lireLaSession(horloge, stockage)?.stems.drums?.muted).toBe(true)
  })

  it('écrit sans attendre quand on met en pause', () => {
    store.setState({ currentSongId: 'song-1', isPlaying: true })
    const avant = stockage.ecritures

    store.setState({ isPlaying: false, currentTime: 0.1 })

    expect(stockage.ecritures).toBeGreaterThan(avant)
  })

  it('écrit sans attendre quand on change de chant', () => {
    store.setState({ currentSongId: 'song-1' })
    store.setState({ currentSongId: 'song-2', currentSongTitle: 'Build My Life' })

    expect(lireLaSession(horloge, stockage)?.songId).toBe('song-2')
  })

  it('efface la session quand plus aucun chant n’est chargé', () => {
    // Sinon, fermer proprement Asaph proposerait quand même de reprendre au
    // prochain lancement, sur un culte terminé.
    store.setState({ currentSongId: 'song-1' })
    store.setState({ currentSongId: null })

    expect(lireLaSession(horloge, stockage)).toBeNull()
  })

  it('ne réécrit plus rien une fois débranchée', () => {
    store.setState({ currentSongId: 'song-1' })
    const apres = stockage.ecritures

    debrancher()
    store.setState({ currentSongId: 'song-2' })

    expect(stockage.ecritures).toBe(apres)
  })

  it('ne branche rien du tout sans stockage', () => {
    const inerte = brancherLaPersistance(store, { stockage: null })

    expect(() => inerte()).not.toThrow()
  })
})

describe('photographier', () => {
  it('rend nul sans chant courant', () => {
    const store = createRootStore()

    expect(photographier(store.getState(), T0)).toBeNull()
  })

  it('retient la position, le mixage et le volume général', () => {
    const store = createRootStore()
    store.setState({ currentSongId: 'a', currentTime: 42.5, masterVolume: 65 })

    const photo = photographier(store.getState(), T0)

    expect(photo).toMatchObject({ songId: 'a', position: 42.5, masterVolume: 65 })
    expect(photo?.stems.vocals?.muted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Reprise
// ---------------------------------------------------------------------------

describe('reprendreLaSession', () => {
  let store: UseBoundStore<StoreApi<RootStore>>

  beforeEach(() => {
    store = createRootStore()
    store.setState({ songs: [makeSong({ id: 'song-1', title: '10 000 Reasons' })] })
    vi.spyOn(store.getState().audioEngine, 'load').mockResolvedValue({
      duration: 300,
      stems: ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'],
      pending: [],
    })
  })

  it('recharge le chant et retrouve la position', async () => {
    const repris = await reprendreLaSession(store, session({ position: 134.2 }))

    expect(repris).toBe(true)
    expect(store.getState().currentSongId).toBe('song-1')
    expect(store.getState().currentTime).toBeCloseTo(134.2, 3)
  })

  it('ne redémarre pas la lecture', async () => {
    // Reprendre n'est pas repartir : c'est un humain qui décide du moment où
    // le son revient dans la salle.
    store.setState({ autoplay: true })

    await reprendreLaSession(store, session())

    expect(store.getState().isPlaying).toBe(false)
  })

  it('rend la lecture automatique comme elle était', async () => {
    store.setState({ autoplay: true })

    await reprendreLaSession(store, session())

    expect(store.getState().autoplay).toBe(true)
  })

  it('restaure le mixage enregistré, et pas celui du chant', async () => {
    // `loadSong` pose le mixage de la base ; celui de la session est plus
    // récent de quelques minutes, et c'est lui qu'on veut retrouver.
    const repris = await reprendreLaSession(
      store,
      session({
        stems: { drums: { volume: 40, muted: true, solo: false, pan: 0 } },
        masterVolume: 55,
      }),
    )

    expect(repris).toBe(true)
    expect(store.getState().stems.drums).toMatchObject({ volume: 40, muted: true })
    expect(store.getState().masterVolume).toBe(55)
  })

  it('borne la position à la durée réelle du chant', async () => {
    // Un chant réencodé peut être plus court qu'au moment de l'écriture.
    await reprendreLaSession(store, session({ position: 9999 }))

    expect(store.getState().currentTime).toBe(300)
  })

  it('renonce et oublie quand le chant a disparu', async () => {
    const stockage = new StockageFactice()
    enregistrerLaSession(session({ songId: 'supprime' }), stockage)

    const repris = await reprendreLaSession(store, session({ songId: 'supprime' }), {
      stockage,
    })

    expect(repris).toBe(false)
    expect(lireLaSession(T0, stockage)).toBeNull()
  })

  it('rend la lecture automatique même si le chargement échoue', async () => {
    vi.spyOn(store.getState().audioEngine, 'load').mockRejectedValue(new Error('disque'))
    store.setState({ autoplay: true })

    await reprendreLaSession(store, session())

    expect(store.getState().autoplay).toBe(true)
  })
})
