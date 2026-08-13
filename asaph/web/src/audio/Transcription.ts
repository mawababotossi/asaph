/**
 * Une batterie transcrite : la liste des frappes, et rien d'autre.
 *
 * Module **pur**, sur le modèle exact de `BeatGrid` : aucune dépendance à
 * Tone.js, à React ni au store. Il ne fait que porter des instants et répondre
 * à des questions dessus, ce qui le rend testable au millième de seconde, sans
 * audio.
 *
 * Une instance est immuable. Changer la vitesse de lecture n'en modifie pas
 * une, il en fabrique une autre (`withRate`) — même discipline que la grille,
 * et pour la même raison : mélanger deux échelles de temps est le genre de bug
 * qu'on ne diagnostique jamais pendant un culte.
 *
 * ## Une seule horloge
 *
 * Le serveur rend des instants dans le **temps du contenu**, à vitesse 1.
 * `StemGraph.setPlaybackRate(r)` accélère les players sans toucher au
 * Transport : une frappe située en `t` dans le contenu s'entend donc en `t / r`
 * sur l'horloge du Transport, seule que le séquenceur sache viser. `withRate`
 * fait cette division, et c'est le seul endroit du code qui la fasse.
 *
 * ## Aucune quantification
 *
 * Les instants ne sont jamais recalés sur la grille. Le micro-décalage d'un
 * batteur est précisément ce qui fait qu'on reconnaît un morceau ; la grille
 * sert à *mesurer* la confiance, jamais à déplacer une frappe.
 */

import type { DrumsData, TranscriptionPayload } from '../types'

/** Une frappe : quand, quoi, et avec quelle force. */
export interface DrumHit {
  /** Secondes. Temps du contenu à la construction, temps du Transport après `withRate`. */
  readonly time: number
  /** Nom de la pièce, tel que la transcription le déclare. */
  readonly piece: string
  /** 1 à 127, comme une vélocité MIDI. */
  readonly velocity: number
  /**
   * 0 à 1 : à quel point la détection croyait à cette frappe. Absente sur une
   * frappe posée ou retouchée à la main — le doute d'une machine n'a pas de
   * sens sur un geste humain, et c'est ce qui éteint le marquage de l'éditeur
   * dès qu'on a tranché à l'oreille.
   */
  readonly confidence?: number
}

/**
 * La même frappe, délestée du doute de la détection.
 *
 * Appelée par tout ce qui retouche une frappe existante (`withVelocity`,
 * `moved`, `withBarCopied`) : l'utilisateur vient de trancher, la case n'a
 * plus à porter de liseré d'incertitude.
 */
function confirmee(hit: DrumHit): DrumHit {
  if (hit.confidence === undefined) return hit
  const { confidence: _doute, ...reste } = hit
  return reste
}

/** Vélocité maximale, et diviseur pour passer en gain 0-1. */
export const VELOCITE_MAX = 127

/**
 * En dessous de quelle confiance une frappe ou une note mérite le liseré de
 * doute dans l'éditeur.
 *
 * Seuil PROVISOIRE, posé sur du raisonnement et non sur une mesure — même
 * doctrine que les seuils des filtres de détection côté serveur : c'est en
 * corrigeant de vrais chants qu'on saura s'il marque trop ou trop peu. Il vit
 * ici plutôt que dans les grilles pour n'exister qu'une fois : deux grilles
 * qui douteraient à des seuils différents seraient une énigme, pas une aide.
 */
export const CONFIANCE_DOUTEUSE = 0.5

export class Transcription {
  readonly hits: readonly DrumHit[]
  /** 0 à 1. `null` quand le serveur n'avait pas de grille à quoi comparer. */
  readonly confidence: number | null
  readonly source: 'auto' | 'manual'

  private constructor(
    hits: readonly DrumHit[],
    confidence: number | null,
    source: 'auto' | 'manual',
  ) {
    this.hits = hits
    this.confidence = confidence
    this.source = source
  }

