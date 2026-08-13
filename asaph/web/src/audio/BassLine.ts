/**
 * Une basse transcrite : la liste des notes, et rien d'autre.
 *
 * Module **pur**, sur le modèle exact de `Transcription` et de `BeatGrid` :
 * aucune dépendance à Tone.js, à React ni au store. Instance immuable ; changer
 * la vitesse de lecture n'en modifie pas une, il en fabrique une autre.
 *
 * ## Pourquoi une classe à part et non un champ de `Transcription`
 *
 * Une frappe est un instant, une note est un intervalle. Les fondre dans un même
 * objet obligerait chaque lecteur à se demander laquelle des deux il tient, et
 * le jour où l'on ajouterait les accords — un intervalle *et* une qualité — le
 * même objet porterait trois formes. Trois classes de vingt lignes valent mieux
 * qu'une de soixante qui se souvient de ce qu'elle est.
 *
 * Ce qu'elles partagent, en revanche, se partage pour de bon : la même échelle
 * de temps, la même règle `withRate`, la même refus de quantifier.
 */

import type { BassData, TranscriptionPayload } from '../types'
import { VELOCITE_MAX } from './Transcription'

/** Une note : quand, combien de temps, quelle hauteur, avec quelle force. */
export interface BassNote {
  /** Secondes. Temps du contenu à la construction, temps du Transport après `withRate`. */
  readonly time: number
  /** Secondes. Ce qui distingue une note d'une frappe. */
  readonly duration: number
  /** Note MIDI. 28 est le mi grave d'une basse à quatre cordes. */
  readonly midi: number
  /** 1 à 127, comme une vélocité MIDI. */
  readonly velocity: number
  /**
   * 0 à 1 : à quel point la détection croyait à cette note. Absente sur une
   * note posée ou retouchée à la main — même règle que `DrumHit.confidence`.
   */
  readonly confidence?: number
}

/**
 * La même note, délestée du doute de la détection. Même rôle que `confirmee`
 * dans `Transcription` : retoucher une note, c'est trancher à sa place.
 */
function confirmee(note: BassNote): BassNote {
  if (note.confidence === undefined) return note
  const { confidence: _doute, ...reste } = note
  return reste
}

/**
 * Durée minimale d'une note rejouée, en secondes.
 *
 * Le serveur écarte déjà tout ce qui dure moins de 60 ms, mais cette classe est
 * aussi le point d'entrée d'une correction manuelle. Une note de durée nulle ne
 * s'entendrait pas du tout, ce qui est pire qu'inutile : elle occuperait une
 * voix du sampler pour rien.
 */
const DUREE_MINIMALE = 0.02

export class BassLine {
  readonly notes: readonly BassNote[]
  /** 0 à 1. `null` quand le serveur n'avait pas de grille à quoi comparer. */
  readonly confidence: number | null
  readonly source: 'auto' | 'manual'

  private constructor(
    notes: readonly BassNote[],
    confidence: number | null,
    source: 'auto' | 'manual',
  ) {
    this.notes = notes
    this.confidence = confidence
    this.source = source
  }

  /**
   * Construit une basse à partir de ce qu'a renvoyé le serveur.
   *
   * Rend `null` plutôt que de lever, comme `Transcription.fromDrums` : une
   * transcription illisible doit laisser le stem audio jouer, pas empêcher le
   * chant de se charger. Les notes malformées sont écartées une par une.
   */
  static from(payload: TranscriptionPayload | null | undefined): BassLine | null {
    if (!payload || payload.kind !== 'bass') return null

    const data = payload.data as Partial<BassData> | null | undefined
    if (!data || !Array.isArray(data.notes)) return null

    const notes: BassNote[] = []
    for (const brut of data.notes) {
      if (!Array.isArray(brut) || brut.length < 4) continue
      const [time, duration, midi, velocity] = brut
      if (!Number.isFinite(time) || time < 0) continue
      if (!Number.isFinite(duration) || duration < DUREE_MINIMALE) continue
      // Hors de l'étendue MIDI, il n'y a pas de fréquence à demander : mieux
      // vaut perdre la note que réclamer au sampler une hauteur qui n'existe pas.
      if (!Number.isFinite(midi) || midi < 0 || midi > 127) continue
      if (!Number.isFinite(velocity)) continue
      const note: BassNote = {
        time,
        duration,
        midi: Math.round(midi),
        velocity: Math.min(VELOCITE_MAX, Math.max(1, Math.round(velocity))),
      }
      // Cinquième élément optionnel : la confiance de la détection. Un tuple
      // à quatre éléments — voie pyin, correction manuelle — vaut « rien à
      // signaler ».
      const doute = brut.length >= 5 && Number.isFinite(brut[4]) ? brut[4] : undefined
      notes.push(
        doute === undefined
          ? note
          : { ...note, confidence: Math.min(1, Math.max(0, doute)) },
      )
    }
    if (notes.length === 0) return null

    notes.sort((a, b) => a.time - b.time)
    return new BassLine(
      notes,
      typeof payload.confidence === 'number' ? payload.confidence : null,
      payload.source === 'manual' ? 'manual' : 'auto',
    )
  }

  get length(): number {
    return this.notes.length
  }

