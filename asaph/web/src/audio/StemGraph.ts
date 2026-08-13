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

import { SILENCE_DB, SPLICE_FADE_SECONDS } from './types'
import type { ChannelSource, StemName, StemState } from './types'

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

  /**
   * Le conteneur d'où vient chaque stem.
   *
   * Il y en a plusieurs depuis le Lot 4 : les stems audibles arrivent dans une
   * première vague, les autres dans une seconde qui se branche à chaud. Cette
   * table est ce qui permet de retrouver un player sans savoir de quelle vague
   * il vient — et `dispose()` de toutes les libérer, ce qui reste l'enjeu.
   */
  private readonly containers: Tone.Players[] = []
  private readonly sourceOf = new Map<StemName, Tone.Players>()

  /** Vitesse de lecture courante, à réappliquer aux stems qui arrivent en retard. */
  private playbackRate = 1

  /**
   * Sources de remplacement branchées sur un canal — le kit de batterie, et
   * demain la basse rejouée.
   *
   * Elles se branchent sur le **même** `PanVol` que le stem qu'elles
   * remplacent, jamais sur un canal à part. C'est ce qui fait que le fader, le
   * panoramique, la coupure et les presets d'ambiance continuent de
   * fonctionner sans une ligne de code en plus, et que l'écran de scène ne
   * gagne aucune commande.
   *
   * Le type est `Tone.Volume` et non `ToneAudioNode` : il faut pouvoir régler
   * le niveau de la source pour la faire entrer et sortir, et `Volume` est le
   * plus petit nœud qui le permette.
   */
  private readonly alternates = new Map<StemName, Tone.Volume>()
  private readonly sources = new Map<StemName, ChannelSource>()

  /**
   * Écoutes comparées en cours : le stem d'origine à gauche, la source de
   * remplacement à droite, sur le même canal.
   *
   * C'est l'outil de diagnostic de l'éditeur de correction : une frappe
   * manquée s'entend comme un trou à droite, une frappe en trop comme un
   * doublon, un retard comme un flam. Les deux panoramiques s'insèrent entre
   * chaque source et le `PanVol` partagé — en aval du canal ils déplaceraient
   * les deux sources ensemble, ce qui est précisément ce qu'on ne veut pas.
   */
  private readonly comparaisons = new Map<
    StemName,
    { gauche: Tone.Panner; droite: Tone.Panner }
  >()

  /**
   * Niveau voulu pour la source active de chaque canal, en dB.
   *
   * Distinct du volume du canal : les presets d'ambiance baissent un stem
   * *sans* toucher au réglage de la table de mixage, que l'utilisateur doit
   * retrouver intact en quittant le preset. Cette table mémorise ce niveau-là
   * pour qu'une bascule de source le reprenne — sans elle, passer au kit
   * pendant le mode prière remonterait la batterie à plein.
   */
  private readonly niveauSource = new Map<StemName, number>()

  /** Conteneur de la première vague. Exposé pour les tests. */
  readonly players: Tone.Players
  /** Nœud de fondu global du chant, entre les stems et la destination. */
  readonly master: Tone.Volume
  /** Stems effectivement câblés. S'allonge quand une vague tardive se branche. */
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
    const graph = new StemGraph(players, master, [...stems])

    try {
      graph.cabler(players, stems, mix)
    } catch (erreur) {
      graph.dispose()
      throw erreur
    }

    return graph
  }

  /**
   * Branche une vague tardive sur un graphe déjà vivant.
   *
   * `sync().start(0)` suffit, y compris Transport en marche : `Tone.Source.start`
   * détecte qu'il est démarré au-delà du temps demandé et rejoue lui-même
   * `_syncedStart` avec la position courante, ce qui démarre le player au bon
   * décalage sur la même horloge. Pas de rattrapage manuel, donc pas de dérive
   * à calculer — c'est la garantie sur laquelle repose tout le chargement par
   * priorité.
   *
   * En cas d'échec, seuls les canaux de cette vague sont défaits : le chant en
   * cours ne doit pas s'arrêter parce qu'un stem d'appoint n'a pas pu se
   * brancher.
   *
   * @returns les stems effectivement branchés.
   */
  attach(
    players: Tone.Players,
    stems: StemName[],
    mix: Record<StemName, StemState>,
  ): StemName[] {
    if (this.isDisposed) {
      players.dispose()
      return []
    }

    const nouveaux = stems.filter((name) => !this.channels.has(name))
    if (nouveaux.length === 0) {
      players.dispose()
      return []
    }

    try {
      this.cabler(players, nouveaux, mix)
    } catch (erreur) {
      for (const name of nouveaux) {
        this.channels.get(name)?.dispose()
        this.channels.delete(name)
        this.sourceOf.delete(name)
      }
      const index = this.containers.indexOf(players)
      if (index >= 0) this.containers.splice(index, 1)
      players.dispose()
      throw erreur
    }

    this.stems.push(...nouveaux)
    if (this.playbackRate !== 1) {
      for (const name of nouveaux) players.player(name).playbackRate = this.playbackRate
    }
    return nouveaux
  }

  /** Câblage commun aux deux vagues : un canal par stem, arrimé au Transport. */
  private cabler(
    players: Tone.Players,
    stems: StemName[],
    mix: Record<StemName, StemState>,
  ): void {
    this.containers.push(players)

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
      channel.connect(this.master)
      // `sync()` arrime le player au Transport : tous les stems partagent une
      // seule horloge, c'est ce qui garantit la synchronisation à
      // l'échantillon près.
      player.sync().start(0)

      this.channels.set(name, channel)
      this.sourceOf.set(name, players)
    }
  }

  /** Durée du plus long stem câblé, en secondes. */
  get longestDuration(): number {
    let longest = 0
    for (const name of this.stems) {
      const duration = this.player(name)?.buffer.duration ?? 0
      if (duration > longest) longest = duration
    }
    return longest
  }

  /** Le canal d'un stem. Exposé pour les tests ; l'application passe par `applyMix`. */
  channel(name: StemName): Tone.PanVol | null {
    return this.channels.get(name) ?? null
  }

  player(name: StemName): Tone.Player | null {
    return this.sourceOf.get(name)?.player(name) ?? null
  }

  /**
   * Reflète l'intégralité du mixage sur le graphe. Unique écrivain des canaux :
   * volume et coupure sont liés, et les traiter séparément produisait des
   * incohérences.
   *
   * Un canal coupé ne reçoit pas son volume : il le recevra au démutage, ce qui
   * évite d'écrire une rampe inaudible.
   */
  applyMix(mix: Record<StemName, StemState>): void {
    for (const [name, channel] of this.channels) {
      const settings = mix[name]
      if (!settings) continue

      channel.mute = settings.muted
      if (!settings.muted) {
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
   * Rampe sur la **source active** d'un canal, pas sur son canal de mixage.
   *
   * Distinction volontaire : les presets d'ambiance (Doux / Prière) doivent
   * pouvoir baisser un stem sans écraser le réglage de la table de mixage, que
   * l'utilisateur retrouvera intact en quittant le preset.
   *
   * « Source active » et non « player » : quand la batterie joue sur le kit, le
   * player du stem est déjà au silence, et lui envoyer la rampe du mode prière
   * ne baisserait rien — pire, la rampe de retour au mode normal le
   * ressusciterait, et l'on entendrait la batterie deux fois.
   */
  rampChannelSource(name: StemName, db: number, seconds: number): void {
    this.niveauSource.set(name, db)
    // En écoute comparée les deux sources sont actives : la rampe du preset
    // s'applique aux deux, sans quoi une seule oreille baisserait.
    if (this.comparaisons.has(name)) {
      this.player(name)?.volume.rampTo(db, seconds)
      this.alternates.get(name)?.volume.rampTo(db, seconds)
      return
    }
    const source = this.sourceActive(name)
    if (source) source.volume.rampTo(db, seconds)
  }

  /**
   * Branche une source de remplacement sur le canal d'un stem.
   *
   * Elle naît muette : c'est `setChannelSource` qui décide de ce qu'on entend,
   * et brancher ne doit jamais faire de bruit. Rend faux quand le canal n'est
   * pas câblé — un stem encore en vol, ou absent du chant — auquel cas
   * l'appelant garde la main sur son nœud.
   */
  attachAlternate(name: StemName, node: Tone.Volume): boolean {
    const channel = this.channels.get(name)
    if (!channel || this.isDisposed) return false

    this.alternates.get(name)?.disconnect()
    node.volume.value = SILENCE_DB
    node.connect(channel)
    this.alternates.set(name, node)
    if (!this.sources.has(name)) this.sources.set(name, 'audio')
    return true
  }

  /**
   * Choisit laquelle des deux sources du canal s'entend.
   *
   * Un fondu croisé de 25 ms, et non une coupure : déplacer le son d'une source
   * à l'autre au milieu d'une onde produit un clic, et sur la sono d'une église
   * un clic passe par tous les haut-parleurs à la fois. La même durée que le
   * raccord d'un saut, pour la même raison — voir `SPLICE_FADE_SECONDS`.
   *
   * Sans source de remplacement branchée, l'appel est ignoré : il n'y a rien
   * vers quoi basculer, et couper le stem laisserait un canal muet.
   */
  setChannelSource(
    name: StemName,
    source: ChannelSource,
    fadeSeconds = SPLICE_FADE_SECONDS,
  ): void {
    const alternate = this.alternates.get(name)
    const player = this.player(name)
    if (!alternate) return

    // Une écoute comparée en cours survit à la redite de sa propre source —
    // c'est le cas de chaque retouche dans l'éditeur, qui repasse par
    // `enableDrumKit` pour reprogrammer le kit. Elle ne survit pas à un vrai
    // changement : revenir au stem d'origine, c'est ne plus comparer.
    if (this.comparaisons.has(name)) {
      if (source === this.sources.get(name)) return
      this.defaireLaComparaison(name)
    }

    this.sources.set(name, source)
    // Le niveau retrouvé est celui du preset en cours, pas zéro : basculer sur
    // le kit pendant le mode prière ne doit pas remonter la batterie à plein.
    const niveau = this.niveauSource.get(name) ?? 0
    const versKit = source === 'kit'

    alternate.volume.rampTo(versKit ? niveau : SILENCE_DB, fadeSeconds)
    if (player) player.volume.rampTo(versKit ? SILENCE_DB : niveau, fadeSeconds)
  }

  /** Ce qui sonne sur ce canal. `audio` tant que rien n'a été branché. */
  channelSource(name: StemName): ChannelSource {
    return this.sources.get(name) ?? 'audio'
  }

  /**
   * Écoute comparée : le stem d'origine tout à gauche, la source de
   * remplacement tout à droite, toutes deux audibles.
   *
   * Chaque oreille reçoit une seule source — c'est ce qui rend un raté
   * audible en un passage, là où le fondu croisé habituel ne laisse jamais
   * entendre les deux en même temps. Le repli mono des panoramiques (leur
   * `channelCount` natif) est ici un comportement voulu, pas un défaut à
   * corriger comme sur les canaux : une source pannée à fond est mono par
   * destination.
   *
   * Sans effet quand il manque l'une des deux sources : comparer demande
   * d'avoir deux choses à comparer. `actif: false` défait le câblage et rend
   * les niveaux à `setChannelSource`, comme si la comparaison n'avait jamais
   * eu lieu.
   */
  setChannelComparison(name: StemName, actif: boolean): void {
    if (!actif) {
      if (this.comparaisons.has(name)) {
        this.defaireLaComparaison(name)
        this.setChannelSource(name, this.channelSource(name))
      }
      return
    }

    const channel = this.channels.get(name)
    const player = this.player(name)
    const alternate = this.alternates.get(name)
    if (!channel || !player || !alternate || this.isDisposed) return
    if (this.comparaisons.has(name)) return

    const gauche = new Tone.Panner(-1)
    const droite = new Tone.Panner(1)
    player.disconnect()
    player.connect(gauche)
    gauche.connect(channel)
    alternate.disconnect()
    alternate.connect(droite)
    droite.connect(channel)
    this.comparaisons.set(name, { gauche, droite })

    const niveau = this.niveauSource.get(name) ?? 0
    player.volume.rampTo(niveau, SPLICE_FADE_SECONDS)
    alternate.volume.rampTo(niveau, SPLICE_FADE_SECONDS)
  }

  /** Vrai si ce canal est en écoute comparée. */
  channelComparison(name: StemName): boolean {
    return this.comparaisons.has(name)
  }

  /** Rebranche les deux sources en direct sur le canal, sans toucher aux niveaux. */
  private defaireLaComparaison(name: StemName): void {
    const courante = this.comparaisons.get(name)
    if (!courante) return
    this.comparaisons.delete(name)

    const channel = this.channels.get(name)
    const player = this.player(name)
    const alternate = this.alternates.get(name)
    if (channel) {
      if (player) {
        player.disconnect()
        player.connect(channel)
      }
      if (alternate) {
        alternate.disconnect()
        alternate.connect(channel)
      }
    }
    courante.gauche.dispose()
    courante.droite.dispose()
  }

  /** Le nœud dont le niveau doit suivre les presets d'ambiance. */
  private sourceActive(name: StemName): Tone.Volume | Tone.Player | null {
    if (this.channelSource(name) === 'kit') return this.alternates.get(name) ?? null
    return this.player(name)
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate
    for (const name of this.stems) {
      const player = this.player(name)
      if (player) player.playbackRate = rate
    }
  }

  get disposed(): boolean {
    return this.isDisposed
  }

  /** Seul chemin de libération. Idempotent. */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true

    // Les panoramiques d'une écoute comparée, eux, sont à nous.
    this.comparaisons.forEach(({ gauche, droite }) => {
      gauche.dispose()
      droite.dispose()
    })
    this.comparaisons.clear()

    // Les sources de remplacement ne sont **pas** libérées ici : elles
    // appartiennent au moteur qui les a fabriquées, et c'est lui qui les
    // détruit. On se contente de les débrancher du canal qui va disparaître.
    this.alternates.forEach((node) => node.disconnect())
    this.alternates.clear()
    this.sources.clear()
    this.niveauSource.clear()

    this.channels.forEach((channel) => channel.dispose())
    this.channels.clear()
    this.sourceOf.clear()
    // L'ordre compte : les canaux d'abord, puis les sources, puis la sortie.
    // Toutes les vagues sont libérées, pas seulement la première — c'est là que
    // se jouent les centaines de mégaoctets de buffers décodés.
    this.containers.forEach((container) => container.dispose())
    this.containers.length = 0
    this.master.dispose()
  }
}
