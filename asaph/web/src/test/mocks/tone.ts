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
    /**
     * Instances d'un type. Le paramètre générique évite un `as` sur chaque
     * appel quand le test lit une propriété propre à la sous-classe
     * (`GrainPlayer.detune`, par exemple).
     */
    instances: <T extends MockNode = MockNode>(type: string) =>
      registry.filter(match(type)).map((e) => e.instance) as T[],
  }
}

// ---------------------------------------------------------------------------
// Chargement asynchrone contrôlable
// ---------------------------------------------------------------------------

let loadDelayMs = 0
let manualLoads: Array<() => void> = []
let loadMode: 'auto' | 'manual' = 'auto'
let downloads = 0
/** Les URLs téléchargées, dans l'ordre. Permet de compter par famille. */
const urlsTelechargees: string[] = []
let bufferDuration = MOCK_STEM_DURATION
const chargementsRates = new Set<string>()

/**
 * Nombre de téléchargements effectifs depuis le dernier reset.
 *
 * À préférer au décompte d'instances de `ToneAudioBuffer` : Tone.js en crée une
 * par lecteur même quand tous se partagent le même fichier, si bien que compter
 * les instances reviendrait à compter des requêtes qui n'existent pas.
 */
export function toneDownloads(filtre?: (url: string) => boolean): number {
  return filtre ? urlsTelechargees.filter(filtre).length : downloads
}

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

/**
 * Fait échouer le chargement de cette URL, comme un pad supprimé du disque
 * pendant qu'un pack le référence encore.
 */
export function failToneLoad(url: string): void {
  chargementsRates.add(url)
}

/**
 * Durée des buffers simulés créés ensuite, en secondes.
 *
 * Sert aux tests qui raisonnent sur la mémoire occupée : un pad du commerce
 * dure un quart d'heure, et c'est cette durée-là, pas le nombre de fichiers,
 * qui décide de ce qu'on peut garder décodé.
 */
export function setToneBufferDuration(seconds: number): void {
  bufferDuration = seconds
}

/** Déclenche tous les chargements en attente (mode `manual`). */
export function flushToneLoads(): void {
  const pending = manualLoads
  manualLoads = []
  pending.forEach((fn) => fn())
}

/**
 * Déroule les chargements en attente jusqu'à ce qu'il n'en reste plus.
 *
 * Les stems d'un chant se décodent **en série** — chacun n'est demandé qu'une
 * fois le précédent arrivé, pour ne pas saturer le processeur. Un seul
 * `flushToneLoads()` n'en libère donc qu'un, et il faut rendre la main entre
 * deux tours pour que le suivant ait le temps de s'inscrire.
 *
 * `maxTours` borne le nombre de vagues libérées : un test qui veut laisser une
 * vague tardive en vol s'en sert pour ne relâcher que la première.
 */
