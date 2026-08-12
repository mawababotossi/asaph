/**
 * Les basses échantillonnées disponibles.
 *
 * Le pendant de `kits.ts` pour le canal `bass`, et volontairement beaucoup plus
 * simple : une basse n'a pas de pièces, et cette banque n'a qu'une nuance par
 * note. Ce qui reste — un manifeste de données, sans Tone ni logique, seul
 * endroit du code qui connaisse des noms de fichiers.
 *
 * ## Pourquoi des notes échantillonnées et non des couches de vélocité
 *
 * Un kit de batterie change de couche selon la force de frappe parce qu'une
 * frappe forte n'est pas une frappe douce montée en volume. Une corde de basse
 * pincée plus fort change aussi de timbre, mais bien moins qu'une peau frappée —
 * et surtout, ce qu'on ne peut pas se permettre d'approximer sur une basse,
 * c'est la **hauteur**. Les échantillons vont donc dans l'autre dimension : une
 * prise par demi-ton sur toute une octave, et `Tone.Sampler` transpose au-delà.
 */

/** Une note échantillonnée : la hauteur à laquelle elle a été enregistrée. */
export interface BassSample {
  /** Note MIDI de la prise. Le sampler la joue telle quelle à cette note. */
  midi: number
  url: string
}

export interface Basse {
  id: string
  name: string
  /** Où elle vient, en une phrase. Affichée dans les réglages. */
  credit: string
  /** Les prises, de la plus grave à la plus aiguë. */
  notes: BassSample[]
  /**
   * Correction de niveau, en dB.
   *
   * Le seul réglage de mixage interne à l'instrument ; tout le reste passe par
   * la tranche `bass`, comme pour le stem qu'elle remplace.
   */
  trim: number
}

function racine(id: string): string {
  return `/basses/${id}`
}

/**
 * Une Yamaha RBX jouée aux doigts, échantillonnée par Andrea Biasior.
 *
 * Publiée par FreePats sous **CC0 1.0** — versée au domaine public. De toutes
 * les licences possibles, la seule qui ne demande rien : pas d'attribution
 * obligatoire, aucune condition qui puisse changer d'avis six mois après une
 * mise en vente. Le crédit est affiché quand même, parce que citer ses sources
 * est un usage même là où ce n'est pas une obligation.
 *
 * Douze prises, une par demi-ton du mi 1 au ré# 2 — l'octave où une basse vit
 * réellement. Mesuré sur sept stems séparés, une ligne de basse tient entre
 * MIDI 23 et 57 : les extrêmes sont donc transposés par le sampler de quelques
 * demi-tons, ce qui est exactement l'usage prévu d'un échantillonneur. 533 Kio
 * en Opus, queues entières — une note de basse coupée nette s'entend bien plus
 * qu'une cymbale coupée.
 */
export const BASSE_FINGER: Basse = {
  id: 'finger',
  name: 'Basse électrique (doigts)',
  credit: 'Finger Bass YR par Andrea Biasior, via FreePats — CC0 1.0',
  notes: [
    { midi: 28, url: `${racine('finger')}/n28.opus` },
    { midi: 29, url: `${racine('finger')}/n29.opus` },
    { midi: 30, url: `${racine('finger')}/n30.opus` },
    { midi: 31, url: `${racine('finger')}/n31.opus` },
    { midi: 32, url: `${racine('finger')}/n32.opus` },
    { midi: 33, url: `${racine('finger')}/n33.opus` },
    { midi: 34, url: `${racine('finger')}/n34.opus` },
    { midi: 35, url: `${racine('finger')}/n35.opus` },
    { midi: 36, url: `${racine('finger')}/n36.opus` },
    { midi: 37, url: `${racine('finger')}/n37.opus` },
    { midi: 38, url: `${racine('finger')}/n38.opus` },
    { midi: 39, url: `${racine('finger')}/n39.opus` },
  ],
  trim: 0,
}

/**
 * La même Yamaha RBX, jouée au médiator plutôt qu'aux doigts.
 *
 * Même bassiste, même instrument, même séance de prise — seule l'articulation
 * change. Publiée dans une archive séparée par FreePats, sous la même licence.
 * Attaque plus nette, plus de brillance : le choix se fait à l'oreille selon le
 * style du chant, pas selon un critère technique.
 *
 * Treize prises, une de plus que la version aux doigts : la banque couvre le
 * mi 1 (MIDI 28) au mi 2 (MIDI 40).
 */
export const BASSE_PICKED: Basse = {
  id: 'picked',
  name: 'Basse électrique (médiator)',
  credit: 'Picked Bass YR par Andrea Biasior, via FreePats — CC0 1.0',
  notes: [
    { midi: 28, url: `${racine('picked')}/n28.opus` },
    { midi: 29, url: `${racine('picked')}/n29.opus` },
    { midi: 30, url: `${racine('picked')}/n30.opus` },
    { midi: 31, url: `${racine('picked')}/n31.opus` },
    { midi: 32, url: `${racine('picked')}/n32.opus` },
    { midi: 33, url: `${racine('picked')}/n33.opus` },
    { midi: 34, url: `${racine('picked')}/n34.opus` },
    { midi: 35, url: `${racine('picked')}/n35.opus` },
    { midi: 36, url: `${racine('picked')}/n36.opus` },
    { midi: 37, url: `${racine('picked')}/n37.opus` },
    { midi: 38, url: `${racine('picked')}/n38.opus` },
    { midi: 39, url: `${racine('picked')}/n39.opus` },
    { midi: 40, url: `${racine('picked')}/n40.opus` },
  ],
  trim: 0,
}

/** Les basses disponibles, dans l'ordre où les proposer. */
export const BASSES: readonly Basse[] = [BASSE_FINGER, BASSE_PICKED]

/** La basse jouée faute de choix explicite. */
export const BASSE_PAR_DEFAUT: Basse = BASSE_FINGER

/**
 * La basse portant cet identifiant, ou celle par défaut.
 *
 * Même repli que `kitParId`, et pour la même raison : le réglage est une chaîne
 * libre venue de la base, et un canal muet serait la pire réponse possible en
 * plein culte.
 */
export function basseParId(id: string | undefined): Basse {
  return BASSES.find((basse) => basse.id === id) ?? BASSE_PAR_DEFAUT
}

/** Toutes les URLs d'une basse, sans doublon. Sert au préchargement. */
export function urlsDeLaBasse(basse: Basse): string[] {
  return [...new Set(basse.notes.map((note) => note.url))]
}
