/**
 * Le pad granulaire : un fichier, toutes les tonalités, aucune répétition.
 *
 * Un pad du commerce est une boucle de dix à vingt minutes, une par tonalité.
 * Le rejouer tel quel donne toujours exactement la même chose — c'est ce qui
 * rendait la nappe monocorde, autant en fichier qu'au synthé. Ici le fichier
 * est relu par synthèse granulaire, ce qui découple la hauteur de la vitesse
 * de lecture. Trois conséquences, et ce sont elles qui font tout l'intérêt :
 *
 *   - la hauteur vient de `detune`, donc **un seul fichier couvre les douze
 *     tonalités**, et un changement de tonalité peut *glisser* au lieu de se
 *     faire par fondu enchaîné ;
 *   - la vitesse vient de `playbackRate`, donc plusieurs couches parcourent le
 *     même fichier à des vitesses volontairement incommensurables : leur
 *     superposition n'a pas de période de répétition audible ;
 *   - chaque couche entre à un endroit tiré au hasard, donc deux lancements du
 *     même pad ne sonnent jamais pareil.
 *
 * Le matériau s'y prête : un pad est du son tenu sans transitoire, c'est-à-dire
 * le cas où le granulaire ne laisse pas d'artefact.
 *
 *     GrainPlayer ×N ─► Filter (passe-bas) ─► Gain (sortie) ─► appelant
 */

import * as Tone from 'tone'

import { acquirePadBuffer, isPadBufferReady } from './padBuffers'
import type { PadPreset } from './types'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/**
 * Écart en demi-tons de `from` vers `to`, ramené dans [-6, +6] : on transpose
 * toujours par le plus court chemin, sinon un Si vers un Do monterait de onze
 * demi-tons au lieu d'en descendre un.
 *
 * `null` si l'une des deux notes est inconnue — l'appelant décide alors s'il
 * préfère ne pas transposer plutôt que de transposer au hasard.
 */
export function semitoneDistance(from: string, to: string): number | null {
  const depart = NOTE_NAMES.indexOf(from)
  const arrivee = NOTE_NAMES.indexOf(to)
  if (depart === -1 || arrivee === -1) return null

  let ecart = (arrivee - depart + 12) % 12
  if (ecart > 6) ecart -= 12
  return ecart
}

/** Une couche de lecture du même fichier. */
interface Layer {
  /**
   * Vitesse de parcours du fichier. La hauteur n'en dépend pas : c'est tout
   * l'intérêt du granulaire. Les valeurs sont choisies sans rapport rationnel
   * simple entre elles pour que les couches ne se resynchronisent jamais.
   */
  rate: number
  /** Transposition propre à la couche, en demi-tons, en plus de la tonalité. */
  semitones: number
  db: number
}

interface Texture {
  layers: Layer[]
  /** Coupure du passe-bas de sortie, en hertz. */
  cutoff: number
  /** Taille de grain, en secondes. Plus c'est long, plus c'est lisse et flou. */
  grainSize: number
}

/**
 * Les trois textures reprennent les noms des presets du synthé : le sélecteur
 * de l'interface garde le même sens en mode fichier, il ne change plus de
 * forme d'onde mais d'empilement de couches.
 */
const TEXTURES: Record<PadPreset, Texture> = {
  warm: {
    layers: [
      { rate: 1, semitones: 0, db: 0 },
      { rate: 0.783, semitones: 0, db: -4 },
    ],
    cutoff: 1800,
    grainSize: 0.4,
  },
  bright: {
    layers: [
      { rate: 1, semitones: 0, db: 0 },
      { rate: 0.783, semitones: 0, db: -4 },
      { rate: 0.617, semitones: 12, db: -16 },
    ],
    cutoff: 5000,
    grainSize: 0.3,
  },
  strings: {
    layers: [
      { rate: 1, semitones: 0, db: 0 },
      { rate: 0.683, semitones: 0, db: -3 },
      { rate: 1.284, semitones: 0, db: -8 },
      { rate: 0.617, semitones: 12, db: -18 },
    ],
    cutoff: 3200,
    grainSize: 0.5,
  },
}

/** Le recouvrement vaut la moitié du grain : c'est le réglage le plus lisse. */
const OVERLAP_RATIO = 0.5

/** Période d'échantillonnage du glissando de tonalité, en millisecondes. */
const GLIDE_STEP_MS = 40