  /**
   * Construit une batterie à partir de ce qu'a renvoyé le serveur.
   *
   * Retourne `null` plutôt que de lever, comme `BeatGrid.from` : une
   * transcription illisible doit laisser le stem audio jouer, pas empêcher le
   * chant de se charger. Une batterie sans une seule frappe exploitable rend
   * `null` elle aussi — basculer dessus donnerait un canal muet, ce qui serait
   * bien pire que le stem qu'on remplace.
   *
   * Les frappes malformées sont **écartées une par une** au lieu de condamner
   * l'ensemble : deux mille neuf cents frappes justes valent mieux que rien
   * parce que la trois millième porte un index de pièce inconnu.
   */
  static fromDrums(payload: TranscriptionPayload | null | undefined): Transcription | null {
    if (!payload || payload.kind !== 'drums') return null

    const data = payload.data as Partial<DrumsData> | null | undefined
    if (!data || !Array.isArray(data.pieces) || !Array.isArray(data.hits)) return null

    const pieces = data.pieces.filter((nom): nom is string => typeof nom === 'string')
    if (pieces.length === 0) return null

    const hits: DrumHit[] = []
    for (const brut of data.hits) {
      if (!Array.isArray(brut) || brut.length < 3) continue
      const [time, index, velocity] = brut
      if (!Number.isFinite(time) || time < 0) continue
      if (!Number.isInteger(index) || index < 0 || index >= pieces.length) continue
      if (!Number.isFinite(velocity)) continue
      const frappe: DrumHit = {
        time,
        piece: pieces[index],
        // Une vélocité nulle est une frappe qu'on n'entendrait pas ; une
        // vélocité au-delà de 127 saturerait. Le serveur borne déjà, mais
        // cette classe est aussi le point d'entrée d'une correction manuelle.
        velocity: Math.min(VELOCITE_MAX, Math.max(1, Math.round(velocity))),
      }
      // Quatrième élément optionnel : la confiance de la détection. Un tuple
      // à trois éléments reste légitime — correction manuelle, ancienne
      // détection, voie par bandes — et vaut « rien à signaler ».
      const doute = brut.length >= 4 && Number.isFinite(brut[3]) ? brut[3] : undefined
      hits.push(
        doute === undefined
          ? frappe
          : { ...frappe, confidence: Math.min(1, Math.max(0, doute)) },
      )
    }
    if (hits.length === 0) return null

    hits.sort((a, b) => a.time - b.time)
    return new Transcription(
      hits,
      typeof payload.confidence === 'number' ? payload.confidence : null,
      payload.source === 'manual' ? 'manual' : 'auto',
    )
  }

  /** Les pièces effectivement frappées, dans l'ordre de première apparition. */
  get pieces(): string[] {
    return [...new Set(this.hits.map((hit) => hit.piece))]
  }

  get length(): number {
    return this.hits.length
  }

  /** Instant de la dernière frappe. Sert à savoir jusqu'où le kit a de quoi jouer. */
  get lastHit(): number {
    return this.hits.length > 0 ? this.hits[this.hits.length - 1].time : 0
  }

  /**
   * La même batterie, lue à `rate` fois la vitesse d'origine.
   *
   * Homothétie pure, identique à `BeatGrid.withRate` : une frappe située à `t`
   * dans le contenu s'entend à `t / rate` sur l'horloge du Transport, puisque
   * les players avancent `rate` fois plus vite que lui.
   *
   * Ce que cette méthode ne fait **pas** : transposer l'échantillon. Les stems
   * audio changent de hauteur avec la vitesse, un échantillon déclenché non —
   * c'est au moteur de multiplier son `playbackRate` par le même facteur. Sur
   * une batterie l'écart s'entend peu ; sur la basse du lot C il produirait une
   * fausse note à chaque frappe.
   */
  withRate(rate: number): Transcription {
    if (!(rate > 0) || rate === 1) return this
    return new Transcription(
      this.hits.map((hit) => ({ ...hit, time: hit.time / rate })),
      this.confidence,
      this.source,
    )
  }

  /**
   * Combien de frappes tombent dans `[from, to[`.
   *
   * Sert à l'affichage — savoir si une section est nourrie ou vide — et aux
   * tests. La lecture, elle, prend tout d'un coup : `Tone.Part` veut la liste
   * entière et se charge lui-même de ce qui est passé.
   */
  countBetween(from: number, to: number): number {
    return this.hits.filter((hit) => hit.time >= from && hit.time < to).length
  }

  /**
   * Ajoute une frappe et rend la batterie qui en résulte, retriée.
   *
   * Marque `source: 'manual'` : une batterie qu'on vient de toucher n'est plus
   * ce que la détection a produit, même avant tout enregistrement — l'éditeur
   * s'en sert pour savoir qu'il y a quelque chose à sauvegarder.
   */
  withHit(hit: DrumHit): Transcription {
    const propre: DrumHit = {
      ...hit,
      velocity: Math.min(VELOCITE_MAX, Math.max(1, Math.round(hit.velocity))),
    }
    const hits = [...this.hits, propre].sort((a, b) => a.time - b.time)
    return new Transcription(hits, this.confidence, 'manual')
  }

