/**
 * Le kit de batterie rejoué : des échantillons, et une liste d'instants.
 *
 *     Sampler(kick)  ─┐
 *     Sampler(snare) ─┤
 *     Sampler(hihat) ─┼──► Volume ──► PanVol du canal `drums`
 *     Sampler(crash) ─┤
 *     Sampler(tom)   ─┘
 *
 * Ce moteur n'est **pas** un séquenceur : il n'a pas de tempo, pas de mesure,
 * pas d'horloge à lui. Il reçoit une liste d'instants absolus et les confie au
 * Transport, la même horloge que celle des stems audio. C'est toute l'idée de
 * la transcription, et c'est ce qui rend la dérive impossible — il n'existe pas
 * deux horloges à recaler, même sur un enregistrement dont le tempo respire.
 *
 * Un second jeu de voix, muet dans ce schéma, sert uniquement l'aperçu au clic
 * de l'éditeur de correction — voir `auditionner` pour pourquoi il évite le
 * canal `drums`.
 *
 * ## Pourquoi `Tone.Part`
 *
 * Un `Transport.schedule` par frappe marcherait pour lire du début à la fin, et
 * seulement pour cela. `Part` gère en plus les deux choses qui font Asaph : le
 * saut de tête de lecture — sauter au refrain doit reprendre les frappes du
 * refrain, pas rejouer celles du couplet — et la boucle. Trois mille
 * événements y tiennent sans peine.
 *
 * ## Pourquoi un sampler et non un lecteur
 *
 * `Tone.Player` est monophonique : une cymbale relancée couperait la
 * précédente, et la charleston jouée pendant qu'elle résonne la couperait
 * aussi. `Tone.Sampler` crée une voix par frappe, ce qui est exactement le
 * comportement d'une batterie.
 */

import * as Tone from 'tone'

import { acquireKitBuffer, loadKitBuffers } from './kitBuffers'
import type { Kit } from './kits'
import { couchePour, urlsDuKit } from './kits'
import type { DrumHit, Transcription } from './Transcription'
import { VELOCITE_MAX } from './Transcription'

