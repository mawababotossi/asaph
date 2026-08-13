/**
 * Le moteur de pad : nappe de synthé ou fichier, avec sa chaîne d'effets.
 *
 * Deux sources possibles pour un même graphe de sortie :
 *
 *     PolySynth ──► Filter → Chorus → Delay → Reverb ─┐
 *                                                     ├─► Volume → destination
 *     GranularPad ─────────────────────────────────────┘
 *
 * Les deux sources ne s'excluent pas. En mode accord elles se partagent le
 * travail : la nappe enregistrée tient le lit, le synthé pose l'accord par
 * dessus, très en dessous d'elle — c'est `setSynthVolume` qui les départage.
 * Une nappe enregistrée sait changer de hauteur, pas de qualité ; la tierce ne
 * peut venir que de là.
 *
 * Le fichier court-circuite les effets : il est déjà traité, et `GranularPad`
 * porte son propre filtrage. Il n'est plus lu par un `Player` en boucle mais
 * par synthèse granulaire — voir `GranularPad` pour le pourquoi. Ce que ça
 * change ici : une transposition ne demande plus forcément un fondu enchaîné
 * vers un autre fichier, elle peut *glisser* sur le fichier courant.
 *
 * L'attente du chargement d'un fichier passe par une promesse sur `onload`,
 * là où l'ancien code sondait `player.loaded` toutes les 50 ms avec un
 * `setInterval` doublé d'un `setTimeout` de garde à 10 s — deux minuteries qui
 * survivaient au changement de chant.
 *
 * Le son décodé, lui, ne meurt pas avec le graphe : il vit dans `padBuffers`.
 * Détruire et reconstruire un `PadEngine` ne coûte donc plus un décodage de
 * quinze minutes de MP3 — voir ce module pour le pourquoi et le budget.
 */

import * as Tone from 'tone'

import { GranularPad } from './GranularPad'
import type { PadPreset } from './types'
import { SILENCE_DB } from './types'

export type { PadPreset }

interface PresetConfig {
  oscillator: { type: string; count: number; spread: number }
  envelope: { attack: number; decay: number; sustain: number; release: number }
  filterFrequency: number
  lfo: { rate: number; min: number; max: number }
}

const PRESETS: Record<PadPreset, PresetConfig> = {
  warm: {
    oscillator: { type: 'fatsine', count: 3, spread: 25 },
    envelope: { attack: 3, decay: 1.5, sustain: 0.85, release: 5 },
    filterFrequency: 1200,
    lfo: { rate: 0.08, min: 800, max: 1200 },
  },
  bright: {
    oscillator: { type: 'fatsawtooth', count: 3, spread: 15 },
    envelope: { attack: 2, decay: 1, sustain: 0.75, release: 4 },
    filterFrequency: 2500,
    lfo: { rate: 0.12, min: 1800, max: 2500 },
  },
  strings: {
    oscillator: { type: 'fattriangle', count: 4, spread: 30 },
    envelope: { attack: 3, decay: 1.5, sustain: 0.8, release: 4.5 },
    filterFrequency: 3500,
    lfo: { rate: 0.06, min: 2500, max: 3500 },
  },
}

/** Compense le voicing large (6 notes au lieu de 4). */
export const SYNTH_VOLUME_DB = -6

export class PadEngine {
  private synth: Tone.PolySynth | null = null
  private filter: Tone.Filter | null = null
  private chorus: Tone.Chorus | null = null
  private delay: Tone.FeedbackDelay | null = null
  private reverb: Tone.Reverb | null = null
  private lfo: Tone.LFO | null = null
  private gain: Tone.Volume | null = null
  private file: GranularPad | null = null

  /**
   * Niveau du synthé.
   *
   * Il vaut son nominal quand le synthé *est* le pad, et bien moins quand il ne
   * fait qu'ajouter un accord au-dessus d'une nappe enregistrée. Retenu ici
   * plutôt que passé à chaque appel : `applyPreset` recrée le synthé, et un
   * appelant qui oublierait le niveau le ferait bondir en pleine tenue.
   */
  private synthDb = SYNTH_VOLUME_DB

  /**
   * Les nœuds d'un fondu enchaîné en cours, qui survivent volontairement à leur
   * remplaçant le temps de s'éteindre. Sans ce suivi, un changement de chant
   * pendant un fondu laissait un player tourner sans propriétaire.
   */
  private readonly fading = new Set<Tone.ToneAudioNode>()

  /** Même chose pour les pads granulaires, qui ne sont pas des nœuds Tone. */
  private readonly fadingFiles = new Set<GranularPad>()

  private fadeTimers = new Set<ReturnType<typeof setTimeout>>()

