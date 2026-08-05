/**
 * Mock Tone.js pour les tests.
 *
 * Principe directeur : **ce mock ne simule pas l'audio, seulement le cycle de
 * vie des objets** (créé → connecté → disposé) et les commandes envoyées au
 * Transport. Il permet de vérifier qu'on ne fuit pas de nœuds, que le graphe
 * est câblé, et que les bonnes commandes partent au bon moment — pas que le
 * son est juste. Toute assertion sur la qualité sonore serait un faux-semblant.
 *
 * Registre : chaque instance créée s'y inscrit, ce qui rend les fuites
 * détectables (`toneRegistry().alive('Player')`).
 */

/** Durée par défaut du buffer simulé d'un stem, en secondes. */
export const MOCK_STEM_DURATION = 187.5

// ---------------------------------------------------------------------------
// Registre d'instances
// ---------------------------------------------------------------------------

interface RegistryEntry {
  type: string
  instance: MockNode
}

const registry: RegistryEntry[] = []

function register(type: string, instance: MockNode): void {
  registry.push({ type, instance })
}

export function toneRegistry() {
  const match = (type?: string) => (e: RegistryEntry) => !type || e.type === type
  return {
    /** Nombre d'instances créées depuis le dernier reset. */
    created: (type?: string) => registry.filter(match(type)).length,
    /** Nombre d'instances dont `dispose()` a été appelé. */
    disposed: (type?: string) => registry.filter(match(type)).filter((e) => e.instance.disposed).length,
    /** Instances créées mais jamais disposées — une fuite si non nulle en fin de test. */
    alive: (type?: string) => registry.filter(match(type)).filter((e) => !e.instance.disposed).length,
    instances: (type: string) => registry.filter(match(type)).map((e) => e.instance),
  }
}

// ---------------------------------------------------------------------------
// Chargement asynchrone contrôlable
// ---------------------------------------------------------------------------

let loadDelayMs = 0
let manualLoads: Array<() => void> = []
let loadMode: 'auto' | 'manual' = 'auto'

/**
 * Contrôle le moment où les buffers simulés se déclarent chargés.
 * - `auto` (défaut) : après `delayMs` via setTimeout.
 * - `manual` : jamais, jusqu'à `flushToneLoads()`. Sert à tester les états
 *   intermédiaires (annulation d'un chargement en cours, par exemple).
 */
export function setToneLoadMode(mode: 'auto' | 'manual', delayMs = 0): void {
  loadMode = mode
  loadDelayMs = delayMs
}

/** Déclenche tous les chargements en attente (mode `manual`). */
export function flushToneLoads(): void {
  const pending = manualLoads
  manualLoads = []
  pending.forEach((fn) => fn())
}

