/**
 * Le vocabulaire du contrôle sans écran.
 *
 * Trois entrées mènent aux mêmes gestes : les raccourcis clavier du Lot 3, le
 * téléphone posé sur l'ampli, et la pédale MIDI sous le pied. Elles partagent
 * cette liste, et c'est délibéré — trois listes finiraient par diverger, et
 * l'écart se découvrirait un dimanche matin, quand la pédale ne fait plus la
 * même chose que la barre d'espace.
 *
 * Ce fichier ne connaît ni React, ni Zustand, ni le protocole : seulement les
 * noms des actions. Le serveur tient la même liste (`asaph/routes/remote.py`),
 * et le test de bout en bout vérifie que les deux disent la même chose.
 */

/** Un geste, indépendamment de ce qui l'a déclenché. */
export type ActionTelecommande =
  | 'lecture'
  | 'section_suivante'
  | 'section_precedente'
  | 'doux_plein'
  | 'boucle'
  | 'pad'
  | 'priere'
  | 'chant_suivant'

/** Toutes les actions, dans l'ordre où on les propose à l'apprentissage MIDI. */
export const ACTIONS: readonly ActionTelecommande[] = [
  'section_suivante',
  'section_precedente',
  'doux_plein',
  'boucle',
  'pad',
  'lecture',
  'priere',
  'chant_suivant',
]

/** Libellés affichés. Le français est celui de l'interface, pas du protocole. */
export const LIBELLES: Record<ActionTelecommande, string> = {
  lecture: 'Lecture / pause',
  section_suivante: 'Section suivante',
  section_precedente: 'Section précédente',
  doux_plein: 'Doux / plein',
  boucle: 'Boucle',
  pad: 'Pad',
  priere: 'Prière',
  chant_suivant: 'Chant suivant',
}

export function estUneAction(valeur: unknown): valeur is ActionTelecommande {
  return typeof valeur === 'string' && (ACTIONS as readonly string[]).includes(valeur)
}

/**
 * Ce que le poste principal publie, et que le téléphone affiche.
 *
 * Volontairement pauvre : un titre, une section, quatre bascules, et le texte
 * de la section en cours. Ni la position de lecture ni les niveaux du mixage
 * n'y figurent — publier la position obligerait à émettre soixante fois par
 * seconde sur le Wi-Fi de la salle.
 *
 * Les paroles sont l'exception assumée, et il faut dire pourquoi. Ce fichier
 * disait jusqu'au Lot 10 que « la télécommande n'est pas un second écran de
 * scène ». Ce qui change n'est pas la conception — les quatre touches restent
 * quatre, à leur taille, à leur place — mais **à qui le téléphone s'adresse** :
 * il devient aussi l'écran du chanteur ou du choriste, pour qui les paroles
 * dans la main valent plus qu'un grand écran mal placé dans la salle.
 *
 * Le coût réseau est nul : `remoteSlice` compare une empreinte avant d'émettre,
 * et `paroles` ne change qu'au changement de section. Le nombre de messages
 * reste exactement celui d'avant.
 */
export interface EtatPublie {
  chant: string | null
  section: string | null
  lecture: boolean
  doux: boolean
  boucle: boolean
  pad: boolean
  /** Lignes de la section courante. `null` quand le chant n'a pas de paroles. */
  paroles: string[] | null
}

export const ETAT_VIDE: EtatPublie = {
  chant: null,
  section: null,
  lecture: false,
  doux: false,
  boucle: false,
  pad: false,
  paroles: null,
}
