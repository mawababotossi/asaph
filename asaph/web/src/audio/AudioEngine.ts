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

import { BassEngine } from './BassEngine'
import type { BassLine } from './BassLine'
import { BASSE_PAR_DEFAUT } from './basses'
import type { Basse } from './basses'
import { KitEngine } from './KitEngine'
import { KIT_PAR_DEFAUT } from './kits'
import type { Kit } from './kits'
import { opfsCache } from './OpfsCache'
import type { CacheUsage, OpfsCache } from './OpfsCache'
import type { ContexteLike } from './SortieAudio'
import { StemGraph } from './StemGraph'
import { LoadAbortedError, loadStemSubset, preferredCodec, stemUrl } from './SongLoader'
import type { Transcription } from './Transcription'
import { PAUSE_FADE_SECONDS, SILENCE_DB, SPLICE_FADE_SECONDS, machineSpacieuse } from './types'
import type {
  ChannelSource,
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

/** Le canal que la batterie transcrite remplace. */
const CANAL_BATTERIE: StemName = 'drums'
const CANAL_BASSE: StemName = 'bass'

/** Téléchargements de préchargement menés de front. */
const PREFETCH_PARALLELE = 3

export interface PrefetchOptions {
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
}

interface ArmedJump {
  /** Identifiant rendu par `Tone.Transport.schedule`, pour pouvoir désarmer. */
  id: number
  target: number
  at: number
  onJump?: () => void
}

/**
 * Un chant décodé d'avance, prêt à prendre la main sans un instant de silence.
 *
 * Le conteneur est **décodé mais pas câblé** : rien n'est branché sur la
 * destination, rien n'est arrimé au Transport. Il ne fait qu'attendre, au prix
 * de la mémoire qu'il occupe — c'est pourquoi il n'y en a jamais plus d'un, et
 * pourquoi l'appelant décide s'il peut se le permettre.
 */
interface ChantPrepare {
  songId: string
  stems: StemName[]
  controleur: AbortController
  players: Tone.Players | null
}

export interface PrefetchResult {
  /** Stems téléchargés à cette occasion. */
  fetched: number
  /** Stems déjà présents en cache. */
  cached: number
  /** Stems qu'on n'a pas pu mettre en cache. Le réseau prendra le relais. */
  failed: number
  /** Chants évincés pour tenir le budget. */
  evicted: string[]
}

export class AudioEngine {
  /**
   * Cache disque des stems.
   *
   * Injectable pour les tests, mais surtout : le moteur ne sait rien de son
   * fonctionnement et ne teste jamais sa disponibilité. Il le passe au
   * chargeur, qui s'en passe si besoin.
   */
  private readonly cache: OpfsCache

  private currentGraph: StemGraph | null = null
  private currentState: EngineState = 'idle'
  private loading: AbortController | null = null
  /**
   * Vagues tardives en vol. Distinctes de `loading` : elles survivent à `ready`.
   *
   * Un ensemble et non un seul contrôleur : depuis que les stems coupés ne sont
   * plus décodés d'office, démuter deux tranches coup sur coup lance deux
   * chargements qui doivent tous deux pouvoir être annulés.
   */
  private readonly background = new Set<AbortController>()
  /** Stems dont une vague est en route. Évite d'en redemander un déjà parti. */
  private readonly enVol = new Set<StemName>()
  /** Le chant courant, pour aller chercher un stem resté en attente. */
  private songId: string | null = null
  /** Le chant décodé d'avance, quand on s'en est donné les moyens. */
  private prepare_: ChantPrepare | null = null
  private pending: StemName[] = []
  /** Dernier mixage appliqué, à rejouer sur les canaux nés en cours de route. */
  private lastMix: Record<StemName, StemState> | null = null
  private frame: number | null = null
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  private spliceTimer: ReturnType<typeof setTimeout> | null = null
  /** Saut quantifié en attente : où aller, quand, et ce qu'il faut prévenir. */
  private armed: ArmedJump | null = null
  private songDuration = 0

  /**
   * Le kit de batterie, monté à la première bascule et gardé jusqu'au
   * changement de chant.
   *
   * Il reste monté même quand c'est le stem audio qui joue. Le démonter à
   * chaque retour économiserait quelques voix silencieuses — une douzaine par
   * seconde, autant dire rien — et coûterait un remontage à chaque aller-retour,
   * juste au moment où l'on compare les deux sons à l'oreille. La bascule doit
   * être instantanée dans les deux sens, c'est tout son intérêt.
   */
  private kit: KitEngine | null = null
  /** La batterie transcrite **dans le temps du contenu**. Source de toute remise à l'échelle. */
  private drumsBase: Transcription | null = null

  /** La basse échantillonnée. Même cycle de vie que le kit, et pour les mêmes raisons. */
  private bass: BassEngine | null = null
  /** La basse transcrite **dans le temps du contenu**. */
  private bassBase: BassLine | null = null
  private playbackRate = 1

  private readonly listeners: { [E in EngineEvent]: Set<Handler<E>> } = {
    loadprogress: new Set(),
    ready: new Set(),
    time: new Set(),
    stemsattached: new Set(),
  }

  constructor(cache: OpfsCache = opfsCache) {
    this.cache = cache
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

  /**
   * Stems annoncés par le chant mais pas encore câblés.
   *
   * L'interface s'en sert pour signaler qu'un stem démuté n'est pas encore
   * audible. Le moteur, lui, n'a rien à faire de plus : la vague tardive est
   * déjà en vol pour tous, il n'y a pas de file d'attente à réordonner.
   */
  get pendingStems(): StemName[] {
    return [...this.pending]
  }

  /**
   * Le contexte audio réel, pour qui doit surveiller son état.
   *
   * Le moteur reste seul propriétaire de Tone ; ce qu'il expose ici est le
   * `AudioContext` du navigateur, réduit à ce dont `SortieAudio` a besoin. Il
   * peut ne pas encore exister — Tone ne le crée qu'au premier son — et `null`
   * est alors la bonne réponse, pas une erreur.
   */
  get audioContext(): ContexteLike | null {
    try {
      const brut = Tone.getContext()?.rawContext as unknown as ContexteLike | undefined
      return brut && typeof brut.addEventListener === 'function' ? brut : null
    } catch {
      return null
    }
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

    const prioritaires = choisirPrioritaires(assets.stems, options)
    const tardifs = assets.stems.filter((name) => !prioritaires.includes(name))
    this.songId = assets.id
    this.pending = tardifs
    this.lastMix = options.stems

    // Un chant décodé d'avance sert ici s'il correspond exactement ; sinon il
    // est libéré. Le garder « au cas où » ferait cohabiter deux chants décodés
    // dont un seul sera joué, et c'est ce cumul qui fait tomber l'onglet.
    let players = this.consommerLePrepare(assets.id, prioritaires)
    if (!players) this.releasePrepared()

    try {
      players ??= await loadStemSubset(assets.id, prioritaires, {
        signal: controleur.signal,
        cache: this.cache,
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
      graph = StemGraph.build(players, prioritaires, options.stems)
    } catch (erreur) {
      // `build` a déjà libéré ce qu'il avait créé ; il reste à ne pas laisser
      // le moteur bloqué en « loading » pour toujours.
      this.loading = null
      this.pending = []
      this.currentState = 'idle'
      throw erreur
    }

    this.currentGraph = graph
    this.loading = null
    this.songDuration = assets.duration || graph.longestDuration
    this.setMasterVolume(options.masterVolume)
    this.currentState = 'ready'

    const resultat: LoadResult = {
      duration: this.songDuration,
      stems: [...prioritaires],
      pending: [...tardifs],
    }
    this.emit('ready', resultat)

    // Volontairement pas attendue : `load()` a rendu la main, le chant est
    // jouable. Ce qui suit ne fait qu'enrichir un graphe déjà vivant.
    //
    // Mais seulement si la machine a de quoi : ces stems-là sont coupés, donc
    // personne ne les entend, et un stem décodé pèse ~190 Mo pour un chant de
    // neuf minutes. Sur une machine modeste on attend qu'on les démute — le
    // mixer signale déjà les tranches non câblées. Voir `demanderStems`.
    if (tardifs.length > 0 && machineSpacieuse()) {
      void this.chargerVagueTardive(assets.id, tardifs, graph)
    }

    return resultat
  }

  // -------------------------------------------------------------------------
  // Chant décodé d'avance, et bascule
  // -------------------------------------------------------------------------

  /**
   * Décode d'avance les stems d'un chant, sans rien câbler.
   *
   * C'est le décodage qui coûte — le cache disque a supprimé le réseau depuis
   * longtemps — et c'est lui qu'on paie d'ordinaire à l'instant précis où le
   * chant suivant doit sonner. Le payer pendant qu'on chante le précédent ne
   * change rien à ce qu'on entend, sinon que la bascule devient gratuite.
   *
   * En échange, deux chants décodés cohabitent : plusieurs centaines de
   * mégaoctets. L'appelant décide s'il peut se le permettre — le moteur, lui,
   * ne connaît pas la mémoire de la machine.
   *
   * Ne lève jamais : un décodage d'avance qui échoue laisse simplement le
   * chargement ordinaire faire son travail le moment venu.
   */
  async prepare(assets: SongAssets, options: LoadOptions): Promise<boolean> {
    const prioritaires = choisirPrioritaires(assets.stems, options)
    if (this.prepare_?.songId === assets.id) return this.prepare_.players !== null

    this.releasePrepared()
    const entree: ChantPrepare = {
      songId: assets.id,
      stems: prioritaires,
      controleur: new AbortController(),
      players: null,
    }
    this.prepare_ = entree

    let players: Tone.Players
    try {
      players = await loadStemSubset(assets.id, prioritaires, {
        signal: entree.controleur.signal,
        cache: this.cache,
      })
    } catch {
      if (this.prepare_ === entree) this.prepare_ = null
      return false
    }

    // Le culte a pu prendre un autre chemin pendant le décodage : personne
    // d'autre ne libérerait ce conteneur.
    if (this.prepare_ !== entree || entree.controleur.signal.aborted) {
      players.dispose()
      return false
    }

    entree.players = players
    return true
  }

  /** Le chant décodé d'avance et prêt à prendre la main, s'il y en a un. */
  get preparedSongId(): string | null {
    return this.prepare_?.players ? this.prepare_.songId : null
  }

  /** Abandonne le chant décodé d'avance et rend sa mémoire. Idempotent. */
  releasePrepared(): void {
    if (!this.prepare_) return
    this.prepare_.controleur.abort()
    this.prepare_.players?.dispose()
    this.prepare_ = null
  }

  /**
   * Le conteneur préparé s'il correspond exactement à ce qu'on charge.
   *
   * Exactement : les mêmes stems, ni plus ni moins. Un conteneur incomplet
   * rendrait le chant muet sur une piste, et un conteneur trop garni ferait
   * porter au chant courant la mémoire de stems que personne n'a demandés.
   */
  private consommerLePrepare(songId: string, stems: StemName[]): Tone.Players | null {
    const prete = this.prepare_
    if (!prete?.players || prete.songId !== songId) return null
    if (prete.stems.length !== stems.length) return null
    if (!stems.every((nom) => prete.stems.includes(nom))) return null

    this.prepare_ = null
    return prete.players
  }

  /**
   * Passe au chant préparé, à l'instant même.
   *
   * Le chargement ordinaire détruit le graphe, retélécharge, redécode et
   * redémarre le Transport : de l'ordre de la seconde, précisément là où l'on
   * ne peut pas se le permettre. Ici tout est déjà décodé, et la bascule se
   * réduit à la création de quelques nœuds — quelques millisecondes.
   *
   * Le son est encadré par le même raccord de 25 ms que `jumpTo` : l'ancien se
   * ferme, la tête de lecture change de chant, le nouveau s'ouvre. C'est
   * exactement ce qu'on entend déjà en sautant d'une section à l'autre, c'est-à-
   * dire rien.
   *
   * @param depart position, en secondes, où le nouveau chant doit commencer
   * @returns `null` si rien n'était préparé pour ce chant — l'appelant retombe
   *          alors sur `load()`.
   */
  async swapTo(
    assets: SongAssets,
    options: LoadOptions,
    depart: number,
  ): Promise<LoadResult | null> {
    const prioritaires = choisirPrioritaires(assets.stems, options)
    const players = this.consommerLePrepare(assets.id, prioritaires)
    if (!players) return null

    const jouait = this.currentState === 'playing'
    const ancien = this.currentGraph

    // Fermer le son avant de bouger, comme pour un saut de section : c'est ce
    // qui fait qu'on n'entend pas la couture.
    if (jouait && ancien) {
      ancien.rampMaster(SILENCE_DB, SPLICE_FADE_SECONDS)
      await new Promise((resoudre) => setTimeout(resoudre, SPLICE_FADE_SECONDS * 1000))
    }

    this.unload()

    let graph: StemGraph
    try {
      graph = StemGraph.build(players, prioritaires, options.stems)
    } catch (erreur) {
      console.warn('Bascule impossible : graphe non constructible', erreur)
      return null
    }

    this.currentGraph = graph
    this.songId = assets.id
    this.pending = assets.stems.filter((nom) => !prioritaires.includes(nom))
    this.lastMix = options.stems
    this.songDuration = assets.duration || graph.longestDuration
    this.setMasterVolume(options.masterVolume)
    this.currentState = 'ready'

    Tone.Transport.seconds = depart

    if (jouait) {
      graph.setMasterLevel(SILENCE_DB)
      Tone.Transport.start()
      this.currentState = 'playing'
      this.startTicker()
      graph.rampMaster(0, SPLICE_FADE_SECONDS)
    }

    const resultat: LoadResult = {
      duration: this.songDuration,
      stems: [...prioritaires],
      pending: [...this.pending],
    }
    this.emit('ready', resultat)

    if (this.pending.length > 0 && machineSpacieuse()) {
      void this.chargerVagueTardive(assets.id, [...this.pending], graph)
    }

    return resultat
  }

  /**
   * Va chercher des stems restés en attente.
   *
   * Appelé quand une tranche coupée redevient audible : c'est le moment, et le
   * seul, où décoder deux cents mégaoctets se justifie. Sans effet si le stem
   * est déjà là ou déjà en route.
   */
  demanderStems(noms: readonly StemName[]): void {
    const graph = this.currentGraph
    if (!graph || !this.songId) return

    const aChercher = noms.filter(
      (nom) => this.pending.includes(nom) && !this.enVol.has(nom),
    )
    if (aChercher.length === 0) return

    void this.chargerVagueTardive(this.songId, aChercher, graph)
  }

  /**
   * Seconde vague : les stems qu'on n'attendait pas pour déclarer le chant prêt.
   *
   * Toute erreur reste ici. Un stem d'appoint qui ne se charge pas est une
   * dégradation — le chant continue avec ce qu'il a — pas une panne à faire
   * remonter dans une promesse que plus personne n'attend.
   */
  private async chargerVagueTardive(
    songId: string,
    stems: StemName[],
    graph: StemGraph,
  ): Promise<void> {
    const controleur = new AbortController()
    this.background.add(controleur)
    stems.forEach((nom) => this.enVol.add(nom))
    const finir = () => {
      this.background.delete(controleur)
      stems.forEach((nom) => this.enVol.delete(nom))
    }

    let players
    try {
      players = await loadStemSubset(songId, stems, {
        signal: controleur.signal,
        cache: this.cache,
      })
    } catch (erreur) {
      finir()
      if (!(erreur instanceof LoadAbortedError)) {
        console.warn('Stems tardifs non chargés', erreur)
      }
      return
    }

    // Le chant a pu changer pendant le vol : le graphe visé n'est plus le bon,
    // et personne d'autre ne libérera ce conteneur.
    if (controleur.signal.aborted || this.currentGraph !== graph) {
      players.dispose()
      finir()
      return
    }

    finir()
    // Le mixage courant, pas celui du chargement : les canaux qui naissent ici
    // doivent porter l'état de maintenant.
    const mixage = this.lastMix
    if (!mixage) {
      players.dispose()
      return
    }

    let branches: StemName[]
    try {
      branches = graph.attach(players, stems, mixage)
    } catch (erreur) {
      console.warn('Branchement des stems tardifs impossible', erreur)
      return
    }

    this.pending = this.pending.filter((name) => !branches.includes(name))
    // Le mixage a pu bouger pendant le vol : les canaux qui viennent de naître
    // portent l'état du chargement, pas celui de maintenant.
    if (this.lastMix) graph.applyMix(this.lastMix)
    if (branches.length > 0) this.emit('stemsattached', branches)
  }

  /** Libère le chant courant et remet le Transport à zéro. Idempotent. */
  unload(): void {
    this.stopTicker()
    this.clearPauseTimer()
    this.clearSpliceTimer()
    this.cancelJump()
    this.background.forEach((controleur) => controleur.abort())
    this.background.clear()
    this.enVol.clear()
    this.songId = null
    this.pending = []
    this.lastMix = null
    // Le kit meurt avec le chant : ses frappes ne veulent rien dire pour le
    // suivant. Les échantillons, eux, restent décodés dans `kitBuffers`, si
    // bien que le remonter au chant d'après ne coûtera aucun décodage.
    this.kit?.dispose()
    this.kit = null
    this.drumsBase = null
    this.bass?.dispose()
    this.bass = null
    this.bassBase = null
    // Le graphe suivant naîtra à vitesse normale : le moteur doit croire la
    // même chose que lui, sinon les frappes du chant d'après seraient
    // programmées à l'échelle du chant d'avant.
    this.playbackRate = 1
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
   *
   * `onPaused` tombe une fois la tête de lecture réellement arrêtée. Déplacer
   * la tête de lecture avant ce moment la ferait courir pendant tout le fondu,
   * et l'on ne s'arrêterait donc pas où l'on croyait. Une reprise de lecture
   * pendant le fondu emporte le rappel avec le minuteur : le geste le plus
   * récent gagne, comme partout ailleurs dans le moteur.
   */
  pause(fadeSeconds = PAUSE_FADE_SECONDS, onPaused?: () => void): void {
    if (!this.currentGraph) return

    // Un saut armé n'a plus de sens une fois la lecture arrêtée : il
    // rouvrirait le son sur une position que personne n'a demandée.
    this.cancelJump()
    this.clearSpliceTimer()

    this.currentGraph.rampMaster(SILENCE_DB, fadeSeconds)
    this.currentState = 'paused'

    this.clearPauseTimer()
    this.pauseTimer = setTimeout(() => {
      Tone.Transport.pause()
      this.stopTicker()
      this.pauseTimer = null
      onPaused?.()
    }, fadeSeconds * 1000)
  }

  /** Arrêt franc, tête de lecture au début. Fin de chant, ou changement de chant. */
  stop(): void {
    this.stopTicker()
    this.clearPauseTimer()
    this.clearSpliceTimer()
    this.cancelJump()
    Tone.Transport.stop()
    if (this.currentGraph) this.currentState = 'ready'
  }

  /** Déplacement brut de la tête de lecture. Sert au curseur, qui glisse en continu. */
  seek(seconds: number): void {
    Tone.Transport.seconds = seconds
  }

  /**
   * Saut *raccordé* : le son se ferme, la tête de lecture bouge, le son revient.
   *
   * Deux rampes de 25 ms encadrent le déplacement — voir `SPLICE_FADE_SECONDS`
   * pour le choix de la durée. À l'arrêt il n'y a rien à raccorder : le
   * déplacement est immédiat, et c'est aussi ce qui garde la préparation
   * (cliquer une section pour aller l'écouter) parfaitement réactive.
   *
   * Réservé aux sauts délibérés — section, boucle, saut armé. Le curseur de la
   * forme d'onde passe toujours par `seek()` : y appliquer un fondu à chaque
   * pixel produirait un hachis bien pire que le clic qu'on évite.
   */
  jumpTo(seconds: number): void {
    const graph = this.currentGraph
    if (!graph || this.currentState !== 'playing') {
      this.seek(seconds)
      return
    }

    this.clearSpliceTimer()
    graph.rampMaster(SILENCE_DB, SPLICE_FADE_SECONDS)
    this.spliceTimer = setTimeout(() => {
      this.spliceTimer = null
      // Le chant a pu changer pendant ces 25 ms : déplacer la tête de lecture
      // d'un autre chant serait le seul vrai dégât possible ici.
      if (this.currentGraph !== graph) return
      Tone.Transport.seconds = seconds
      graph.rampMaster(0, SPLICE_FADE_SECONDS)
    }, SPLICE_FADE_SECONDS * 1000)
  }

  /**
   * Arme un saut pour un instant précis du Transport.
   *
   * Le fondu de sortie doit être *terminé* quand la tête de lecture bouge :
   * l'ordre part donc `SPLICE_FADE_SECONDS` avant l'échéance, et c'est le
   * déplacement lui-même qui tombe sur le temps visé. Un saut déjà armé est
   * remplacé — le dernier geste gagne, comme partout ailleurs dans le moteur.
   *
   * `onJump` est un rappel plutôt qu'un évènement : le moteur ignore ce qu'est
   * une section, et l'appelant est le seul à savoir ce que ce saut voulait
   * dire. Ajouter un cinquième évènement pour transporter une information que
   * son unique destinataire possède déjà n'aurait rien clarifié.
   *
   * @param seconds  destination
   * @param at       instant du Transport où la tête de lecture doit s'y trouver
   */
  armJump(seconds: number, at: number, onJump?: () => void): void {
    this.cancelJump()
    if (!this.currentGraph) return

    const depart = Math.max(0, at - SPLICE_FADE_SECONDS)
    const id = Tone.Transport.schedule(() => {
      const arme = this.armed
      this.armed = null
      this.jumpTo(seconds)
      arme?.onJump?.()
    }, depart)

    this.armed = { id, target: seconds, at, onJump }
  }

  /** Le saut en attente, s'il y en a un. L'interface en tire son compte à rebours. */
  get armedJump(): { target: number; at: number } | null {
    return this.armed ? { target: this.armed.target, at: this.armed.at } : null
  }

  /** Désarme le saut en attente. Idempotent. */
  cancelJump(): void {
    if (!this.armed) return
    Tone.Transport.clear(this.armed.id)
    this.armed = null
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
    this.lastMix = mix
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
    this.currentGraph?.rampChannelSource(name, db, seconds)
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate > 0 ? rate : 1
    this.currentGraph?.setPlaybackRate(rate)
    // Deux effets distincts, et il les faut tous les deux : les frappes se
    // reprogramment à `t / rate` sur l'horloge du Transport, et l'échantillon
    // se transpose du même facteur que les stems. Omettre le second laisserait
    // le kit à sa hauteur d'origine pendant que le reste descend.
    this.kit?.setPlaybackRate(this.playbackRate)
    this.reprogrammerLaBatterie()
    this.bass?.setPlaybackRate(this.playbackRate)
    this.reprogrammerLaBasse()
  }

  // -------------------------------------------------------------------------
  // Batterie rejouée
  // -------------------------------------------------------------------------

  /** Ce qui sonne sur le canal `drums`. */
  get drumSource(): ChannelSource {
    return this.currentGraph?.channelSource(CANAL_BATTERIE) ?? 'audio'
  }

  /** Le kit monté, s'il l'est. Exposé pour les tests. */
  get drumKit(): KitEngine | null {
    return this.kit
  }

  /**
   * Fait jouer la batterie transcrite à la place du stem audio.
   *
   * `transcription` est dans le temps du contenu ; c'est ici qu'elle est mise à
   * l'échelle de la vitesse courante, et le moteur la garde pour refaire ce
   * calcul à chaque changement de tempo.
   *
   * Rend faux — sans rien casser — quand le canal `drums` n'est pas câblé :
   * chant sans batterie, ou stem encore en vol sur une machine modeste. Le
   * stem audio continue alors de jouer, ce qui est le bon repli.
   *
   * @param kitVoulu  kit à monter. Un seul existe pour l'instant.
   */
  async enableDrumKit(
    transcription: Transcription,
    kitVoulu: Kit = KIT_PAR_DEFAUT,
  ): Promise<boolean> {
    const graph = this.currentGraph
    if (!graph || !graph.channel(CANAL_BATTERIE)) return false

    if (!this.kit) {
      const monte = await KitEngine.monter(kitVoulu)
      // Le chant a pu changer pendant le décodage des échantillons : le graphe
      // visé n'existe plus, et personne d'autre ne libérerait ce moteur.
      if (this.currentGraph !== graph) {
        monte.dispose()
        return false
      }
      monte.setPlaybackRate(this.playbackRate)
      if (!graph.attachAlternate(CANAL_BATTERIE, monte.output)) {
        monte.dispose()
        return false
      }
      this.kit = monte
    }

    this.drumsBase = transcription
    this.reprogrammerLaBatterie()
    graph.setChannelSource(CANAL_BATTERIE, 'kit')
    return true
  }

  /** Rend la parole au stem audio. Sans effet si c'est déjà lui qui joue. */
  disableDrumKit(): void {
    this.currentGraph?.setChannelSource(CANAL_BATTERIE, 'audio')
  }

  /**
   * Écoute comparée du canal `drums` : le stem d'origine à gauche, le kit à
   * droite. L'outil de diagnostic de l'éditeur de correction — voir
   * `StemGraph.setChannelComparison`, qui porte le contrat.
   */
  setDrumComparison(actif: boolean): void {
    this.currentGraph?.setChannelComparison(CANAL_BATTERIE, actif)
  }

  /**
   * Coupe ou rétablit une pièce du kit rejoué (charleston, tom...), sans
   * quitter le canal `drums`. Sans effet tant qu'aucun kit n'est monté — c'est
   * à l'appelant de réappliquer les coupures en cours après un `enableDrumKit`.
   */
  setDrumPieceMuted(piece: string, muted: boolean): void {
    this.kit?.setPieceMuted(piece, muted)
  }

  /**
   * Aperçu immédiat d'une pièce du kit, hors grille — voir
   * `KitEngine.auditionner`. Sans effet tant qu'aucun kit n'est monté :
   * éditer sans avoir basculé dessus reste muet, comme le reste de l'édition.
   */
  auditionDrumPiece(piece: string, velocity: number): void {
    this.kit?.auditionner(piece, velocity)
  }

  /** Reprogramme le kit dans le temps du Transport, à la vitesse courante. */
  private reprogrammerLaBatterie(): void {
    if (!this.kit) return
    this.kit.schedule(this.drumsBase?.withRate(this.playbackRate) ?? null)
  }

  // -------------------------------------------------------------------------
  // Basse rejouée
  // -------------------------------------------------------------------------

  /** Ce qui sonne sur le canal `bass`. */
  get bassSource(): ChannelSource {
    return this.currentGraph?.channelSource(CANAL_BASSE) ?? 'audio'
  }

  /** L'instrument monté, s'il l'est. Exposé pour les tests. */
  get bassInstrument(): BassEngine | null {
    return this.bass
  }

  /**
   * Fait jouer la basse transcrite à la place du stem audio.
   *
   * Copie assumée de `enableDrumKit` : les deux suites d'opérations se
   * ressemblent, mais les factoriser demanderait de paramétrer le type du
   * moteur, celui de la transcription et le champ où la ranger — trois
   * généricités pour économiser une douzaine de lignes, et un endroit de plus
   * où se tromper de canal.
   *
   * Rend faux — sans rien casser — quand le canal `bass` n'est pas câblé, ou
   * quand aucun échantillon n'a pu être chargé : mieux vaut le stem audio qu'un
   * canal muet.
   */
  async enableBass(
    ligne: BassLine,
    instrument: Basse = BASSE_PAR_DEFAUT,
  ): Promise<boolean> {
    const graph = this.currentGraph
    if (!graph || !graph.channel(CANAL_BASSE)) return false

    if (!this.bass) {
      const monte = await BassEngine.monter(instrument)
      // Le chant a pu changer pendant le décodage : le graphe visé n'existe
      // plus, et personne d'autre ne libérerait ce moteur.
      if (this.currentGraph !== graph || !monte.playable) {
        monte.dispose()
        return false
      }
      monte.setPlaybackRate(this.playbackRate)
      if (!graph.attachAlternate(CANAL_BASSE, monte.output)) {
        monte.dispose()
        return false
      }
      this.bass = monte
    }

    this.bassBase = ligne
    this.reprogrammerLaBasse()
    graph.setChannelSource(CANAL_BASSE, 'kit')
    return true
  }

  /** Rend la parole au stem audio. Sans effet si c'est déjà lui qui joue. */
  disableBass(): void {
    this.currentGraph?.setChannelSource(CANAL_BASSE, 'audio')
  }

  /** Écoute comparée du canal `bass`. Même contrat que `setDrumComparison`. */
  setBassComparison(actif: boolean): void {
    this.currentGraph?.setChannelComparison(CANAL_BASSE, actif)
  }

  /** Aperçu immédiat d'une note de basse, hors grille — voir `BassEngine.auditionner`. */
  auditionBassNote(midi: number, velocity: number): void {
    this.bass?.auditionner(midi, velocity)
  }

  /** Reprogramme la basse dans le temps du Transport, à la vitesse courante. */
  private reprogrammerLaBasse(): void {
    if (!this.bass) return
    this.bass.schedule(this.bassBase?.withRate(this.playbackRate) ?? null)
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

  /**
   * Annule un raccord en cours.
   *
   * Sans cela, le fondu de retour d'un saut abandonné rouvrirait le master
   * 25 ms après une pause ou un changement de chant — un ressac de son après
   * un silence demandé.
   */
  private clearSpliceTimer(): void {
    if (this.spliceTimer === null) return
    clearTimeout(this.spliceTimer)
    this.spliceTimer = null
  }

  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Préchargement
  // -------------------------------------------------------------------------

  /**
   * Met en cache disque les stems d'une liste de chants, en arrière-plan.
   *
   * Sert au moment d'entrer dans JOUER : à partir de là, plus rien ne doit
   * dépendre du réseau. Un chant déjà en cache n'est pas retéléchargé, et le
   * cache est ramené sous son budget à la fin — en épargnant précisément les
   * chants qu'on vient de précharger.
   *
   * Trois téléchargements de front au plus : au-delà, le préchargement entre en
   * concurrence avec le chargement du chant que l'utilisateur écoute, ce qui
   * inverse exactement la priorité qu'on cherche à établir.
   *
   * Ne lève jamais. Un préchargement qui échoue laisse simplement le réseau
   * faire son travail le moment venu.
   */
  async prefetch(songs: readonly SongAssets[], options: PrefetchOptions = {}): Promise<PrefetchResult> {
    const { signal, onProgress } = options
    const resultat: PrefetchResult = { fetched: 0, cached: 0, failed: 0, evicted: [] }

    if (!(await this.cache.available())) return resultat

    const codec = preferredCodec()
    const taches: Array<{ songId: string; stem: string }> = []
    for (const song of songs) {
      for (const stem of song.stems) taches.push({ songId: song.id, stem })
    }
    if (taches.length === 0) return resultat

    let faits = 0
    let curseur = 0

    const ouvrier = async (): Promise<void> => {
      while (curseur < taches.length) {
        if (signal?.aborted) return
        const { songId, stem } = taches[curseur++]

        try {
          if (await this.cache.has(songId, stem, codec)) {
            resultat.cached += 1
          } else {
            const reponse = await fetch(stemUrl(songId, stem), { signal })
            if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`)
            await this.cache.put(songId, stem, codec, await reponse.arrayBuffer())
            resultat.fetched += 1
          }
        } catch {
          resultat.failed += 1
        }

        faits += 1
        onProgress?.(faits / taches.length)
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(PREFETCH_PARALLELE, taches.length) }, ouvrier),
    )

    if (!signal?.aborted) {
      resultat.evicted = await this.cache.evict(songs.map((song) => song.id))
    }
    return resultat
  }

  /**
   * Combien de stems de ces chants sont déjà sur le disque du navigateur.
   *
   * C'est la question du pré-vol : « si le réseau tombe maintenant, qu'est-ce
   * qui se joue quand même ? ». Elle se compte en stems et non en chants parce
   * qu'un chant à qui il manque une piste se charge tout de même — en moins
   * bien, et en allant la chercher sur le réseau.
   *
   * Un cache indisponible rend zéro sur zéro plutôt que de lever : le pré-vol
   * doit pouvoir dire « rien n'est en cache » sans que cela ressemble à une
   * panne, puisque la lecture par le réseau reste parfaitement valable.
   */
  async cacheCoverage(
    songs: readonly SongAssets[],
  ): Promise<{ presents: number; total: number }> {
    const total = songs.reduce((somme, song) => somme + song.stems.length, 0)
    if (total === 0 || !(await this.cache.available())) return { presents: 0, total }

    const codec = preferredCodec()
    let presents = 0
    for (const song of songs) {
      for (const stem of song.stems) {
        if (await this.cache.has(song.id, stem, codec)) presents += 1
      }
    }
    return { presents, total }
  }

  /** Occupation du cache disque, pour l'écran de réglages. */
  cacheUsage(): Promise<CacheUsage> {
    return this.cache.usage()
  }

  /** Vide le cache disque. */
  clearCache(): Promise<void> {
    return this.cache.clear()
  }

  // -------------------------------------------------------------------------

  /** Libère tout et coupe les abonnements. Le moteur n'est plus réutilisable. */
  dispose(): void {
    this.loading?.abort()
    this.loading = null
    this.releasePrepared()
    this.unload()
    Object.values(this.listeners).forEach((abonnes) => abonnes.clear())
  }
}

/**
 * Les stems à charger en premier.
 *
 * Ordre de décision : la liste explicite si elle désigne au moins un stem du
 * chant, sinon les stems audibles d'après le mixage, sinon tout. Ce dernier
 * repli n'est pas décoratif — un mixage où tout est coupé, ou une liste
 * `priority` héritée d'un autre chant, produirait sans lui un `ready` sur un
 * graphe vide, donc un chant « prêt » et muet.
 */
function choisirPrioritaires(stems: StemName[], options: LoadOptions): StemName[] {
  const explicite = options.priority?.filter((name) => stems.includes(name)) ?? []
  if (explicite.length > 0) return [...new Set(explicite)]

  const audibles = stems.filter((name) => !options.stems[name]?.muted)
  return audibles.length > 0 ? audibles : [...stems]
}