/** Fréquence d'une note MIDI, en Hz. La 440 est le la 3, note 69. */
function frequence(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Ce qu'un événement du `Part` transporte. Volontairement minimal. */
interface Evenement {
  time: number
  piece: string
  velocity: number
}

export class KitEngine {
  private readonly kit: Kit
  private readonly samplers: Map<string, Tone.Sampler>
  private part: Tone.Part<Evenement> | null = null
  private rate = 1
  private disposed = false

  /** Sortie du kit. Se branche sur le `PanVol` du canal qu'il remplace. */
  readonly output: Tone.Volume

  /**
   * Sortie dédiée à l'aperçu au clic — voir `auditionner`. Branchée sur la
   * destination directement, en dehors du graphe du chant : c'est ce qui la
   * fait entendre en pause, où `AudioEngine.pause` amène le master du chant à
   * `SILENCE_DB` le temps d'un fondu.
   */
  private readonly previewOutput: Tone.Volume

  /** Un second jeu de samplers, dédié à l'aperçu — voir `previewOutput`. */
  private readonly previewSamplers: Map<string, Tone.Sampler>

  /** Pièces du kit dont l'échantillon manquait. Vide dans le cas normal. */
  readonly missing: readonly string[]

  private readonly mutedPieces = new Set<string>()

  private constructor(
    kit: Kit,
    output: Tone.Volume,
    samplers: Map<string, Tone.Sampler>,
    previewOutput: Tone.Volume,
    previewSamplers: Map<string, Tone.Sampler>,
    missing: string[],
  ) {
    this.kit = kit
    this.output = output
    this.samplers = samplers
    this.previewOutput = previewOutput
    this.previewSamplers = previewSamplers
    this.missing = missing
  }

  /**
   * Charge les échantillons et câble le kit.
   *
   * Un fichier manquant ne fait pas échouer le montage : la pièce concernée
   * reste simplement muette, et son nom se retrouve dans `missing`. Un kit
   * amputé de sa cymbale reste très utilisable, alors que refuser tout le kit
   * pour un fichier absent rendrait la bascule impossible là où elle serait
   * presque parfaite.
   *
   * Les échantillons survivent au moteur : ils vivent dans `kitBuffers`, qui ne
   * les évince jamais. Monter puis démonter le kit ne coûte donc un décodage
   * qu'une fois par session.
   */
  static async monter(kit: Kit): Promise<KitEngine> {
    const echecs = new Set(await loadKitBuffers(urlsDuKit(kit)))

    const output = new Tone.Volume(0)
    const previewOutput = new Tone.Volume(0).toDestination()
    const samplers = new Map<string, Tone.Sampler>()
    const previewSamplers = new Map<string, Tone.Sampler>()
    const manquantes: string[] = []

    for (const [piece, couches] of Object.entries(kit.pieces)) {
      const jouables = couches.filter((couche) => !echecs.has(couche.url))
      if (jouables.length === 0) {
        manquantes.push(piece)
        continue
      }

      // Les buffers sont déjà décodés et mis en cache par `loadKitBuffers` ; en
      // donner la même référence à un second sampler ne redécode rien.
      const urls: Record<string, Tone.ToneAudioBuffer> = {}
      for (const couche of jouables) {
        urls[String(couche.midi)] = acquireKitBuffer(couche.url).buffer
      }

      const sampler = new Tone.Sampler({ urls })
      // Les échantillons sont tous normalisés à la même crête : sans cette
      // correction, la charleston sonnerait aussi fort que la grosse caisse.
      sampler.volume.value = kit.trim[piece] ?? 0
      sampler.connect(output)
      samplers.set(piece, sampler)

      const apercu = new Tone.Sampler({ urls })
      apercu.volume.value = kit.trim[piece] ?? 0
      apercu.connect(previewOutput)
      previewSamplers.set(piece, apercu)
    }

    return new KitEngine(kit, output, samplers, previewOutput, previewSamplers, manquantes)
  }

  /** Pièces effectivement jouables. */
  get pieces(): string[] {
    return [...this.samplers.keys()]
  }

  /** Nombre d'événements programmés. Sert aux tests et au diagnostic. */
  get scheduled(): number {
    return this.part?.length ?? 0
  }

  /**
   * (Re)programme la batterie. Remplace ce qui était programmé avant.
   *
   * `transcription` doit déjà être exprimée dans le temps du **Transport** —
   * c'est-à-dire passée par `withRate`. Ce moteur ne divise rien : une seule
   * fonction du code fait cette conversion, et ce n'est pas celle-ci.
   */
  schedule(transcription: Transcription | null): void {
    if (this.disposed) return

    this.part?.dispose()
    this.part = null
    if (!transcription) return

    const evenements = transcription.hits
      .filter((hit) => this.samplers.has(hit.piece))
      .map((hit: DrumHit) => ({
        time: hit.time,
        piece: hit.piece,
        velocity: hit.velocity,
      }))
    if (evenements.length === 0) return

    const part = new Tone.Part<Evenement>((time, evenement) => {
      this.frapper(evenement, time)
    }, evenements)
    // Démarré à zéro, Transport en marche ou non : `Part` ne déclenche que ce
    // qui est devant lui, et redéclenche ce qui repasse devant après un saut
    // en arrière. C'est pour cela qu'il n'y a rien à recaler ici.
    part.start(0)
    this.part = part
  }

  /**
   * Une frappe.
   *
   * La couche est choisie sur la vélocité — une frappe forte est un autre
   * échantillon, pas le même monté en volume — et la vélocité restante fait le
   * gain. La fréquence demandée porte l'homothétie de vitesse : à 110 %, on
   * réclame la note dix pour cent plus haut, et le sampler transpose
   * l'échantillon d'autant. Sans quoi le kit garderait sa hauteur pendant que
   * les stems se transposent, ce qui s'entend peu sur une batterie et sonnerait
   * franchement faux sur la basse du lot C.
   */
  private frapper(evenement: Evenement, time: number): void {
    if (this.mutedPieces.has(evenement.piece)) return

    const sampler = this.samplers.get(evenement.piece)
    if (!sampler) return

    const couche = couchePour(this.kit, evenement.piece, evenement.velocity)
    if (!couche) return

    sampler.triggerAttack(
      frequence(couche.midi) * this.rate,
      time,
      evenement.velocity / VELOCITE_MAX,
    )
  }

  /**
   * Vitesse de lecture. N'affecte que la **hauteur** des échantillons.
   *
   * Le placement des frappes, lui, vient de la transcription déjà mise à
   * l'échelle : deux responsabilités distinctes, deux endroits distincts, et
   * aucun risque de diviser deux fois.
   */
  setPlaybackRate(rate: number): void {
    this.rate = rate > 0 ? rate : 1
  }

  setVolume(db: number): void {
    this.output.volume.value = db
  }

  /**
   * Aperçu immédiat d'une pièce, hors grille — la voix qu'on entend en
   * cliquant une case de l'éditeur de correction.
   *
   * Passe par `previewSamplers`, un second jeu de voix qui ne rejoint jamais
   * le canal `drums` : celui-là traverse le graphe du chant, donc son master,
   * donc le fondu de `AudioEngine.pause` — or corriger une transcription se
   * fait précisément en pause. Coupée par `setPieceMuted()` comme n'importe
   * quelle frappe programmée : une pièce qu'on a choisi de ne plus entendre
   * reste muette au clic aussi. Voir `jouer()` pour l'absence volontaire d'un
   * instant explicite.
   */
  auditionner(piece: string, velocity: number): void {
    if (this.mutedPieces.has(piece)) return

    const sampler = this.previewSamplers.get(piece)
    if (!sampler) return

    const couche = couchePour(this.kit, piece, velocity)
    if (!couche) return

    sampler.triggerAttack(frequence(couche.midi) * this.rate, undefined, velocity / VELOCITE_MAX)
  }

  /**
   * Coupe ou rétablit une pièce, sans toucher aux autres.
   *
   * Prise à la source — dans `frapper()`, avant le déclenchement du sampler —
   * plutôt qu'en volume sur le sampler lui-même : une pièce coupée puis
   * rétablie retrouve exactement le gain de `kit.trim`, sans calcul à refaire.
   */
  setPieceMuted(piece: string, muted: boolean): void {
    if (muted) this.mutedPieces.add(piece)
    else this.mutedPieces.delete(piece)
  }

  /** Pièces actuellement coupées. */
  get muted(): ReadonlySet<string> {
    return this.mutedPieces
  }

  /** Libère le moteur. Les échantillons, eux, restent en cache. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true

    this.part?.dispose()
    this.part = null
    this.samplers.forEach((sampler) => sampler.dispose())
    this.samplers.clear()
    this.output.dispose()
    this.previewSamplers.forEach((sampler) => sampler.dispose())
    this.previewSamplers.clear()
    this.previewOutput.dispose()
  }
}