  /**
   * Injecté jusqu'à `GranularPad` pour que les points d'entrée aléatoires des
   * couches soient reproductibles en test.
   */
  private readonly random: () => number

  constructor(options: { random?: () => number } = {}) {
    this.random = options.random ?? Math.random
  }

  /** Débloque le contexte audio. À appeler depuis un geste utilisateur. */
  async resume(): Promise<void> {
    await Tone.start()
  }

  get hasGraph(): boolean {
    return this.gain !== null
  }

  get hasFilePlayer(): boolean {
    return this.file !== null
  }

  /**
   * Un synthé est-il déjà en place ?
   *
   * L'appelant s'en sert pour ne pas le recréer : `applyPreset` libère le
   * précédent sans relâche, ce qui couperait net un accord tenu.
   */
  get hasSynth(): boolean {
    return this.synth !== null
  }

  /**
   * Le fichier courant est-il déjà décodé ?
   *
   * L'appelant s'en sert pour savoir s'il peut ouvrir le volume tout de suite
   * ou s'il doit attendre le fichier pour armer son fondu d'entrée.
   */
  get isFileAudible(): boolean {
    return this.file?.isAudible ?? false
  }

  /** Construit la chaîne d'effets. Détruit la précédente s'il en restait une. */
  build(volumeDb: number): void {
    this.dispose()
    this.synthDb = SYNTH_VOLUME_DB

    const filter = new Tone.Filter(1200, 'lowpass')
    const chorus = new Tone.Chorus(0.3, 3.5, 0.7).start()
    const delay = new Tone.FeedbackDelay('8n', 0.15)
    delay.wet.value = 0.12
    const reverb = new Tone.Reverb(8)
    reverb.wet.value = 0.6
    const gain = new Tone.Volume(volumeDb).toDestination()

    filter.connect(chorus)
    chorus.connect(delay)
    delay.connect(reverb)
    reverb.connect(gain)

    // Mouvement lent du filtre : c'est lui qui empêche la nappe de sonner figée.
    const lfo = new Tone.LFO(0.08, 800, 1200)
    lfo.connect(filter.frequency)
    lfo.start()

    this.filter = filter
    this.chorus = chorus
    this.delay = delay
    this.reverb = reverb
    this.gain = gain
    this.lfo = lfo
  }