/**
 * Au-delà de cet écart, le granulaire s'entend. L'appelant s'en sert pour
 * décider entre glisser sur le fichier courant et enchaîner vers un autre.
 */
export const MAX_TRANSPOSE_SEMITONES = 6

export interface GranularPadOptions {
  /** Injectable pour rendre les tests déterministes. */
  random?: () => number
}

export class GranularPad {
  private voices: Tone.GrainPlayer[] = []
  /** Décalage propre de chaque couche, en cents. Figé au chargement. */
  private layerOffsets: number[] = []
  /**
   * Le fichier, décodé **une seule fois** et partagé par toutes les couches.
   * Sans lui, quatre couches sur le même pad de quinze mégaoctets, c'est
   * quatre téléchargements et quatre décodages pour le même son.
   *
   * Il ne nous appartient pas : il vient de `padBuffers`, où il survit à ce
   * pad-ci pour que le suivant démarre sans redécoder. C'est pourquoi
   * `dispose()` n'y touche pas.
   */
  private buffer: Tone.ToneAudioBuffer | null = null
  private filter: Tone.Filter | null = null
  private bus: Tone.Gain | null = null
  private ready: Promise<void> | null = null
  private glide: ReturnType<typeof setInterval> | null = null

  /** Transposition courante, en cents. Le glissando part toujours d'ici. */
  private detuneCents = 0

  private readonly random: () => number

  constructor(options: GranularPadOptions = {}) {
    this.random = options.random ?? Math.random
  }

  /** La sortie à brancher en aval. `null` tant que rien n'est chargé. */
  get output(): Tone.ToneAudioNode | null {
    return this.bus
  }

  get isLoaded(): boolean {
    return this.bus !== null
  }

  /** Le son est-il déjà là, donc jouable sans attente ? */
  get isAudible(): boolean {
    return this.buffer?.loaded ?? false
  }

  /**
   * Monte les couches et lance le chargement du fichier. Le graphe existe
   * immédiatement — seul le son attend le buffer, ce qui permet de brancher la
   * sortie et d'armer un fondu avant même que le fichier soit arrivé.
   *
   * Quand le fichier est déjà décodé — le cas courant dès le deuxième usage,
   * grâce à `padBuffers` — il n'y a plus d'attente du tout : les couches
   * naissent avec leur son.
   */
  load(url: string, preset: PadPreset, semitones = 0): void {
    this.dispose()

    const texture = TEXTURES[preset] ?? TEXTURES.warm
    this.detuneCents = semitones * 100

    const bus = new Tone.Gain(1)
    const filter = new Tone.Filter(texture.cutoff, 'lowpass')
    filter.connect(bus)

    // Le fichier n'est téléchargé et décodé qu'une fois — et grâce au cache,
    // qu'une fois *pour toute la session*, pas une fois par graphe. Les couches
    // se partagent le buffer.
    //
    // Deux précautions, toutes deux imposées par la mécanique de Tone.js. Une
    // couche branchée sur un buffer *encore vide* n'attend pas passivement : sa
    // copie interne s'inscrit sur le `onload` du buffer partagé — en
    // **écrasant** ce qui s'y trouvait. D'où :
    //
    //   - le chargement est suivi par la promesse rendue par le cache, jamais
    //     par `onload`, qu'une couche aura de toute façon remplacé ;
    //   - à l'arrivée du son, chaque couche se le voit remettre explicitement,
    //     puisque ce même mécanisme n'aurait prévenu que la dernière inscrite.
    //
    // Le buffer est demandé avant de monter les couches pour qu'elles s'y
    // rattachent avec un son déjà présent, ou déjà en cours de téléchargement.
    const dejaLa = isPadBufferReady(url)
    const { buffer, ready: chargement } = acquirePadBuffer(url)

    this.layerOffsets = texture.layers.map((layer) => layer.semitones * 100)
    const voices = texture.layers.map((layer) =>
      new Tone.GrainPlayer({
        url: buffer,
        loop: true,
        grainSize: texture.grainSize,
        overlap: texture.grainSize * OVERLAP_RATIO,
        playbackRate: layer.rate,
        detune: this.detuneCents + layer.semitones * 100,
        volume: layer.db,
      }).connect(filter),
    )
    this.voices = voices

    // Le son déjà décodé est arrivé avec les couches : rien à attendre, et
    // surtout rien à repousser d'un tour de boucle d'évènements — c'est ce qui
    // rend un changement de chant instantané.
    this.ready = dejaLa
      ? null
      : chargement.then(
          () => {
            if (this.voices !== voices) return // remplacé pendant le chargement
            for (const voice of voices) voice.buffer.set(buffer)
          },
          (erreur) => {
            // Un pad introuvable ne doit pas laisser une promesse en suspens ;
            // `start()` verra que le buffer est vide et ne lancera rien.
            console.warn('Fichier de pad illisible', url, erreur)
          },
        )

    this.buffer = buffer
    this.filter = filter
    this.bus = bus
  }

