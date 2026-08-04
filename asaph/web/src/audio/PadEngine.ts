/**
 * Le moteur de pad : nappe de synthé ou fichier bouclé, avec sa chaîne d'effets.
 *
 * Deux sources possibles pour un même graphe de sortie :
 *
 *     PolySynth ─┐
 *                ├─► Filter → Chorus → Delay → Reverb → Volume → destination
 *     Player ────┘   (le fichier court-circuite les effets : il est déjà traité)
 *
 * L'attente du chargement d'un fichier passe par une promesse sur `onload`,
 * là où l'ancien code sondait `player.loaded` toutes les 50 ms avec un
 * `setInterval` doublé d'un `setTimeout` de garde à 10 s — deux minuteries qui
 * survivaient au changement de chant.
 */

import * as Tone from 'tone'

import { SILENCE_DB } from './types'

export type PadPreset = 'warm' | 'bright' | 'strings'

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
const SYNTH_VOLUME_DB = -6

/** Les fichiers de pad démarrent à 3 s : le début contient souvent une attaque. */
export const PAD_FILE_OFFSET_SECONDS = 3

export class PadEngine {
  private synth: Tone.PolySynth | null = null
  private filter: Tone.Filter | null = null
  private chorus: Tone.Chorus | null = null
  private delay: Tone.FeedbackDelay | null = null
  private reverb: Tone.Reverb | null = null
  private lfo: Tone.LFO | null = null
  private gain: Tone.Volume | null = null
  private filePlayer: Tone.Player | null = null
  private filePlayerReady: Promise<void> | null = null

  /**
   * Les nœuds d'un fondu enchaîné en cours, qui survivent volontairement à leur
   * remplaçant le temps de s'éteindre. Sans ce suivi, un changement de chant
   * pendant un fondu laissait un player tourner sans propriétaire.
   */
  private readonly fading = new Set<Tone.ToneAudioNode>()

  private fadeTimers = new Set<ReturnType<typeof setTimeout>>()

  /** Débloque le contexte audio. À appeler depuis un geste utilisateur. */
  async resume(): Promise<void> {
    await Tone.start()
  }

  get hasGraph(): boolean {
    return this.gain !== null
  }

  get hasFilePlayer(): boolean {
    return this.filePlayer !== null
  }

  /** Construit la chaîne d'effets. Détruit la précédente s'il en restait une. */
  build(volumeDb: number): void {
    this.dispose()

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
    synth.volume.value = SYNTH_VOLUME_DB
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

  /** Branche un fichier de pad. La promesse de chargement est mémorisée. */
  attachFile(url: string): void {
    if (!this.gain) return

    let resoudre: () => void = () => {}
    this.filePlayerReady = new Promise<void>((resolve) => {
      resoudre = resolve
    })

    this.filePlayer = new Tone.Player({
      url,
      loop: true,
      autostart: false,
      onload: () => resoudre(),
    }).connect(this.gain)
  }

  /**
   * Démarre le fichier dès qu'il est prêt. Sans minuterie de garde : si le
   * fichier n'arrive jamais, la promesse ne se résout pas et rien ne démarre —
   * ce qui est exactement le comportement voulu, sans laisser d'horloge
   * derrière soi.
   */
  async startFile(offsetSeconds = PAD_FILE_OFFSET_SECONDS): Promise<void> {
    const player = this.filePlayer
    if (!player) return

    await this.filePlayerReady
    if (this.filePlayer !== player) return // remplacé entre-temps

    try {
      player.start(0, offsetSeconds)
    } catch {
      /* player libéré pendant l'attente */
    }
  }

  setVolume(db: number): void {
    if (this.gain) this.gain.volume.value = db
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
   */
  crossfadeTo(url: string, targetDb: number, seconds: number): void {
    if (!this.gain) return

    const ancien = this.filePlayer
    if (ancien) {
      const sortieTemporaire = new Tone.Volume(targetDb).toDestination()
      ancien.disconnect()
      ancien.connect(sortieTemporaire)
      sortieTemporaire.volume.rampTo(SILENCE_DB, seconds)

      this.fading.add(ancien)
      this.fading.add(sortieTemporaire)

      const minuterie = setTimeout(() => {
        this.fadeTimers.delete(minuterie)
        this.retirerDuFondu(ancien)
        this.retirerDuFondu(sortieTemporaire)
      }, seconds * 1000 + 200)
      this.fadeTimers.add(minuterie)
    }

    this.attachFile(url)
    this.gain.volume.value = SILENCE_DB
    void this.startFile().then(() => {
      this.gain?.volume.rampTo(targetDb, seconds)
    })
  }

  private retirerDuFondu(node: Tone.ToneAudioNode): void {
    if (!this.fading.has(node)) return
    this.fading.delete(node)
    try {
      const player = node as Tone.Player
      if (typeof player.stop === 'function' && 'loop' in player) {
        player.loop = false
        player.stop()
      }
    } catch {
      /* noop */
    }
    node.dispose()
  }

  /** Coupe tout son immédiatement, fondus en cours compris. */
  stopAll(): void {
    this.fadeTimers.forEach(clearTimeout)
    this.fadeTimers.clear()
    this.fading.forEach((node) => this.retirerDuFondu(node))
    this.fading.clear()

    this.releaseAll()
    if (this.filePlayer) {
      try {
        this.filePlayer.loop = false
        this.filePlayer.stop()
      } catch {
        /* jamais démarré */
      }
    }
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

    const noeuds = [
      this.filePlayer,
      this.synth,
      this.filter,
      this.chorus,
      this.delay,
      this.reverb,
      this.lfo,
      this.gain,
    ]

    if (this.filePlayer) {
      try {
        this.filePlayer.loop = false
        this.filePlayer.stop()
      } catch {
        /* jamais démarré */
      }
    }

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
    this.filePlayer = null
    this.filePlayerReady = null
  }
}
