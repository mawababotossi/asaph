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
 * Volontairement pauvre : un titre, une section, quatre bascules. La
 * télécommande n'est pas un second écran de scène — c'est quatre boutons et de
 * quoi savoir qu'on appuie au bon endroit.
 */
export interface EtatPublie {
  chant: string | null
  section: string | null
  lecture: boolean
  doux: boolean
  boucle: boolean
  pad: boolean
}

export const ETAT_VIDE: EtatPublie = {
  chant: null,
  section: null,
  lecture: false,
  doux: false,
  boucle: false,
  pad: false,
}