  /**
   * Retire une frappe.
   *
   * Comparaison par référence, pas par valeur : les frappes n'ont pas
   * d'identifiant, et deux frappes identiques (même pièce, même instant) sont
   * plausibles sur un motif serré. L'appelant doit donc passer l'objet exact
   * qu'il tient déjà — celui reçu de `hits` — pas une copie reconstruite.
   */
  withoutHit(hit: DrumHit): Transcription {
    return new Transcription(
      this.hits.filter((h) => h !== hit),
      this.confidence,
      'manual',
    )
  }

  /**
   * La même frappe, à une autre force.
   *
   * L'instant d'origine est reconduit tel quel : une frappe qu'on adoucit ne
   * bouge pas, et la faire passer par la grille serait précisément la
   * quantification que cette classe refuse (voir l'en-tête). `withHit` borne
   * déjà la vélocité, il n'y a rien à borner de plus ici.
   */
  withVelocity(hit: DrumHit, velocity: number): Transcription {
    return this.withoutHit(hit).withHit({ ...confirmee(hit), velocity })
  }

  /** Déplace une frappe dans le temps. Équivalent à un retrait suivi d'un ajout. */
  moved(hit: DrumHit, newTime: number): Transcription {
    return this.withoutHit(hit).withHit({ ...confirmee(hit), time: Math.max(0, newTime) })
  }

  /**
   * Recopie le contenu d'une mesure dans une autre, en remplaçant ce qui s'y
   * trouvait.
   *
   * Les instants sont transposés **proportionnellement**, et non décalés d'une
   * durée fixe : sur un enregistrement dont le tempo respire, deux mesures
   * n'ont pas la même longueur, et un motif recopié doit garder sa place
   * relative dans la mesure — sinon la dernière croche d'une mesure un peu
   * lente déborderait sur la suivante.
   *
   * Le collage efface **tout** le contenu de la mesure cible, toutes pièces
   * confondues. C'est le comportement le plus prévisible qui soit, et il se
   * défait d'un Ctrl+Z ; fusionner deux motifs demanderait à l'appelant de
   * savoir lequel gagne, ce qu'il ne sait pas non plus.
   *
   * Deux mesures qui se recouvrent rendent la même instance : il n'y a rien à
   * copier d'une mesure sur elle-même, et le cas se produit au premier
   * double-clic.
   */
  withBarCopied(source: [number, number], cible: [number, number]): Transcription {
    const [debutSource, finSource] = source
    const [debutCible, finCible] = cible
    const dureeSource = finSource - debutSource
    const dureeCible = finCible - debutCible
    if (dureeSource <= 0 || dureeCible <= 0) return this
    if (debutSource < finCible && debutCible < finSource) return this

    const hits = [
      ...this.hits.filter((hit) => hit.time < debutCible || hit.time >= finCible),
      ...this.hits
        .filter((hit) => hit.time >= debutSource && hit.time < finSource)
        .map((hit) => ({
          // Le collage est un geste : les copies naissent confirmées, même si
          // l'original de la mesure source garde, lui, son doute.
          ...confirmee(hit),
          time: debutCible + ((hit.time - debutSource) / dureeSource) * dureeCible,
        })),
    ].sort((a, b) => a.time - b.time)

    return new Transcription(hits, this.confidence, 'manual')
  }

  /**
   * Sérialise vers la forme attendue par `PUT .../transcriptions/drums`.
   *
   * `pieces` est reconstruite à partir des frappes actuelles plutôt que
   * conservée depuis la lecture d'origine : une pièce qu'on aurait vidée de
   * toute frappe n'a pas de raison de continuer à occuper un index, et une
   * pièce nouvellement frappée doit en recevoir un. Les index de `hits` sont
   * donc toujours cohérents avec le `pieces` qui les accompagne.
   *
   * La confiance repart avec la frappe qui en porte une : sans cet
   * aller-retour, le premier enregistrement éteindrait tous les liserés de
   * doute, y compris sur les frappes qu'on n'a pas encore écoutées.
   */
  toDrumsData(): DrumsData {
    const pieces = this.pieces
    const index = new Map(pieces.map((piece, i) => [piece, i]))
    return {
      pieces,
      hits: this.hits.map((hit) =>
        hit.confidence === undefined
          ? [hit.time, index.get(hit.piece)!, hit.velocity]
          : [hit.time, index.get(hit.piece)!, hit.velocity, hit.confidence],
      ),
    }
  }
}
