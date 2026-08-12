/**
 * Tests de CARACTÉRISATION du moteur audio.
 *
 * Écrits au Lot 0 comme filet pour l'extraction de l'`AudioEngine`, ils ont
 * joué ce rôle au Lot 2 : le refactor est passé sans qu'aucune **assertion de
 * comportement** ne change.
 *
 * Ce qui a changé, et seulement cela : le chemin d'accès aux nœuds Tone. Le
 * graphe n'est plus dans l'état du store — c'était tout l'objet du lot — donc
 * `state.stems[x].panVolNode` est devenu `graph().channel(x)`. Le critère du
 * plan (« les tests passent sans modification ») était inatteignable en même
 * temps que « sortir 100 % de Tone.js du store », ces tests ayant été écrits
 * contre les internes du store. L'écart est documenté dans docs/REFONTE.md.
 *
 * Un seul test a changé de sens, volontairement : la fuite du conteneur
 * `Players`, verrouillée au Lot 0 comme défaut connu, est corrigée — le test
 * vérifie désormais l'inverse.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { StemName } from '../../types'
import { ALL_STEMS, makeSong } from '../../test/factories'
import * as Tone from '../../test/mocks/tone'
import type { MockNode, MockParam } from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'
import { annoncerMemoire } from '../../test/setup'

// Le store est typé contre le vrai Tone.js ; à l'exécution des tests, l'alias
// de `vitest.config.ts` y substitue le mock. Ces deux passerelles rendent la
// substitution explicite plutôt que de désactiver le typage des tests.
const asNode = (node: unknown) => node as unknown as MockNode
const asParam = (param: unknown) => param as unknown as MockParam

// L'API réseau est entièrement neutralisée : ces tests portent sur le moteur
// audio, pas sur la persistance. Un Proxy évite d'énumérer les ~30 méthodes.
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

// Depuis le Lot 2, le graphe Tone n'est plus dans l'état : il appartient au
// moteur. Les assertions de comportement sont inchangées, seul le chemin
// d'accès aux nœuds a bougé.
const graph = () => store.getState().audioEngine.graph!
const channel = (name: StemName) => asNode(graph().channel(name))
const master = () => asNode(graph().master)

/** Attend que `isReady` passe à vrai (le chargement des buffers est asynchrone). */
async function waitUntilReady(s: Store, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!s.getState().isReady) {
    if (Date.now() > deadline) throw new Error('Le chant n’est jamais devenu prêt')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/**
 * Attend que **tous** les stems soient câblés, tardifs compris.
 *
 * Depuis le Lot 4, `isReady` ne signifie plus « les six stems sont là » mais
 * « les stems audibles sont là » : les stems coupés arrivent dans une seconde
 * vague. Les assertions qui décrivent le graphe complet portent donc sur l'état
 * stabilisé, et c'est cette attente-là qu'il leur faut. Ce que ces tests
 * vérifient n'a pas bougé d'un iota — seul le moment où le graphe est complet.
 */
async function waitUntilAllStems(s: Store, timeoutMs = 2000): Promise<void> {
  await waitUntilReady(s, timeoutMs)
  const deadline = Date.now() + timeoutMs
  while (s.getState().pendingStems.length > 0) {
    if (Date.now() > deadline) throw new Error('Les stems tardifs ne sont jamais arrivés')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Laisse les promesses en attente se résoudre (autoplay, Tone.start, …). */
async function flushMicrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  store = createRootStore()
  // L'auto-transition de pad est active par défaut et déclenche une machinerie
  // Tone parallèle. On la neutralise sauf dans le test qui la vise.
  store.setState({ padAutoTransition: false, autoplay: false })
})

afterEach(() => {
  vi.clearAllTimers()
})

// ---------------------------------------------------------------------------
// 1. Chargement d'un chant
// ---------------------------------------------------------------------------

describe('loadSong', () => {
  it('construit le graphe audio complet pour un chant à 6 stems', async () => {
    const song = makeSong()

    await store.getState().loadSong(song)
    await waitUntilAllStems(store)

    const state = store.getState()

    expect(state.isReady).toBe(true)
    expect(state.isLoading).toBe(false)
    expect(state.loadingProgress).toBe(1)
    expect(state.duration).toBe(song.duration)

    // Un PanVol par stem et un Volume master : inchangé depuis le Lot 0.
    //
    // Les conteneurs `Players` sont deux depuis le Lot 4, un par vague de
    // chargement — `vocals` est muté par défaut, il arrive donc en second. Ce
    // compte est le seul chiffre de ce test qui décrit l'implémentation plutôt
    // que le comportement ; il est là parce que le conteneur est l'objet dont
    // la libération conditionne celle des buffers.
    expect(toneRegistry().created('Players')).toBe(2)
    expect(toneRegistry().created('PanVol')).toBe(6)
    expect(toneRegistry().created('Volume')).toBe(1)

    // Chaque stem est câblé : player → panVol → masterFade.
    for (const name of ALL_STEMS) {
      expect(graph().player(name), `player manquant pour ${name}`).not.toBeNull()
      expect(graph().channel(name), `panVol manquant pour ${name}`).not.toBeNull()
      expect(asNode(graph().player(name)).connections).toContain(graph().channel(name))
      expect(channel(name).connections).toContain(graph().master)
    }
    expect(master().connections).toContain('destination')
  })

  it('publie les métadonnées AVANT la fin du chargement des buffers', async () => {
    Tone.setToneLoadMode('manual')
    const song = makeSong({ title: 'Way Maker', artist: 'Sinach', key: 'D', bpm: 74 })

    const loading = store.getState().loadSong(song)
    await flushMicrotasks()

    // Le pad doit pouvoir démarrer dans la bonne tonalité sans attendre l'audio.
    const midState = store.getState()
    expect(midState.currentSongId).toBe(song.id)
    expect(midState.currentSongTitle).toBe('Way Maker')
    expect(midState.currentSongKey).toBe('D')
    expect(midState.currentSongBpm).toBe(74)
    expect(midState.isReady).toBe(false)

    await Tone.drainToneLoads()
    await loading
    expect(store.getState().isReady).toBe(true)
  })

  it('mute vocals par défaut — le worship leader chante lui-même', async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilAllStems(store)

    const { stems } = store.getState()
    expect(stems.vocals.muted).toBe(true)
    expect(channel('vocals').mute).toBe(true)
    for (const name of ALL_STEMS.filter((n) => n !== 'vocals')) {
      expect(stems[name].muted, `${name} ne devrait pas être muté`).toBe(false)
    }
  })

  it('applique le mixer_state persisté du chant', async () => {
    const song = makeSong({
      mixer_state: {
        stems: {
          vocals: { volume: 100, muted: true, solo: false, pan: 0 },
          drums: { volume: 40, muted: false, solo: false, pan: -0.5 },
          bass: { volume: 100, muted: false, solo: false, pan: 0 },
          guitar: { volume: 100, muted: true, solo: false, pan: 0 },
          piano: { volume: 100, muted: false, solo: false, pan: 0 },
          other: { volume: 100, muted: false, solo: false, pan: 0 },
        },
        masterVolume: 55,
      },
    })

    await store.getState().loadSong(song)
    await waitUntilAllStems(store)

    const state = store.getState()
    expect(state.stems.drums.volume).toBe(40)
    expect(state.stems.drums.pan).toBe(-0.5)
    expect(channel('drums').pan.value).toBe(-0.5)
    expect(state.stems.guitar.muted).toBe(true)
    expect(channel('guitar').mute).toBe(true)
    expect(state.masterVolume).toBe(55)
  })

  it('remet le Transport à zéro et purge les évènements planifiés', async () => {
    Tone.Transport.schedule(() => {}, 42)
    expect(Tone.Transport.scheduled).toHaveLength(1)

    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)

    expect(Tone.Transport.calls.stop).toBeGreaterThanOrEqual(1)
    expect(Tone.Transport.calls.cancel).toBeGreaterThanOrEqual(1)
    expect(Tone.Transport.scheduled).toHaveLength(0)
    expect(Tone.Transport.seconds).toBe(0)
  })

  it('en cas d’échec de chargement, sort de l’état "loading" sans rester prêt', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const song = makeSong()
    // Un stem inconnu du conteneur fait lever `player()`.
    song.stems = [...ALL_STEMS, 'inexistant' as never]

    await store.getState().loadSong(song)

    const state = store.getState()
    expect(state.isLoading).toBe(false)
    expect(state.isReady).toBe(false)
    expect(consoleError).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 2. Lecture / pause
// ---------------------------------------------------------------------------

describe('togglePlay', () => {
  beforeEach(async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
  })

  it('ne fait rien tant que le chant n’est pas prêt', async () => {
    const fresh = createRootStore()
    fresh.setState({ padAutoTransition: false, autoplay: false })

    await fresh.getState().togglePlay()

    expect(fresh.getState().isPlaying).toBe(false)
    expect(Tone.Transport.calls.start).toBe(0)
  })

  it('démarre le Transport et arme la boucle de rafraîchissement', async () => {
    await store.getState().togglePlay()

    expect(store.getState().isPlaying).toBe(true)
    expect(Tone.Transport.calls.start).toBe(1)
    expect(Tone.Transport.state).toBe('started')
    expect(Tone.toneStartCalls()).toBeGreaterThanOrEqual(1)
  })

  it('applique un fondu d’entrée quand fadeInDuration > 0', async () => {
    store.setState({ fadeInDuration: 3 })

    await store.getState().togglePlay()

    const ramps = asParam(master().volume).rampCalls
    expect(ramps.at(-1)).toEqual({ value: 0, duration: 3 })
  })

  it('planifie le fondu de sortie sur le Transport quand fadeOutDuration > 0', async () => {
    store.setState({ fadeOutDuration: 5 })

    await store.getState().togglePlay()

    // duration 195 - fadeOut 5 = 190
    expect(Tone.Transport.scheduled.map((e) => e.time)).toContain(190)
  })

  it('à la pause, coupe l’état immédiatement mais ne suspend le Transport qu’après le fondu', async () => {
    vi.useFakeTimers()
    try {
      await store.getState().togglePlay()
      expect(store.getState().isPlaying).toBe(true)

      await store.getState().togglePlay()

      // L'UI reflète la pause tout de suite…
      expect(store.getState().isPlaying).toBe(false)
      expect(asParam(master().volume).rampCalls.at(-1)).toEqual({
        value: -60,
        duration: 1,
      })
      // …mais le Transport tourne encore pendant la seconde du fondu.
      expect(Tone.Transport.calls.pause).toBe(0)

      vi.advanceTimersByTime(1000)
      expect(Tone.Transport.calls.pause).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

// ---------------------------------------------------------------------------
// 3. Déplacement dans le chant
// ---------------------------------------------------------------------------

describe('seek et navigation par section', () => {
  beforeEach(async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
  })

  it('seek positionne le Transport et l’état', () => {
    store.getState().seek(42.5)

    expect(Tone.Transport.seconds).toBe(42.5)
    expect(store.getState().currentTime).toBe(42.5)
  })

  it('seekToSection saute au début de la section et la sélectionne', () => {
    store.getState().seekToSection('chorus1')

    expect(Tone.Transport.seconds).toBe(48)
    const state = store.getState()
    expect(state.currentTime).toBe(48)
    expect(state.activeSectionId).toBe('chorus1')
    expect(state.selectedSectionId).toBe('chorus1')
    expect(state.queuedSectionId).toBeNull()
  })

  it('seekToSection ignore un identifiant inconnu', () => {
    store.getState().seek(10)
    store.getState().seekToSection('section-fantome')

    expect(Tone.Transport.seconds).toBe(10)
  })

  it('queueSection saute immédiatement à l’arrêt, met en file pendant la lecture', async () => {
    // À l'arrêt : saut direct, quel que soit le mode de navigation.
    store.getState().queueSection('chorus1')
    expect(Tone.Transport.seconds).toBe(48)
    expect(store.getState().queuedSectionId).toBeNull()

    // En lecture, mode 'finish_first' (défaut) : mise en file.
    await store.getState().togglePlay()
    store.getState().queueSection('verse1')

    expect(store.getState().queuedSectionId).toBe('verse1')
    expect(store.getState().selectedSectionId).toBe('verse1')
    expect(Tone.Transport.seconds).toBe(48)
  })

  /**
   * Seule assertion de comportement modifiée par le Lot 5, et volontairement.
   *
   * Un saut pendant la lecture passe désormais par le raccord : le master
   * descend au silence, la tête de lecture bouge, le master remonte. Le
   * déplacement arrive donc 25 ms après l'ordre au lieu d'être synchrone.
   * L'écart est en dessous du seuil de perception, et c'est le prix du clic en
   * moins — voir `SPLICE_FADE_SECONDS`. À l'arrêt, rien n'a changé : le test
   * précédent le vérifie toujours sans avancer la moindre minuterie.
   */
  it('queueSection saute immédiatement en mode "immediate", après le raccord', async () => {
    store.setState({ settings: { ...store.getState().settings, section_nav_mode: 'immediate' } })
    await store.getState().togglePlay()

    vi.useFakeTimers()
    try {
      store.getState().queueSection('chorus1')

      expect(store.getState().queuedSectionId).toBeNull()
      expect(store.getState().currentTime).toBe(48)

      vi.advanceTimersByTime(25)
      expect(Tone.Transport.seconds).toBe(48)
    } finally {
      vi.useRealTimers()
    }
  })

  it('_updateTime met à jour la section active à partir de la position du Transport', () => {
    Tone.Transport.seconds = 60
    store.getState()._updateTime()

    expect(store.getState().activeSectionId).toBe('chorus1')
    expect(store.getState().currentTime).toBe(60)
  })

  it('_updateTime arrête tout quand la fin du chant est atteinte', async () => {
    await store.getState().togglePlay()
    Tone.Transport.seconds = 195

    store.getState()._updateTime()

    const state = store.getState()
    expect(state.isPlaying).toBe(false)
    expect(state.currentTime).toBe(0)
    expect(state.activeSectionId).toBeNull()
    expect(Tone.Transport.seconds).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 4. Mute
// ---------------------------------------------------------------------------

describe('stems dormants', () => {
  // Sur une machine à l'étroit, un stem coupé n'est pas décodé au chargement :
  // ses deux cents mégaoctets ne serviraient à personne. Le démuter est le
  // moment, et le seul, où aller le chercher se justifie.
  beforeEach(() => {
    annoncerMemoire(4)
  })

  it('laisse dormir la voix coupée par défaut', async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
    await new Promise((r) => setTimeout(r, 20))

    expect(store.getState().stems.vocals.muted).toBe(true)
    expect(store.getState().pendingStems).toEqual(['vocals'])
  })

  it('la réveille quand on la démute', async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
    await new Promise((r) => setTimeout(r, 20))

    store.getState().toggleMute('vocals')
    await waitUntilAllStems(store)

    expect(store.getState().pendingStems).toEqual([])
    expect(channel('vocals').mute).toBe(false)
  })

  it('la réveille aussi quand on la met en solo', async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
    await new Promise((r) => setTimeout(r, 20))

    store.getState().toggleSolo('vocals')
    await waitUntilAllStems(store)

    expect(store.getState().pendingStems).toEqual([])
  })

  it('ne réveille rien quand on coupe une autre tranche', async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilReady(store)
    await new Promise((r) => setTimeout(r, 20))

    store.getState().toggleMute('drums')
    await new Promise((r) => setTimeout(r, 20))

    // La voix est toujours coupée : rien ne justifie de la décoder.
    expect(store.getState().pendingStems).toEqual(['vocals'])
  })
})

describe('toggleMute', () => {
  beforeEach(async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilAllStems(store)
  })

  it('coupe et rétablit un stem, nœud compris', () => {
    store.getState().toggleMute('drums')

    expect(store.getState().stems.drums.muted).toBe(true)
    expect(channel('drums').mute).toBe(true)

    store.getState().toggleMute('drums')

    expect(store.getState().stems.drums.muted).toBe(false)
    expect(channel('drums').mute).toBe(false)
  })

  it('restaure le volume du stem au démutage', () => {
    store.getState().setStemVolume('bass', 35)
    store.getState().toggleMute('bass')
    store.getState().toggleMute('bass')

    const node = channel('bass')
    expect(node.mute).toBe(false)
    expect(node.volume.value).toBeCloseTo(Tone.gainToDb(0.35), 5)
  })

  it('setStemVolume n’écrit pas dans le nœud d’un stem muté', () => {
    const before = channel('vocals').volume.value

    store.getState().setStemVolume('vocals', 20)

    // CARACTÉRISATION : le volume est mémorisé dans l'état mais pas appliqué au
    // nœud tant que le stem est muté — `recalculateMutes` s'en chargera au
    // démutage. Comportement volontaire, mais implicite.
    expect(store.getState().stems.vocals.volume).toBe(20)
    expect(channel('vocals').volume.value).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// 5. Solo
// ---------------------------------------------------------------------------

describe('toggleSolo', () => {
  beforeEach(async () => {
    await store.getState().loadSong(makeSong())
    await waitUntilAllStems(store)
  })

  it('un solo coupe tous les autres stems sans modifier leur état "muted"', () => {
    store.getState().toggleSolo('piano')

    const state = store.getState()
    expect(channel('piano').mute).toBe(false)
    for (const name of ALL_STEMS.filter((n) => n !== 'piano')) {
      expect(channel(name).mute, `${name} devrait être coupé`).toBe(true)
      // L'état logique est préservé : seul le nœud est coupé.
      expect(state.stems[name].muted).toBe(name === 'vocals')
    }
  })

  it('lever le solo rétablit l’état de mute d’origine', () => {
    store.getState().toggleSolo('piano')
    store.getState().toggleSolo('piano')

    expect(channel('vocals').mute).toBe(true) // muté par défaut
    expect(channel('drums').mute).toBe(false)
    expect(channel('piano').mute).toBe(false)
  })

  it('deux solos simultanés laissent passer les deux stems', () => {
    store.getState().toggleSolo('drums')
    store.getState().toggleSolo('bass')

    expect(channel('drums').mute).toBe(false)
    expect(channel('bass').mute).toBe(false)
    expect(channel('piano').mute).toBe(true)
  })

  it('un stem à la fois muté et en solo reste coupé', () => {
    store.getState().toggleSolo('vocals') // vocals est muté par défaut

    expect(channel('vocals').mute).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 6. Changement de chant — le scénario qui fuit
// ---------------------------------------------------------------------------

describe('changement de chant', () => {
  it('libère intégralement le graphe du chant précédent', async () => {
    await store.getState().loadSong(makeSong({ id: 'a' }))
    await waitUntilAllStems(store)

    const premierGraphe = graph()
    const firstNodes = [
      ...ALL_STEMS.map((n) => asNode(premierGraphe.channel(n))),
      asNode(premierGraphe.master),
    ]

    await store.getState().loadSong(makeSong({ id: 'b' }))
    await waitUntilAllStems(store)

    for (const node of firstNodes) {
      expect(node.disposed, 'un nœud du chant précédent survit').toBe(true)
    }

    // Après le second chargement, seuls les PanVol et le Volume du chant
    // courant sont vivants.
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
  })

  it('libère les PanVol et le Volume après dix chargements successifs', async () => {
    for (let i = 0; i < 10; i++) {
      await store.getState().loadSong(makeSong({ id: `song-${i}` }))
      await waitUntilAllStems(store)
    }

    expect(toneRegistry().created('PanVol')).toBe(60)
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
  })

  /**
   * DÉFAUT DU LOT 0 — CORRIGÉ AU LOT 2.
   *
   * L'ancien `loadSong` créait un conteneur `Tone.Players` qu'il ne conservait
   * nulle part : seuls les `Player` enfants étaient disposés au chant suivant.
   * `Players.dispose()` — qui appelle `this._buffers.dispose()`, seul chemin de
   * libération DÉTERMINISTE des `AudioBuffer` décodés — n'était donc jamais
   * exécuté, et les centaines de Mo de PCM d'un chant n'étaient rendues que si
   * le ramasse-miettes voulait bien collecter le conteneur devenu inaccessible.
   *
   * Le conteneur appartient désormais à `StemGraph`, dont l'unique `dispose()`
   * le libère avec le reste du graphe. Ce test est l'inverse exact de celui du
   * Lot 0 : plus aucun conteneur ne survit à son chant.
   */
  it('ne laisse survivre que le conteneur Players du chant courant', async () => {
    for (let i = 0; i < 10; i++) {
      await store.getState().loadSong(makeSong({ id: `song-${i}` }))
      await waitUntilAllStems(store)
    }

    // Deux conteneurs par chant depuis le Lot 4, un par vague. Ce qui est
    // vérifié reste le même : aucun conteneur ne survit à son chant.
    expect(toneRegistry().created('Players')).toBe(20)
    expect(toneRegistry().disposed('Players')).toBe(18)
    expect(toneRegistry().alive('Players')).toBe(2)
  })

  /**
   * Le critère chiffré du Lot 2 : après dix chargements, le nombre d'objets
   * Tone vivants vaut exactement le nombre d'objets d'un seul chant — un
   * conteneur, six players enfants, six canaux, un nœud de fondu.
   */
  it('après dix chargements, seuls les objets du chant courant sont vivants', async () => {
    for (let i = 0; i < 10; i++) {
      await store.getState().loadSong(makeSong({ id: `song-${i}` }))
      await waitUntilAllStems(store)
    }

    // Deux conteneurs, mais toujours six players enfants : le découpage en
    // vagues répartit les stems, il n'en duplique aucun.
    expect(toneRegistry().alive('Players')).toBe(2)
    expect(toneRegistry().alive('Player')).toBe(6)
    expect(toneRegistry().alive('PanVol')).toBe(6)
    expect(toneRegistry().alive('Volume')).toBe(1)
  })

  it('en cours de lecture, effectue un fondu de sortie avant de basculer', async () => {
    await store.getState().loadSong(makeSong({ id: 'a' }))
    await waitUntilReady(store)
    await store.getState().togglePlay()

    const previousFade = master()

    await store.getState().loadSong(makeSong({ id: 'b' }))
    await waitUntilReady(store)

    expect(asParam(previousFade.volume).rampCalls).toContainEqual({ value: -60, duration: 1 })
    expect(store.getState().isPlaying).toBe(false)
  })

  it('un chargement annulé par un second ne pollue pas l’état final', async () => {
    Tone.setToneLoadMode('manual')

    const firstLoad = store.getState().loadSong(makeSong({ id: 'lent' }))
    await flushMicrotasks()

    const secondLoad = store.getState().loadSong(makeSong({ id: 'rapide', duration: 120 }))
    await flushMicrotasks()

    await Tone.drainToneLoads()
    await Promise.all([firstLoad, secondLoad])
    await waitUntilReady(store)

    const state = store.getState()
    expect(state.currentSongId).toBe('rapide')
    expect(state.duration).toBe(120)
  })
})

// ---------------------------------------------------------------------------
// 7. Volume master
// ---------------------------------------------------------------------------

describe('setMasterVolume', () => {
  it('écrit sur la destination Tone et dans l’état', () => {
    store.getState().setMasterVolume(50)

    expect(store.getState().masterVolume).toBe(50)
    expect(Tone.Destination.volume.value).toBeCloseTo(Tone.gainToDb(0.5), 5)
  })

  it('à 0, coupe réellement le son (-Infinity dB)', () => {
    store.getState().setMasterVolume(0)

    expect(Tone.Destination.volume.value).toBe(-Infinity)
  })
})
