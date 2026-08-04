/**
 * Le graphe Tone.js d'un chant : `Players → PanVol[] → masterFade → destination`.
 *
 * Un graphe = un chant. Il naît avec le chant et meurt avec lui, par un unique
 * `dispose()` qui est le seul chemin de libération. C'est la correction du
 * défaut relevé au Lot 0 : l'ancien code disposait les `Player` enfants mais
 * jamais le conteneur `Players`, seul objet dont `dispose()` libère
 * **déterministement** les `AudioBuffer` décodés — plusieurs centaines de Mo
 * par chant. Le reste dépendait du ramasse-miettes, pari intenable pendant un
 * culte.
 */

import * as Tone from 'tone'

import type { StemName, StemState } from './types'

/**
 * Rend son entrée stéréo au panoramique d'un `PanVol`.
 *
 * `Tone.Panner.getDefaults()` renvoie `channelCount: 1` avec
 * `channelCountMode: "explicit"` : le `StereoPannerNode` sous-jacent replie donc
 * (G + D) / 2 **avant** d'appliquer le panoramique à puissance constante. Les
 * stems sortent bien stéréo de la séparation ; c'est ici, et uniquement ici,
 * qu'ils étaient écrasés.
 *
 * Mesuré au `OfflineAudioContext`, sur une sinusoïde à 440 Hz, RMS du rendu :
 *
 * | Signal d'entrée         | Avant   | Après   |
 * |-------------------------|---------|---------|
 * | canaux identiques       | 0,500   | 0,707   | +3,01 dB
 * | canaux en opposition    | 0,000   | 0,707   | silence total avant
 *
 * Seul `channelCount` change. Toucher aussi `channelCountMode` paraîtrait plus
 * complet mais Chrome refuse toute valeur autre que `"explicit"` sur un
 * `StereoPannerNode` (`NotSupportedError`) — et c'est inutile : en mode
 * explicite, `channelCount: 2` suffit à faire passer les deux canaux.
 *
 * `PanVol` n'expose pas ce réglage — ses propres accesseurs `channelCount`
 * échouent, faute de nœud natif direct — d'où le passage par son `Panner`
 * interne, dont les accesseurs, eux, sont publics.
 */
function forcerStereo(channel: Tone.PanVol): void {
  const panner = (channel as unknown as { _panner?: Tone.Panner })._panner
  if (!panner || !('channelCount' in panner)) return
  panner.channelCount = 2
}

export class StemGraph {
  private readonly channels = new Map<StemName, Tone.PanVol>()
  private isDisposed = false

  /** Conteneur des buffers décodés. Sa libération est l'enjeu de ce fichier. */
  readonly players: Tone.Players
  /** Nœud de fondu global du chant, entre les stems et la destination. */
  readonly master: Tone.Volume
  readonly stems: StemName[]

  private constructor(players: Tone.Players, master: Tone.Volume, stems: StemName[]) {
    this.players = players
    this.master = master
    this.stems = stems
  }

  /**
   * Câble un conteneur déjà chargé. En cas d'échec — typiquement un stem absent
   * du conteneur — rien n'est laissé derrière : tout ce qui a été créé est
   * libéré avant que l'erreur ne remonte.
   */
  static build(
    players: Tone.Players,
    stems: StemName[],
    mix: Record<StemName, StemState>,
  ): StemGraph {
    const master = new Tone.Volume(0).toDestination()
    const graph = new StemGraph(players, master, stems)

    try {
      for (const name of stems) {
        const player = players.player(name)
        const settings = mix[name]
        const channel = new Tone.PanVol(
          settings.pan ?? 0,
          settings.muted ? -Infinity : Tone.gainToDb(settings.volume / 100),
        )
        channel.mute = settings.muted
        // `Tone.Panner` naît avec `channelCount: 1` et `channelCountMode:
        // "explicit"` : le StereoPannerNode replie alors (G+D)/2 AVANT le
        // panoramique. Une piste stéréo y perdait son image et 3 dB au centre —
        // et davantage sur du matériel décorrélé. Les stems sortent bien
        // stéréo de la séparation ; c'est ici, et seulement ici, qu'ils étaient
        // écrasés.
        forcerStereo(channel)

        player.connect(channel)
        channel.connect(master)
        // `sync()` arrime le player au Transport : les six stems partagent une
        // seule horloge, c'est ce qui garantit la synchronisation à
        // l'échantillon près.
        player.sync().start(0)

        graph.channels.set(name, channel)
      }
    } catch (erreur) {
      graph.dispose()
      throw erreur
    }

    return graph
  }

  /** Durée du plus long stem, en secondes. */
  get longestDuration(): number {
    let longest = 0
    for (const name of this.stems) {
      const duration = this.players.player(name).buffer.duration
      if (duration > longest) longest = duration
    }
    return longest
  }

  /** Le canal d'un stem. Exposé pour les tests ; l'application passe par `applyMix`. */
  channel(name: StemName): Tone.PanVol | null {
    return this.channels.get(name) ?? null
  }

  player(name: StemName): Tone.Player | null {
    return this.stems.includes(name) ? this.players.player(name) : null
  }

  /**
   * Reflète l'intégralité du mixage sur le graphe. Unique écrivain des canaux :
   * volume, mute et solo sont interdépendants (un solo coupe les autres sans
   * toucher à leur état `muted`), les traiter séparément produisait des
   * incohérences.
   *
   * Un canal effectivement coupé ne reçoit pas son volume : il le recevra au
   * démutage, ce qui évite d'écrire une rampe inaudible.
   */
  applyMix(mix: Record<StemName, StemState>): void {
    const anySolo = this.stems.some((name) => mix[name]?.solo)

    for (const [name, channel] of this.channels) {
      const settings = mix[name]
      if (!settings) continue

      const silenced = settings.muted || (anySolo && !settings.solo)
      channel.mute = silenced
      if (!silenced) {
        channel.volume.value = Tone.gainToDb(settings.volume / 100)
      }
      channel.pan.value = settings.pan ?? 0
    }
  }

  /** Fondu du chant entier. Sert à l'entrée, à la sortie et à la pause. */
  rampMaster(db: number, seconds: number): void {
    this.master.volume.rampTo(db, seconds)
  }

  setMasterLevel(db: number): void {
    this.master.volume.value = db
  }

  /**
   * Rampe sur le **player** d'un stem, pas sur son canal.
   *
   * Distinction volontaire : les presets d'ambiance (Doux / Prière) doivent
   * pouvoir baisser un stem sans écraser le réglage de la table de mixage, que
   * l'utilisateur retrouvera intact en quittant le preset.
   */
  rampStemPlayer(name: StemName, db: number, seconds: number): void {
    const player = this.player(name)
    if (player) player.volume.rampTo(db, seconds)
  }

  setPlaybackRate(rate: number): void {
    for (const name of this.stems) {
      this.players.player(name).playbackRate = rate
    }
  }

  get disposed(): boolean {
    return this.isDisposed
  }

  /** Seul chemin de libération. Idempotent. */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true

    this.channels.forEach((channel) => channel.dispose())
    this.channels.clear()
    // L'ordre compte : les canaux d'abord, puis les sources, puis la sortie.
    this.players.dispose()
    this.master.dispose()
  }
}
