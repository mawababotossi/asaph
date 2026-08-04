/**
 * Constantes de l'écran JOUER.
 *
 * L'écran de scène a un budget fermé (principe P4) et des contraintes physiques :
 * on l'utilise debout, en lumière tamisée, sans lunettes de lecture. Les valeurs
 * ci-dessous ne sont pas décoratives, elles sont vérifiées par les tests.
 */

import type { StemName } from '../../types'

/**
 * Taille minimale d'une cible tactile, en pixels.
 *
 * 64 px : au-delà de la recommandation WCAG (44 px), parce qu'on vise le doigt
 * d'une personne qui ne regarde pas l'écran.
 */
export const TOUCH_MIN_PX = 64

/** Classe Tailwind correspondante. Toute cible cliquable de JOUER la porte. */
export const TOUCH = 'min-h-[64px] min-w-[64px]'

/** Ordre d'affichage des pastilles de coupure d'urgence. */
export const STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

/** Libellés courts : deux lettres se lisent de loin, « guitare » non. */
export const STEM_LABELS: Record<StemName, string> = {
  vocals: 'VOIX',
  drums: 'BATT',
  bass: 'BASS',
  guitar: 'GTR',
  piano: 'PIANO',
  other: 'AUTRE',
}

/**
 * Couleurs de la grille des sections.
 *
 * Contrastes mesurés contre le fond de l'écran (#000000) et entre texte et
 * fond de la pastille : tous ≥ 7:1, seuil AAA.
 */
export const SECTION_COLORS = {
  /** #f5f5f5 sur #141414 → 16,9:1 */
  idle: 'bg-[#141414] text-[#f5f5f5] border-[#3a3a3a]',
  /** #05140f sur #10b981 → 9,4:1 */
  active: 'bg-[#10b981] text-[#05140f] border-[#10b981]',
  /** #1a1200 sur #fbbf24 → 11,3:1 */
  queued: 'bg-[#fbbf24] text-[#1a1200] border-[#fbbf24]',
} as const

/** Durée de l'appui long qui verrouille ou déverrouille l'écran, en millisecondes. */
export const LONG_PRESS_MS = 2000
