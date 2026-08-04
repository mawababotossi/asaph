/**
 * Le moteur audio : machine à états, propriétaire exclusif de Tone.js.
 *
 *     idle ──load()──► loading ──► ready ──start()──► playing
 *       ▲                 │           ▲                  │
 *       └──── unload() ───┴───────────┴─── pause() ──────┘
 *
 * Une commande hors séquence (`start()` sans chant chargé) est ignorée, pas
 * levée : le moteur est piloté par une interface tactile pendant un culte, où
 * une maladresse ne doit jamais produire d'erreur visible.
 *
 * Le moteur ne sait rien des sections, des cues ni des setlists. Il émet la
 * position de lecture ; le store en dérive ce qui a du sens pour l'application.
 */

import * as Tone from 'tone'

import { StemGraph } from './StemGraph'
import { LoadAbortedError, loadStems } from './SongLoader'
import { PAUSE_FADE_SECONDS, SILENCE_DB } from './types'
import type {
  EngineEvent,
  EnginePayloads,
  EngineState,
  Handler,
  LoadOptions,
  LoadResult,
  SongAssets,
  StemName,
  StemState,
  Unsubscribe,
} from './types'

export class AudioEngine {
  private currentGraph: StemGraph | null = null
  private currentState: EngineState = 'idle'
  private loading: AbortController | null = null
  private frame: number | null = null
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  private songDuration = 0

  private readonly listeners: { [E in EngineEvent]: Set<Handler<E>> } = {
    loadprogress: new Set(),
    ready: new Set(),
    time: new Set(),
  }

  // -------------------------------------------------------------------------
  // Évènements
  // -------------------------------------------------------------------------

  on<E extends EngineEvent>(event: E, handler: Handler<E>): Unsubscribe {
    const abonnes = this.listeners[event] as Set<Handler<E>>
    abonnes.add(handler)
    return () => {
      abonnes.delete(handler)
    }
  }

  private emit<E extends EngineEvent>(event: E, payload: EnginePayloads[E]): void {
    const abonnes = this.listeners[event] as Set<Handler<E>>
    abonnes.forEach((handler) => handler(payload))
  }

  // -------------------------------------------------------------------------
  // Lecture de l'état
  // -------------------------------------------------------------------------

  get state(): EngineState {
    return this.currentState
  }

  /** Le graphe courant. Exposé pour les tests ; le store ne s'en sert pas. */
  get graph(): StemGraph | null {
    return this.currentGraph
  }

  get duration(): number {
    return this.songDuration
  }

  get position(): number {
    return Tone.Transport.seconds
  }

  // -------------------------------------------------------------------------
  // Cycle de vie d'un chant
  // -------------------------------------------------------------------------

  /**
   * Charge un chant et le câble. Annule le chargement en cours s'il y en a un :
   * le dernier appel gagne, toujours.
   *
   * @throws LoadAbortedError si un autre `load()` a pris la main entre-temps.
   */
  async load(assets: SongAssets, options: LoadOptions): Promise<LoadResult> {
    this.loading?.abort()
    const controleur = new AbortController()
    this.loading = controleur

    this.unload()
    this.currentState = 'loading'

    let players
    try {
      players = await loadStems(assets, {
        signal: controleur.signal,
        onProgress: (ratio) => {
          if (!controleur.signal.aborted) this.emit('loadprogress', ratio)
        },
      })
    } catch (erreur) {
      if (this.loading === controleur) {
        this.loading = null
        this.currentState = 'idle'
      }
      throw erreur
    }

    // Une annulation survenue pendant la résolution de la promesse : le
    // conteneur nous appartient encore, c'est à nous de le libérer.
    if (controleur.signal.aborted) {
      players.dispose()
      throw new LoadAbortedError()
    }

    let graph: StemGraph
    try {
      graph = StemGraph.build(players, assets.stems, options.stems)
    } catch (erreur) {
      // `build` a déjà libéré ce qu'il avait créé ; il reste à ne pas laisser
      // le moteur bloqué en « loading » pour toujours.
      this.loading = null
      this.currentState = 'idle'
      throw erreur
    }

    this.currentGraph = graph
    this.loading = null
    this.songDuration = assets.duration || graph.longestDuration
    this.setMasterVolume(options.masterVolume)
    this.currentState = 'ready'

    const resultat: LoadResult = { duration: this.songDuration, stems: assets.stems }
    this.emit('ready', resultat)
    return resultat
  }

