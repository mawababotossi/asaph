/**
 * La basse rejouée : douze échantillons, et une liste de notes.
 *
 *     Sampler(basse) ──► Filter ──► Volume ──► PanVol du canal `bass`
 *
 * Même principe que `KitEngine`, et la même absence d'horloge propre : ce moteur
 * reçoit des instants absolus et les confie au Transport, celui des stems audio.
 * Aucune dérive n'est possible parce qu'il n'existe pas deux horloges à recaler.
 *
 * Un second sampler, muet dans ce schéma, sert uniquement l'aperçu au clic de
 * l'éditeur de correction — voir `auditionner` pour pourquoi il évite le canal
 * `bass`.
 *
 * ## Ce qui diffère du kit, et pourquoi
 *
 * **Une note a une fin.** Une frappe s'éteint toute seule, une corde de basse
 * sonne tant qu'on ne l'étouffe pas — d'où `triggerAttackRelease` et non
 * `triggerAttack`. L'étouffement fait partie du jeu qu'on rejoue : sans lui, un
 * enchaînement de croches deviendrait une bouillie de notes tenues.
 *
 * **La transposition s'entend.** Sur le kit, ne pas suivre la vitesse de lecture
 * donne une batterie légèrement à côté de son timbre. Sur la basse, cela donne
 * une **fausse note** contre des stems qui, eux, se transposent. La fréquence
 * demandée porte donc le taux de lecture, et c'est ce que ce moteur a de plus
 * important à faire.
 *
 * **Un seul sampler.** Le kit en a un par pièce parce qu'un sampler transpose
 * l'échantillon voisin quand la note manque, et qu'une cymbale ne doit jamais
 * remplacer une caisse claire. Ici c'est précisément le comportement voulu : les
 * douze prises couvrent une octave, et le voisin d'un fa dièse est un fa.
 *
 * **Une attaque qu'on n'entend pas.** C'est le seul endroit du projet où le son
 * rejoué s'écarte volontairement de celui de l'échantillon, et cela mérite d'être
 * dit : la note monte progressivement au lieu d'être pincée. Voir `ATTAQUE`.
 */

import * as Tone from 'tone'

import type { BassLine, BassNote } from './BassLine'
import type { Basse } from './basses'
import { urlsDeLaBasse } from './basses'
import { acquireKitBuffer, loadKitBuffers } from './kitBuffers'
import { VELOCITE_MAX } from './Transcription'

/**
 * Durée de montée d'une note, en secondes.
 *
 * Le pincement d'une corde est un transitoire large bande : c'est lui qui rend
 * le début d'une note repérable à l'oreille, et c'est lui qu'on ne veut plus
 * entendre. Quarante-cinq millisecondes de montée le remplacent par une note qui
 * *arrive* au lieu de commencer.
 *
 * Ce réglage ne compense pas un défaut de transcription et ne le prétend pas.
 * Il se trouve seulement qu'il en masque un, mesuré : sur un chant dont le stem
 * de basse ne contient presque pas de basse, les notes rendues ne tombent sur
 * aucune subdivision de la grille au-delà du hasard. Une attaque franche
 * souligne chacun de ces écarts ; une attaque voilée les rend inaudibles. Ce qui
 * ne rend pas la transcription juste — voir `docs/transcription.md`.
 */
export const ATTAQUE = 0.045

/**
 * Durée d'extinction d'une note, en secondes.
 *
 * Les notes transcrites sont **jointives** — mesuré sur la bibliothèque, le
 * silence médian entre deux notes vaut zéro. Chaque note est donc relâchée
 * exactement quand la suivante part, et le défaut de Tone (100 ms) laissait une
 * arête entre les deux. Deux cent cinquante millisecondes font que la queue de
 * l'une passe sous l'attaque de l'autre, ce qui est aussi ce que fait une vraie
 * corde qu'on ne va pas étouffer à la main.
 */
export const RELACHE = 0.25

/**
 * Durée d'un aperçu au clic, hors grille — voir `auditionner`.
 *
 * Une note transcrite tient jusqu'à la suivante ; un aperçu n'en a pas. Assez
 * courte pour ne pas traîner sur la case qu'on clique juste après, assez
 * longue pour laisser la montée de quarante-cinq millisecondes s'entendre.
 */
export const DUREE_AUDITION = 0.4

/**
 * Fréquence de coupure du filtre passe-bas, en hertz.
 *
 * L'autre moitié de « étouffé », et elle est de timbre et non d'enveloppe. Une
 * basse tient sa hauteur entre 40 et 100 Hz ; tout ce qui est au-dessus de
 * 800 Hz est le bruit de doigt, le contact de la corde sur la frette et le
 * grain du médiator. Douze décibels par octave, pas vingt-quatre : il s'agit de
 * voiler, pas de boucher.
 */