  /**
   * Applique un preset. Le synthé est **recréé** à chaque fois : `PolySynth`
   * ne change pas de type d'oscillateur de façon fiable via `set()`.
   */
  applyPreset(preset: PadPreset, notesToRestore: string[] = []): void {
    if (!this.filter) return

    const config = PRESETS[preset]

    if (this.synth) {
      try {
        this.synth.releaseAll()
      } catch {
        /* le synthé peut avoir déjà été libéré */
      }
      this.synth.dispose()
    }

    const synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: config.oscillator as never,
      envelope: config.envelope,
    })
    synth.volume.value = this.synthDb
    synth.connect(this.filter)
    this.synth = synth

    this.filter.frequency.value = config.filterFrequency
    if (this.lfo) {
      this.lfo.frequency.value = config.lfo.rate
      this.lfo.min = config.lfo.min
      this.lfo.max = config.lfo.max
    }

    if (notesToRestore.length > 0) synth.triggerAttack(notesToRestore)
  }

  /** Ne déclenche que la différence : les notes tenues le restent sans réattaque. */
  setNotes(previous: string[], next: string[]): boolean {
    if (!this.synth) return false

    const aRelacher = previous.filter((note) => !next.includes(note))
    const aJouer = next.filter((note) => !previous.includes(note))

    if (aRelacher.length > 0) this.synth.triggerRelease(aRelacher)
    if (aJouer.length > 0) this.synth.triggerAttack(aJouer)
    return true
  }

  /**
   * Branche un fichier de pad, transposé de `semitones` par rapport à la note
   * qu'il contient.
   */
  attachFile(url: string, preset: PadPreset = 'warm', semitones = 0): void {
    if (!this.gain) return

    // Le fichier sortant est libéré ici, sauf s'il est déjà confié à un fondu
    // en cours — c'est ce dernier qui le libérera à son échéance.
    if (this.file && !this.fadingFiles.has(this.file)) this.file.dispose()

    const file = new GranularPad({ random: this.random })
    file.load(url, preset, semitones)
    file.output?.connect(this.gain)
    this.file = file
  }

  /**
   * Démarre le fichier dès qu'il est prêt. Sans minuterie de garde : si le
   * fichier n'arrive jamais, la promesse ne se résout pas et rien ne démarre —
   * ce qui est exactement le comportement voulu, sans laisser d'horloge
   * derrière soi.
   */
  async startFile(): Promise<void> {
    const file = this.file
    if (!file) return

    await file.start()
  }

  /**
   * Transpose le fichier courant. Avec un `glideSeconds` non nul la nappe
   * module au lieu de sauter — c'est ce qu'un fondu enchaîné entre deux
   * fichiers ne sait pas faire.
   */
  transposeFile(semitones: number, glideSeconds = 0): void {
    this.file?.setTranspose(semitones, glideSeconds)
  }

  setVolume(db: number): void {
    if (this.gain) this.gain.volume.value = db
  }

  /**
   * Règle le niveau du synthé seul, sans toucher au fichier.
   *
   * C'est ce qui permet à l'accord de colorer une nappe enregistrée au lieu de
   * la doubler : les deux sources arrivent sur le même `Volume` de sortie, et
   * seul ce réglage-ci les départage.
   */
  setSynthVolume(db: number): void {
    this.synthDb = db
    if (this.synth) this.synth.volume.value = db
  }

  rampVolume(db: number, seconds: number): void {
    if (this.gain) this.gain.volume.rampTo(db, seconds)
  }

  releaseAll(): void {
    try {
      this.synth?.releaseAll()
    } catch {
      /* noop */
    }
  }

  /**
   * Fondu enchaîné vers un autre fichier : l'ancien s'éteint sur une sortie
   * dédiée pendant que le nouveau monte sur la sortie principale.
   *
   * Les deux rampes partent **au même instant**, celui où le nouveau fichier
   * sonne réellement. L'ancien s'éteignait autrefois dès l'appel, sans attendre
   * personne : si le nouveau mettait trois secondes à se décoder, le fondu
   * laissait un trou de trois secondes — exactement là où le pad est censé
   * couvrir le passage d'un chant à l'autre. Un pad déjà en cache démarre dans
   * la foulée et le décalage ne se voit pas ; un pad froid fait maintenant
   * patienter l'ancien au lieu de couper.
   */
  crossfadeTo(
    url: string,
    targetDb: number,
    seconds: number,
    preset: PadPreset = 'warm',
    semitones = 0,
  ): void {
    if (!this.gain) return

    const ancien = this.file
    let sortieTemporaire: Tone.Volume | null = null
    if (ancien) {
      // Le niveau de départ est celui qu'on entend à cet instant, pas la cible :
      // enchaîner au milieu d'un fondu d'entrée faisait sinon remonter l'ancien
      // d'un coup avant de le redescendre.
      sortieTemporaire = new Tone.Volume(this.gain.volume.value).toDestination()
      ancien.output?.disconnect()
      ancien.output?.connect(sortieTemporaire)

      this.fadingFiles.add(ancien)
      this.fading.add(sortieTemporaire)
    }

    this.attachFile(url, preset, semitones)
    this.gain.volume.value = SILENCE_DB

    const sortant = sortieTemporaire
    void this.startFile().then(() => {
      this.gain?.volume.rampTo(targetDb, seconds)
      if (!ancien || !sortant) return

      sortant.volume.rampTo(SILENCE_DB, seconds)
      const minuterie = setTimeout(() => {
        this.fadeTimers.delete(minuterie)
        this.retirerFichierDuFondu(ancien)
        this.retirerDuFondu(sortant)
      }, seconds * 1000 + 200)
      this.fadeTimers.add(minuterie)
    })
  }

  private retirerDuFondu(node: Tone.ToneAudioNode): void {
    if (!this.fading.has(node)) return
    this.fading.delete(node)
    node.dispose()
  }

  private retirerFichierDuFondu(file: GranularPad): void {
    if (!this.fadingFiles.has(file)) return
    this.fadingFiles.delete(file)
    file.dispose()
  }

  /** Coupe tout son immédiatement, fondus en cours compris. */
  stopAll(): void {
    this.releaseAll()
    try {
      this.gain?.disconnect()
    } catch {
      /* déjà déconnecté */
    }

    this.dispose()
  }

  /** Libère l'intégralité du graphe. Idempotent. */
  dispose(): void {
    this.fadeTimers.forEach(clearTimeout)
    this.fadeTimers.clear()
    this.fading.forEach((node) => {
      try {
        node.dispose()
      } catch {
        /* noop */
      }
    })
    this.fading.clear()
    this.fadingFiles.forEach((file) => file.dispose())
    this.fadingFiles.clear()

    this.file?.dispose()

    const noeuds = [this.synth, this.filter, this.chorus, this.delay, this.reverb, this.lfo, this.gain]

    for (const node of noeuds) {
      if (!node) continue
      try {
        node.disconnect()
      } catch {
        /* déjà déconnecté */
      }
      node.dispose()
    }

    this.synth = null
    this.filter = null
    this.chorus = null
    this.delay = null
    this.reverb = null
    this.lfo = null
    this.gain = null
    this.file = null
  }
}