  /**
   * Démarre les couches dès que le fichier est là, chacune à un endroit tiré
   * au hasard. Sans minuterie de garde : on attend la promesse de chargement,
   * et rien ne démarre si elle n'aboutit pas — sans laisser d'horloge derrière
   * soi. Démarrer sur un buffer vide ferait tourner l'horloge du granulaire à
   * vide, ce qui lève à chaque grain au lieu de se taire proprement.
   */
  async start(): Promise<void> {
    const voices = this.voices
    if (voices.length === 0) return

    await this.ready
    if (this.voices !== voices) return // remplacé pendant le chargement
    if (!this.buffer?.loaded) return // fichier jamais arrivé

    const duree = this.buffer?.duration ?? 0
    for (const voice of voices) {
      try {
        voice.start(0, duree > 0 ? this.random() * duree : 0)
      } catch {
        /* voix libérée pendant l'attente */
      }
    }
  }

  /**
   * Transpose vers `semitones` par rapport à la note du fichier. Avec un
   * `glideSeconds` non nul, la nappe *module* au lieu de sauter : c'est ce que
   * fait un clavier qui monte d'un ton au dernier refrain, et c'est
   * précisément ce qu'un fondu enchaîné entre deux fichiers ne sait pas faire.
   *
   * `detune` n'est pas un signal côté Tone.js mais un simple nombre : le
   * glissando est donc rampé à la main, en courbe en S pour qu'il parte et
   * arrive sans à-coup.
   */
  setTranspose(semitones: number, glideSeconds = 0): void {
    this.stopGlide()

    const cible = semitones * 100
    if (glideSeconds <= 0 || this.voices.length === 0) {
      this.detuneCents = cible
      this.applyDetune()
      return
    }

    const depart = this.detuneCents
    const pas = GLIDE_STEP_MS / (glideSeconds * 1000)
    let avancement = 0

    this.glide = setInterval(() => {
      avancement = Math.min(1, avancement + pas)
      const lissage = avancement * avancement * (3 - 2 * avancement)
      this.detuneCents = depart + (cible - depart) * lissage
      this.applyDetune()
      if (avancement >= 1) this.stopGlide()
    }, GLIDE_STEP_MS)
  }

  /** Ouvre ou ferme le passe-bas de sortie. Sert au suivi du mixage. */
  setCutoff(hz: number, seconds = 0): void {
    if (!this.filter) return
    if (seconds > 0) this.filter.frequency.rampTo(hz, seconds)
    else this.filter.frequency.value = hz
  }

  /** Libère tout. Idempotent. */
  dispose(): void {
    this.stopGlide()

    for (const voice of this.voices) {
      try {
        voice.loop = false
        voice.stop()
      } catch {
        /* jamais démarrée */
      }
      try {
        voice.disconnect()
      } catch {
        /* déjà déconnectée */
      }
      voice.dispose()
    }
    this.voices = []
    this.layerOffsets = []

    for (const node of [this.filter, this.bus]) {
      if (!node) continue
      try {
        node.disconnect()
      } catch {
        /* déjà déconnecté */
      }
      node.dispose()
    }

    // Le buffer n'est pas libéré : il appartient au cache, qui le garde décodé
    // pour le prochain pad. C'est précisément ce qui rend le suivant instantané.
    this.buffer = null
    this.filter = null
    this.bus = null
    this.ready = null
  }

  private applyDetune(): void {
    this.voices.forEach((voice, index) => {
      voice.detune = this.detuneCents + (this.layerOffsets[index] ?? 0)
    })
  }

  private stopGlide(): void {
    if (this.glide === null) return
    clearInterval(this.glide)
    this.glide = null
  }
}