export const COUPURE_HZ = 800

/**
 * Ce dont on avance le départ de l'échantillon, en secondes.
 *
 * Une montée de quarante-cinq millisecondes place le milieu de la montée — donc
 * l'instant où l'oreille entend la note — à vingt-deux millisecondes après le
 * départ. Sans correction, toute la basse jouerait ce retard-là, et c'est
 * exactement le défaut que la transcription se donne tant de mal à éviter
 * (le recalage sur les attaques y gagne seize millisecondes en médiane).
 *
 * Ce n'est pas une quantification : on ne déplace aucune note vers un temps de
 * la grille. On aligne l'instant **perçu** sur l'instant détecté, ce que le
 * départ de l'échantillon faisait tant que l'attaque était instantanée.
 */
export const AVANCE = ATTAQUE / 2

/** Fréquence d'une note MIDI, en Hz. La 440 est le la 3, note 69. */
function frequence(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Ce qu'un événement du `Part` transporte. */
interface Evenement {
  time: number
  duration: number
  midi: number
  velocity: number
}

export class BassEngine {
  private readonly basse: Basse
  private readonly sampler: Tone.Sampler | null
  private readonly filtre: Tone.Filter | null
  private part: Tone.Part<Evenement> | null = null
  private rate = 1
  private disposed = false

  /** Sortie de la basse. Se branche sur le `PanVol` du canal qu'elle remplace. */
  readonly output: Tone.Volume

  /**
   * Un second sampler, dédié à l'aperçu au clic — voir `auditionner`. Branché
   * directement sur la destination, hors du graphe du chant : c'est ce qui le
   * fait entendre en pause, où `AudioEngine.pause` amène le master du chant à
   * `SILENCE_DB` le temps d'un fondu.
   */
  private readonly previewSampler: Tone.Sampler | null
  private readonly previewFiltre: Tone.Filter | null
  private readonly previewOutput: Tone.Volume

  /** URLs d'échantillons qui n'ont pas pu être chargées. Vide dans le cas normal. */
  readonly missing: readonly string[]

  private constructor(
    basse: Basse,
    output: Tone.Volume,
    sampler: Tone.Sampler | null,
    filtre: Tone.Filter | null,
    previewSampler: Tone.Sampler | null,
    previewFiltre: Tone.Filter | null,
    previewOutput: Tone.Volume,
    missing: string[],
  ) {
    this.basse = basse
    this.output = output
    this.sampler = sampler
    this.filtre = filtre
    this.previewSampler = previewSampler
    this.previewFiltre = previewFiltre
    this.previewOutput = previewOutput
    this.missing = missing
  }

  /**
   * Charge les échantillons et câble la basse.
   *
   * Un fichier manquant ne fait pas échouer le montage : le sampler se contente
   * des prises restantes et transpose davantage, ce qui reste très jouable. Tout
   * perdre en revanche donne un moteur muet, et `pieces` vaut alors `null` — à
   * l'appelant de refuser la bascule plutôt que d'installer un canal silencieux.
   */
  static async monter(basse: Basse): Promise<BassEngine> {
    const echecs = new Set(await loadKitBuffers(urlsDeLaBasse(basse)))

    const output = new Tone.Volume(0)
    const previewOutput = new Tone.Volume(0).toDestination()
    const jouables = basse.notes.filter((note) => !echecs.has(note.url))
    if (jouables.length === 0) {
      return new BassEngine(basse, output, null, null, null, null, previewOutput, [...echecs])
    }

    // Les buffers sont déjà décodés et mis en cache par `loadKitBuffers` ; en
    // donner la même référence au sampler d'aperçu ne redécode rien.
    const urls: Record<string, Tone.ToneAudioBuffer> = {}
    for (const note of jouables) {
      urls[String(note.midi)] = acquireKitBuffer(note.url).buffer
    }

    // `linear` et non le défaut `exponential` : une montée exponentielle part
    // vite puis ralentit, ce qui laisse justement entendre un départ. La rampe
    // droite est celle qui ne s'annonce pas.
    const sampler = new Tone.Sampler({
      urls,
      attack: ATTAQUE,
      release: RELACHE,
      curve: 'linear',
    })
    sampler.volume.value = basse.trim

    const filtre = new Tone.Filter({
      type: 'lowpass',
      frequency: COUPURE_HZ,
      rolloff: -12,
    })
    sampler.connect(filtre)
    filtre.connect(output)

    const previewSampler = new Tone.Sampler({
      urls,
      attack: ATTAQUE,
      release: RELACHE,
      curve: 'linear',
    })
    previewSampler.volume.value = basse.trim
    const previewFiltre = new Tone.Filter({
      type: 'lowpass',
      frequency: COUPURE_HZ,
      rolloff: -12,
    })
    previewSampler.connect(previewFiltre)
    previewFiltre.connect(previewOutput)

    return new BassEngine(
      basse,
      output,
      sampler,
      filtre,
      previewSampler,
      previewFiltre,
      previewOutput,
      [...echecs],
    )
  }

  /** Vrai quand au moins une prise est chargée. Faux = moteur muet, à refuser. */
  get playable(): boolean {
    return this.sampler !== null
  }

  /** Nombre d'événements programmés. Sert aux tests et au diagnostic. */
  get scheduled(): number {
    return this.part?.length ?? 0
  }

  /**
   * (Re)programme la basse. Remplace ce qui était programmé avant.
   *
   * `ligne` doit déjà être exprimée dans le temps du **Transport**, c'est-à-dire
   * passée par `withRate`. Ce moteur ne divise rien : une seule fonction du code
   * fait cette conversion, et ce n'est pas celle-ci.
   */
  schedule(ligne: BassLine | null): void {
    if (this.disposed) return

    this.part?.dispose()
    this.part = null
    if (!ligne || !this.sampler) return

    const evenements = ligne.notes.map((note: BassNote) => ({
      time: note.time,
      duration: note.duration,
      midi: note.midi,
      velocity: note.velocity,
    }))
    if (evenements.length === 0) return

    const part = new Tone.Part<Evenement>((time, evenement) => {
      this.jouer(evenement, time)
    }, evenements)
    part.start(0)
    this.part = part
  }

  /**
   * Une note.
   *
   * La fréquence demandée porte l'homothétie de vitesse : à 110 %, on réclame la
   * note dix pour cent plus haut, et le sampler transpose l'échantillon
   * d'autant. La **durée**, elle, ne se multiplie pas ici — la ligne reçue est
   * déjà dans le temps du Transport, et la remultiplier reviendrait à diviser
   * deux fois.
   *
   * L'échantillon part `AVANCE` plus tôt pour que le milieu de sa montée tombe
   * sur l'instant transcrit ; la durée est allongée d'autant, sans quoi avancer
   * le départ raccourcirait la note. Le `max(0, …)` couvre le seul cas limite,
   * une note programmée dans les premières millisecondes du contexte audio.
   */
  private jouer(evenement: Evenement, time: number): void {
    if (!this.sampler) return
    this.sampler.triggerAttackRelease(
      frequence(evenement.midi) * this.rate,
      evenement.duration + AVANCE,
      Math.max(0, time - AVANCE),
      evenement.velocity / VELOCITE_MAX,
    )
  }

  /**
   * Vitesse de lecture. N'affecte que la **hauteur** des échantillons.
   *
   * Le placement des notes vient de la ligne déjà mise à l'échelle : deux
   * responsabilités distinctes, deux endroits distincts, aucun risque de
   * diviser deux fois.
   */
  setPlaybackRate(rate: number): void {
    this.rate = rate > 0 ? rate : 1
  }

  setVolume(db: number): void {
    this.output.volume.value = db
  }

  /**
   * Aperçu immédiat d'une note, hors grille — la voix qu'on entend en
   * cliquant une case du piano roll. Muet si aucun échantillon n'a pu être
   * chargé, comme le reste de ce moteur.
   *
   * Passe par `previewSampler`, qui ne rejoint jamais le canal `bass` : celui
   * du canal traverse le graphe du chant, donc son master, donc le fondu de
   * `AudioEngine.pause` — or corriger une transcription se fait précisément
   * en pause.
   *
   * Pas d'instant explicite non plus, et surtout pas un `Tone.now()` calculé
   * ici : le temps qu'il mette à atteindre le sampler suffit à le faire
   * tomber derrière l'horloge audio, et la note passe alors sans un son.
   * Laissé vide, c'est Tone qui lit l'horloge au moment même où il programme
   * l'attaque.
   */
  auditionner(midi: number, velocity: number): void {
    if (!this.previewSampler) return
    this.previewSampler.triggerAttackRelease(
      frequence(midi) * this.rate,
      DUREE_AUDITION,
      undefined,
      velocity / VELOCITE_MAX,
    )
  }

  /** L'instrument monté. Sert aux tests et au diagnostic. */
  get instrument(): Basse {
    return this.basse
  }

  /** Libère le moteur. Les échantillons, eux, restent en cache. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true

    this.part?.dispose()
    this.part = null
    this.sampler?.dispose()
    this.filtre?.dispose()
    this.output.dispose()
    this.previewSampler?.dispose()
    this.previewFiltre?.dispose()
    this.previewOutput.dispose()
  }
}