function scheduleLoad(done: () => void): void {
  if (loadMode === 'manual') {
    manualLoads.push(done)
    return
  }
  setTimeout(done, loadDelayMs)
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/**
 * Paramètre automatisable. `rampTo` applique la valeur immédiatement — c'est
 * une simplification assumée : les tests observent l'intention (« une rampe
 * vers -60 dB en 1 s a été demandée »), pas l'interpolation.
 */
export class MockParam {
  value: number
  readonly rampCalls: Array<{ value: number; duration: number }> = []

  constructor(value = 0) {
    this.value = value
  }

  rampTo(value: number, duration = 0): this {
    this.rampCalls.push({ value, duration })
    this.value = value
    return this
  }

  setValueAtTime(value: number): this {
    this.value = value
    return this
  }

  cancelScheduledValues(): this {
    return this
  }

  linearRampToValueAtTime(value: number): this {
    this.value = value
    return this
  }
}

/** Nœud générique : tout ce que les slices appellent sur un objet Tone. */
export class MockNode {
  disposed = false
  readonly connections: unknown[] = []

  volume = new MockParam(0)
  pan = new MockParam(0)
  wet = new MockParam(1)
  frequency = new MockParam(440)
  detune = new MockParam(0)

  mute = false
  loop = false
  loopStart = 0
  loopEnd = 0
  min = 0
  max = 1
  playbackRate = 1

  constructor(type = 'Node') {
    register(type, this)
  }

  /** Comme Tone.js, `connect()` renvoie **la source**, ce qui rend `new X().connect(y)` chaînable. */
  connect(destination: unknown): this {
    this.connections.push(destination)
    return this
  }

  disconnect(): this {
    this.connections.length = 0
    return this
  }

  chain(...nodes: unknown[]): this {
    this.connections.push(...nodes)
    return this
  }

  toDestination(): this {
    this.connections.push('destination')
    return this
  }

  dispose(): this {
    this.disposed = true
    return this
  }

  /** Arguments de chaque `start()`. Sert à vérifier *quand* une source démarre. */
  readonly startCalls: unknown[][] = []
  stopCalls = 0

  start(...args: unknown[]): this {
    this.startCalls.push(args)
    return this
  }

  stop(): this {
    this.stopCalls += 1
    return this
  }

  sync(): this {
    return this
  }

  unsync(): this {
    return this
  }

  set(): this {
    return this
  }

  // Déclarés comme propriétés : leur type accepte des notes (ce que les tests
  // ont besoin de redéfinir) sans que le corps ait à nommer un argument inutilisé.
  triggerAttack: (...notes: unknown[]) => void = () => {}
  triggerRelease: (...notes: unknown[]) => void = () => {}
  triggerAttackRelease: (...args: unknown[]) => void = () => {}
  releaseAll: () => void = () => {}
}

export class Player extends MockNode {
  loaded = false
  buffer = { duration: MOCK_STEM_DURATION, loaded: false }
  autostart = false
  fadeIn = 0
  fadeOut = 0

  constructor(options?: string | { url?: string; onload?: () => void; [k: string]: unknown }) {
    super('Player')
    const onload = typeof options === 'object' ? options?.onload : undefined
    if (typeof options === 'object' && options) {
      if (typeof options.loop === 'boolean') this.loop = options.loop
      if (typeof options.fadeIn === 'number') this.fadeIn = options.fadeIn
    }
    scheduleLoad(() => {
      this.loaded = true
      this.buffer.loaded = true
      onload?.()
    })
  }
}

export class Players extends MockNode {
  loaded = false
  /** URLs reçues à la construction : c'est là qu'on voit si le cache a servi. */
  readonly urls: Record<string, string>
  private readonly _players = new Map<string, Player>()

  constructor(options: { urls: Record<string, string>; onload?: () => void; [k: string]: unknown }) {
    super('Players')
    this.urls = { ...(options.urls ?? {}) }
    // Les Player enfants sont créés immédiatement et déjà chargés : c'est le
    // conteneur qui porte l'asynchronisme, comme dans Tone.js.
    for (const name of Object.keys(options.urls ?? {})) {
      const child = new Player()
      child.loaded = true
      child.buffer = { duration: MOCK_STEM_DURATION, loaded: true }
      this._players.set(name, child)
    }
    scheduleLoad(() => {
      this.loaded = true
      options.onload?.()
    })
  }

  player(name: string): Player {
    const found = this._players.get(name)
    if (!found) throw new Error(`Players: aucun player nommé "${name}"`)
    return found
  }

  override dispose(): this {
    this._players.forEach((p) => p.dispose())
    return super.dispose()
  }
}

// Nœuds sans comportement propre : seul leur cycle de vie compte.
/**
 * Le `Panner` interne d'un `PanVol`.
 *
 * Reproduit les valeurs par défaut de Tone — `channelCount: 1`,
 * `channelCountMode: 'explicit'` — qui replient chaque stem en mono. Le graphe
 * les corrige à la construction ; sans ce nœud dans le mock, la correction ne
 * serait vérifiable qu'à l'oreille.
 */
class MockPanner {
  channelCount = 1
  channelCountMode: 'max' | 'clamped-max' | 'explicit' = 'explicit'
}

export class PanVol extends MockNode {
  /** Privé côté Tone, atteint par `StemGraph.forcerStereo`. */
  readonly _panner = new MockPanner()

  constructor(pan = 0, volume = 0) {
    super('PanVol')
    this.pan = new MockParam(pan)
    this.volume = new MockParam(volume)
  }
}

export class Volume extends MockNode {
  constructor(volume = 0) {
    super('Volume')
    this.volume = new MockParam(volume)
  }
}

/** Source de bruit du test de son. `type` est lu par les tests du pré-vol. */
export class Noise extends MockNode {
  type: string

  constructor(options?: string | { type?: string }) {
    super('Noise')
    this.type = (typeof options === 'string' ? options : options?.type) ?? 'white'
  }
}

/**
 * Vumètre. Rend un niveau réglable par les tests plutôt qu'une vraie mesure :
 * ce qui doit être vérifié, c'est que l'interface lit le mètre au bon moment,
 * pas que Tone sache calculer des décibels.
 */
export class Meter extends MockNode {
  static niveau = -Infinity

  constructor() {
    super('Meter')
  }

  getValue(): number {
    return Meter.niveau
  }
}

export class PolySynth extends MockNode {
  constructor() {
    super('PolySynth')
  }
}
export class Synth extends MockNode {
  constructor() {
    super('Synth')
  }
}
export class Filter extends MockNode {
  constructor() {
    super('Filter')
  }
}
export class Chorus extends MockNode {
  constructor() {
    super('Chorus')
  }
}
export class Reverb extends MockNode {
  constructor() {
    super('Reverb')
  }
}
export class FeedbackDelay extends MockNode {
  constructor() {
    super('FeedbackDelay')
  }
}
export class LFO extends MockNode {
  constructor() {
    super('LFO')
  }
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export interface ScheduledEvent {
  id: number
  time: number
  callback: () => void
}

class MockTransport {
  seconds = 0
  state: 'started' | 'stopped' | 'paused' = 'stopped'
  loop = false
  loopStart = 0
  loopEnd = 0
  bpm = new MockParam(120)

  readonly calls = { start: 0, stop: 0, pause: 0, cancel: 0 }
  scheduled: ScheduledEvent[] = []

  private nextId = 1

  start(): this {
    this.calls.start += 1
    this.state = 'started'
    return this
  }

  /** Comme Tone.js : `stop()` remet la tête de lecture à zéro. */
  stop(): this {
    this.calls.stop += 1
    this.state = 'stopped'
    this.seconds = 0
    return this
  }

  pause(): this {
    this.calls.pause += 1
    this.state = 'paused'
    return this
  }

  cancel(): this {
    this.calls.cancel += 1
    this.scheduled = []
    return this
  }

  schedule(callback: () => void, time: number): number {
    const id = this.nextId++
    this.scheduled.push({ id, time, callback })
    return id
  }

  clear(id: number): this {
    this.scheduled = this.scheduled.filter((e) => e.id !== id)
    return this
  }

  setLoopPoints(start: number, end: number): this {
    this.loopStart = start
    this.loopEnd = end
    return this
  }

  reset(): void {
    this.seconds = 0
    this.state = 'stopped'
    this.loop = false
    this.loopStart = 0
    this.loopEnd = 0
    this.bpm = new MockParam(120)
    this.calls.start = 0
    this.calls.stop = 0
    this.calls.pause = 0
    this.calls.cancel = 0
    this.scheduled = []
  }
}

export const Transport = new MockTransport()

export const Destination = {
  volume: new MockParam(0),
  mute: false,
}

// ---------------------------------------------------------------------------
// Contexte audio
// ---------------------------------------------------------------------------

/**
 * Le `AudioContext` brut, tel que `SortieAudio` le voit.
 *
 * Il porte ce qui rend la résilience audio testable : un état qu'on peut faire
 * tomber à `suspended` depuis un test, et un `resume()` dont on peut compter
 * les appels ou forcer l'échec.
 */
export class MockAudioContext {
  state: 'running' | 'suspended' | 'interrupted' | 'closed' = 'running'
  resumeCalls = 0
  /** Quand vrai, `resume()` rejette — le cas du réveil sans geste utilisateur. */
  refuseResume = false

  private readonly abonnes = new Set<() => void>()

  addEventListener(type: string, handler: () => void): void {
    if (type === 'statechange') this.abonnes.add(handler)
  }

  removeEventListener(_type: string, handler: () => void): void {
    this.abonnes.delete(handler)
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1
    if (this.refuseResume) throw new Error('resume refusé sans geste utilisateur')
    this.passerA('running')
  }

  /** Force un état et prévient les abonnés, comme le ferait le navigateur. */
  passerA(etat: MockAudioContext['state']): void {
    this.state = etat
    this.abonnes.forEach((handler) => handler())
  }

  reset(): void {
    this.state = 'running'
    this.resumeCalls = 0
    this.refuseResume = false
    this.abonnes.clear()
  }
}

export const rawContext = new MockAudioContext()

export function getContext() {
  return { rawContext }
}

// ---------------------------------------------------------------------------
// Fonctions de module
// ---------------------------------------------------------------------------

let startCalls = 0

export async function start(): Promise<void> {
  startCalls += 1
}

export function toneStartCalls(): number {
  return startCalls
}

export async function loaded(): Promise<void> {}

/** Conversion identique à Tone.js : gain 0 → -Infinity dB. */
export function gainToDb(gain: number): number {
  return 20 * Math.log10(gain)
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

export function now(): number {
  return Transport.seconds
}

export function getDestination() {
  return Destination
}

export function getTransport() {
  return Transport
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/** À appeler dans un `beforeEach`. Remet registre, Transport et compteurs à zéro. */
export function resetToneMock(): void {
  registry.length = 0
  manualLoads = []
  loadMode = 'auto'
  loadDelayMs = 0
  startCalls = 0
  Transport.reset()
  Destination.volume = new MockParam(0)
  Destination.mute = false
  Meter.niveau = -Infinity
  rawContext.reset()
}