export async function drainToneLoads(maxTours = 50): Promise<void> {
  for (let tour = 0; tour < maxTours && manualLoads.length > 0; tour += 1) {
    flushToneLoads()
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  }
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

  /** Variadique : les sous-classes qui redéfinissent `set()` prennent un argument. */
  set(..._args: unknown[]): this {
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

/**
 * Buffer audio, avec le piège de Tone.js reproduit tel quel.
 *
 * Ce piège : un buffer qui en recopie un autre **pas encore chargé** ne peut
 * pas attendre, alors il s'inscrit sur le `onload` de la source — en écrasant
 * ce qui s'y trouvait. Sur un pad granulaire, où quatre couches se branchent
 * sur le même buffer, seule la dernière est donc prévenue, et le `onload` que
 * l'appelant avait posé a disparu au passage.
 *
 * Un mock qui se contenterait de partager la référence rendrait le pad muet en
 * production tout en gardant les tests au vert : c'est exactement ce qui est
 * arrivé.
 */
export class ToneAudioBuffer extends MockNode {
  loaded = false
  duration = bufferDuration
  url: string | undefined
  /** Publique et réassignable, comme dans Tone.js — c'est tout le problème. */
  onload: ((buffer: ToneAudioBuffer) => void) | undefined

  constructor(source?: string | ToneAudioBuffer, onload?: (buffer: ToneAudioBuffer) => void) {
    super('ToneAudioBuffer')
    this.onload = onload
    if (source instanceof ToneAudioBuffer) this.set(source)
    else if (typeof source === 'string') void this.load(source)
  }

  /** Un téléchargement, et un seul par appel. Compté par `toneDownloads()`. */
  load(url: string): Promise<this> {
    this.url = url
    downloads += 1
    urlsTelechargees.push(url)
    return new Promise((resolve, reject) => {
      scheduleLoad(() => {
        if (chargementsRates.has(url)) {
          reject(new Error(`Fichier introuvable : ${url}`))
          return
        }
        this.loaded = true
        this.onload?.(this)
        resolve(this)
      })
    })
  }

  /**
   * Recopie un autre buffer. L'URL suit tout de suite — les tests s'en servent
   * pour savoir quel fichier une couche est censée lire — mais le son, lui,
   * n'arrive qu'au chargement, et seulement pour le dernier inscrit.
   */
  set(source: ToneAudioBuffer): this {
    this.url = source.url
    if (source.loaded) {
      this.duration = source.duration
      this.loaded = true
    } else {
      source.onload = () => {
        this.set(source)
        this.onload?.(this)
      }
    }
    return this
  }
}

/**
 * Lecteur granulaire du pad fichier.
 *
 * `detune` est un nombre nu et non un `MockParam` : c'est le contrat de la
 * vraie classe Tone.js, et c'est justement ce qui oblige `GranularPad` à ramper
 * son glissando à la main. Un mock qui offrirait `detune.rampTo()` masquerait
 * la contrainte que le code de production doit contourner.
 */
export class GrainPlayer extends MockNode {
  /**
   * Comme dans Tone.js : une copie privée, **pas** la référence partagée. C'est
   * elle qui doit recevoir le son pour que la couche s'entende.
   */
  readonly buffer: ToneAudioBuffer
  detune = 0
  grainSize = 0.2
  overlap = 0.1

  constructor(
    options?: string | { url?: string | ToneAudioBuffer; onload?: () => void; [k: string]: unknown },
  ) {
    super('GrainPlayer')
    const opts = typeof options === 'object' && options ? options : {}
    const source = typeof options === 'string' ? options : opts.url

    this.buffer = new ToneAudioBuffer(source, opts.onload as (() => void) | undefined)

    if (typeof opts.loop === 'boolean') this.loop = opts.loop
    if (typeof opts.playbackRate === 'number') this.playbackRate = opts.playbackRate
    if (typeof opts.detune === 'number') this.detune = opts.detune
    if (typeof opts.grainSize === 'number') this.grainSize = opts.grainSize
    if (typeof opts.overlap === 'number') this.overlap = opts.overlap
    if (typeof opts.volume === 'number') this.volume.value = opts.volume
  }

  /** Le fichier lu par cette couche. Sert aux tests à l'identifier. */
  get url(): string | undefined {
    return this.buffer.url
  }

  /** Vrai seulement si le son est réellement parvenu jusqu'à cette couche. */
  get loaded(): boolean {
    return this.buffer.loaded
  }

  override dispose(): this {
    this.buffer.dispose()
    return super.dispose()
  }
}

export class Gain extends MockNode {
  gain: MockParam

  constructor(value = 1) {
    super('Gain')
    this.gain = new MockParam(value)
  }
}

export class Players extends MockNode {
  loaded = false
  /**
   * URLs reçues à la construction : c'est là qu'on voit si le cache a servi.
   *
   * Le conteneur reçoit des buffers déjà décodés — ils sont chargés un par un
   * en amont — mais chacun porte l'URL dont il vient, et c'est elle qui
   * intéresse les tests.
   */
  readonly urls: Record<string, string>
  private readonly _players = new Map<string, Player>()

  constructor(options: {
    urls: Record<string, string | ToneAudioBuffer>
    onload?: () => void
    [k: string]: unknown
  }) {
    super('Players')
    const entrees = Object.entries(options.urls ?? {})
    this.urls = Object.fromEntries(
      entrees.map(([name, source]) => [
        name,
        source instanceof ToneAudioBuffer ? (source.url ?? '') : source,
      ]),
    )
    // Les Player enfants sont créés immédiatement et déjà chargés : c'est le
    // conteneur qui porte l'asynchronisme, comme dans Tone.js.
    for (const [name] of entrees) {
      const child = new Player()
      child.loaded = true
      child.buffer = { duration: MOCK_STEM_DURATION, loaded: true }
      this._players.set(name, child)
    }
    // Tone ne rappelle pas `onload` pour des buffers déjà chargés ; le
    // conteneur, lui, est prêt tout de suite. Le mock dit la même chose.
    const toutDejaLa = entrees.every(([, source]) => source instanceof ToneAudioBuffer)
    if (toutDejaLa && entrees.length > 0) {
      this.loaded = true
      return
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

/**
 * Sampler polyphonique, tel que le kit de batterie s'en sert.
 *
 * Il retient chaque `triggerAttack` avec sa note, son instant et sa vélocité.
 * C'est tout ce qu'un test peut honnêtement vérifier : que la bonne couche part
 * au bon moment avec la bonne force. Que le son en sorte juste ne se vérifie
 * qu'à l'oreille.
 */
export interface Frappe {
  note: number | string
  time: number
  velocity: number
  /**
   * Secondes, pour une note qui a une fin. `undefined` pour une frappe.
   *
   * C'est ce qui distingue les deux moteurs : une frappe s'éteint toute seule,
   * une corde de basse sonne tant qu'on ne l'étouffe pas.
   */
  duration?: number
}

export class Sampler extends MockNode {
  /** Notes effectivement chargées, telles qu'elles ont été déclarées. */
  readonly notes: string[]
  readonly frappes: Frappe[] = []

  /**
   * L'enveloppe demandée, retenue telle quelle.
   *
   * Le double ne fabrique pas de son, donc il ne peut pas prouver qu'une note
   * monte doucement. Il peut en revanche prouver que l'enveloppe a bien été
   * **demandée** — et c'est ce qui manquait le jour où la basse a dû cesser de
   * s'entendre partir.
   */
  readonly enveloppe: { attack?: unknown; release?: unknown; curve?: unknown }

  constructor(options?: { urls?: Record<string, unknown>; [k: string]: unknown }) {
    super('Sampler')
    this.notes = Object.keys(options?.urls ?? {})
    this.enveloppe = {
      attack: options?.attack,
      release: options?.release,
      curve: options?.curve,
    }
    this.triggerAttack = (...args: unknown[]) => {
      this.frappes.push({
        note: args[0] as number | string,
        time: (args[1] as number) ?? 0,
        velocity: (args[2] as number) ?? 1,
      })
    }
    // `(note, durée, instant, vélocité)` — l'ordre de Tone, où la durée
    // s'insère en deuxième et décale tout le reste.
    this.triggerAttackRelease = (...args: unknown[]) => {
      this.frappes.push({
        note: args[0] as number | string,
        duration: args[1] as number,
        time: (args[2] as number) ?? 0,
        velocity: (args[3] as number) ?? 1,
      })
    }
  }
}

/**
 * Séquence d'évènements arrimée au Transport.
 *
 * Le mock ne simule pas l'horloge : il retient les évènements et permet de les
 * déclencher à la main (`jouerA`). Ce qu'un test doit pouvoir prouver, c'est
 * que la bonne liste d'instants a été programmée et que le rappel frappe la
 * bonne pièce — pas que Tone.js sache compter le temps.
 */
export class Part<T extends { time: number } = { time: number }> extends MockNode {
  readonly events: T[]
  private readonly callback: (time: number, value: T) => void

  constructor(callback: (time: number, value: T) => void, events: T[] = []) {
    super('Part')
    this.callback = callback
    this.events = [...events].sort((a, b) => a.time - b.time)
  }

  get length(): number {
    return this.events.length
  }

  /** Déclenche tous les évènements de `[from, to[`, comme le ferait le Transport. */
  jouerA(from: number, to: number): void {
    for (const evenement of this.events) {
      if (evenement.time >= from && evenement.time < to) {
        this.callback(evenement.time, evenement)
      }
    }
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

/** Panoramique autonome — celui de l'écoute comparée, pas celui d'un PanVol. */
export class Panner extends MockNode {
  readonly pan: MockParam

  constructor(pan = 0) {
    super('Panner')
    this.pan = new MockParam(pan)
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
  /** Les réglages demandés. Même raison que `Sampler.enveloppe`. */
  readonly reglages: Record<string, unknown>

  constructor(options?: Record<string, unknown>) {
    super('Filter')
    this.reglages = { ...(options ?? {}) }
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
  downloads = 0
  urlsTelechargees.length = 0
  bufferDuration = MOCK_STEM_DURATION
  chargementsRates.clear()
  startCalls = 0
  Transport.reset()
  Destination.volume = new MockParam(0)
  Destination.mute = false
  Meter.niveau = -Infinity
  rawContext.reset()
}