  /** Libère le chant courant et remet le Transport à zéro. Idempotent. */
  unload(): void {
    this.stopTicker()
    this.clearPauseTimer()
    Tone.Transport.stop()
    Tone.Transport.cancel()
    this.currentGraph?.dispose()
    this.currentGraph = null
    this.songDuration = 0
    this.currentState = 'idle'
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  /**
   * Démarre la lecture. `fadeInSeconds > 0` part du silence ; sinon on remonte
   * en une seconde depuis le niveau courant, ce qui rattrape le fondu d'une
   * pause interrompue avant son terme.
   */
  async start(fadeInSeconds = 0): Promise<void> {
    if (!this.currentGraph) return

    await Tone.start()
    this.clearPauseTimer()

    if (fadeInSeconds > 0) {
      this.currentGraph.setMasterLevel(SILENCE_DB)
      this.currentGraph.rampMaster(0, fadeInSeconds)
    } else {
      this.currentGraph.rampMaster(0, 1)
    }

    Tone.Transport.start()
    this.currentState = 'playing'
    this.startTicker()
    this.emit('time', this.position)
  }

  /**
   * Met en pause **après** le fondu : couper net produit un clic, et pendant un
   * culte le silence doit arriver en douceur. L'appelant, lui, peut refléter la
   * pause dans son interface immédiatement.
   */
  pause(fadeSeconds = PAUSE_FADE_SECONDS): void {
    if (!this.currentGraph) return

    this.currentGraph.rampMaster(SILENCE_DB, fadeSeconds)
    this.currentState = 'paused'

    this.clearPauseTimer()
    this.pauseTimer = setTimeout(() => {
      Tone.Transport.pause()
      this.stopTicker()
      this.pauseTimer = null
    }, fadeSeconds * 1000)
  }

  /** Arrêt franc, tête de lecture au début. Fin de chant, ou changement de chant. */
  stop(): void {
    this.stopTicker()
    this.clearPauseTimer()
    Tone.Transport.stop()
    if (this.currentGraph) this.currentState = 'ready'
  }

  seek(seconds: number): void {
    Tone.Transport.seconds = seconds
  }

  /** Programme un rappel à une position du chant (fondu de sortie automatique). */
  scheduleAt(seconds: number, callback: () => void): void {
    Tone.Transport.schedule(callback, seconds)
  }

  /**
   * Définit la région de boucle sans l'activer : on peut préparer une boucle
   * personnalisée à la souris longtemps avant de la déclencher.
   */
  setLoopPoints(start: number, end: number): void {
    Tone.Transport.setLoopPoints(start, end)
  }

  setLooping(enabled: boolean): void {
    Tone.Transport.loop = enabled
  }

  setBpm(bpm: number): void {
    Tone.Transport.bpm.value = bpm
  }

  // -------------------------------------------------------------------------
  // Mixage
  // -------------------------------------------------------------------------

  applyMix(mix: Record<StemName, StemState>): void {
    this.currentGraph?.applyMix(mix)
  }

  setMasterVolume(volume: number): void {
    Tone.Destination.volume.value = Tone.gainToDb(volume / 100)
  }

  /** Fondu d'entrée manuel, sur le chant déjà en lecture. */
  fadeIn(seconds: number): void {
    if (seconds > 0) this.currentGraph?.rampMaster(0, seconds)
  }

  /** Fondu de sortie manuel ou automatique, sans arrêter le Transport. */
  fadeOut(seconds: number): void {
    if (seconds > 0) this.currentGraph?.rampMaster(SILENCE_DB, seconds)
  }

  rampStem(name: StemName, db: number, seconds: number): void {
    this.currentGraph?.rampStemPlayer(name, db, seconds)
  }

  setPlaybackRate(rate: number): void {
    this.currentGraph?.setPlaybackRate(rate)
  }

  // -------------------------------------------------------------------------
  // Horloge de rafraîchissement
  // -------------------------------------------------------------------------

  private startTicker(): void {
    if (this.frame !== null) return
    if (typeof requestAnimationFrame !== 'function') return

    const tick = () => {
      this.emit('time', this.position)
      // Réarmé seulement si personne n'a arrêté l'horloge entre-temps.
      if (this.frame !== null) this.frame = requestAnimationFrame(tick)
    }
    this.frame = requestAnimationFrame(tick)
  }

  private stopTicker(): void {
    if (this.frame === null) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame)
    this.frame = null
  }

  private clearPauseTimer(): void {
    if (this.pauseTimer === null) return
    clearTimeout(this.pauseTimer)
    this.pauseTimer = null
  }

  // -------------------------------------------------------------------------

  /** Libère tout et coupe les abonnements. Le moteur n'est plus réutilisable. */
  dispose(): void {
    this.loading?.abort()
    this.loading = null
    this.unload()
    Object.values(this.listeners).forEach((abonnes) => abonnes.clear())
  }
}