  /** Instant de la dernière note. Sert à savoir jusqu'où la basse a de quoi jouer. */
  get lastNote(): number {
    return this.notes.length > 0 ? this.notes[this.notes.length - 1].time : 0
  }

  /** Les hauteurs jouées, de la plus grave à la plus aiguë. Sert au diagnostic. */
  get range(): { low: number; high: number } | null {
    if (this.notes.length === 0) return null
    const hauteurs = this.notes.map((n) => n.midi)
    return { low: Math.min(...hauteurs), high: Math.max(...hauteurs) }
  }

  /**
   * La même basse, lue à `rate` fois la vitesse d'origine.
   *
   * Les durées se divisent comme les instants — une note tenue reste tenue la
   * même fraction de mesure — mais **la hauteur, non** : c'est au moteur de
   * transposer l'échantillon, exactement comme pour le kit. La différence est
   * qu'ici l'omission ne s'entendrait pas « un peu bizarre » : elle sonnerait
   * franchement faux contre les stems, qui se transposent, eux.
   */
  withRate(rate: number): BassLine {
    if (!(rate > 0) || rate === 1) return this
    return new BassLine(
      this.notes.map((note) => ({
        ...note,
        time: note.time / rate,
        duration: note.duration / rate,
      })),
      this.confidence,
      this.source,
    )
  }

  /** Combien de notes commencent dans `[from, to[`. Sert à l'affichage et aux tests. */
  countBetween(from: number, to: number): number {
    return this.notes.filter((n) => n.time >= from && n.time < to).length
  }

  /**
   * Ajoute une note et rend la basse qui en résulte, retriée.
   *
   * Marque `source: 'manual'`, sur le même modèle que
   * `Transcription.withHit` : une ligne qu'on vient de toucher n'est plus ce
   * que la détection a produit, même avant tout enregistrement.
   */
  withNote(note: BassNote): BassLine {
    const propre: BassNote = {
      ...note,
      duration: Math.max(DUREE_MINIMALE, note.duration),
      midi: Math.min(127, Math.max(0, Math.round(note.midi))),
      velocity: Math.min(VELOCITE_MAX, Math.max(1, Math.round(note.velocity))),
    }
    const notes = [...this.notes, propre].sort((a, b) => a.time - b.time)
    return new BassLine(notes, this.confidence, 'manual')
  }

  /**
   * Retire une note.
   *
   * Comparaison par référence, comme `Transcription.withoutHit` : deux notes
   * identiques (même hauteur, même instant) sont plausibles, et seul l'objet
   * exact que l'appelant tient déjà désigne sans ambiguïté laquelle retirer.
   */
  withoutNote(note: BassNote): BassLine {
    return new BassLine(
      this.notes.filter((n) => n !== note),
      this.confidence,
      'manual',
    )
  }

  /**
   * La même note, à une autre force. Instant, durée et hauteur reconduits tels
   * quels — voir `Transcription.withVelocity`.
   */
  withVelocity(note: BassNote, velocity: number): BassLine {
    return this.withoutNote(note).withNote({ ...confirmee(note), velocity })
  }

  /** Déplace une note dans le temps et/ou en hauteur. Retrait suivi d'un ajout. */
  moved(note: BassNote, newTime: number, newMidi: number = note.midi): BassLine {
    return this.withoutNote(note).withNote({
      ...confirmee(note),
      time: Math.max(0, newTime),
      midi: newMidi,
    })
  }

  /**
   * Recopie le contenu d'une mesure dans une autre — mêmes règles que
   * `Transcription.withBarCopied`, à ceci près que la **durée** des notes suit
   * l'homothétie elle aussi : une ronde recopiée dans une mesure plus courte
   * reste une ronde, elle ne devient pas une blanche suivie d'un silence.
   */
  withBarCopied(source: [number, number], cible: [number, number]): BassLine {
    const [debutSource, finSource] = source
    const [debutCible, finCible] = cible
    const dureeSource = finSource - debutSource
    const dureeCible = finCible - debutCible
    if (dureeSource <= 0 || dureeCible <= 0) return this
    if (debutSource < finCible && debutCible < finSource) return this

    const rapport = dureeCible / dureeSource
    const notes = [
      ...this.notes.filter((note) => note.time < debutCible || note.time >= finCible),
      ...this.notes
        .filter((note) => note.time >= debutSource && note.time < finSource)
        .map((note) => ({
          // Le collage est un geste : les copies naissent confirmées.
          ...confirmee(note),
          time: debutCible + (note.time - debutSource) * rapport,
          duration: Math.max(DUREE_MINIMALE, note.duration * rapport),
        })),
    ].sort((a, b) => a.time - b.time)

    return new BassLine(notes, this.confidence, 'manual')
  }

  /**
   * Sérialise vers la forme attendue par `PUT .../transcriptions/bass`.
   *
   * La confiance repart avec la note qui en porte une, pour la même raison que
   * `Transcription.toDrumsData` : enregistrer ne doit pas éteindre les liserés
   * de doute des notes qu'on n'a pas encore écoutées.
   */
  toBassData(): BassData {
    return {
      notes: this.notes.map((note) =>
        note.confidence === undefined
          ? [note.time, note.duration, note.midi, note.velocity]
          : [note.time, note.duration, note.midi, note.velocity, note.confidence],
      ),
    }
  }
}
