/**
 * « Quelle est la suite ? » — répondu une seule fois.
 *
 * Trois consommateurs posent la question : les boutons de l'écran JOUER, les
 * raccourcis clavier, et depuis le Lot 7 le téléphone et la pédale MIDI. Les
 * hooks de `screens/play/navigation.ts` la posaient pour les deux premiers ;
 * le troisième ne vit pas dans un composant et ne peut pas appeler de hook.
 *
 * D'où ces fonctions pures, sans React ni store : les hooks les enveloppent, le
 * relais de télécommande les appelle directement, et « le chant suivant » veut
 * dire la même chose partout.
 */

import type { Song, SongSection } from '../types'

/** Index de la section active, ou -1 si aucune. */
export function indexSection(
  sections: SongSection[],
  activeSectionId: string | null,
): number {
  return sections.findIndex((s) => s.id === activeSectionId)
}

/** La section d'à côté, dans le sens demandé. `null` au bout. */
export function sectionVoisine(
  sections: SongSection[],
  activeSectionId: string | null,
  pas: 1 | -1,
): SongSection | null {
  const index = indexSection(sections, activeSectionId)
  if (index < 0) return null
  const vise = index + pas
  return vise >= 0 && vise < sections.length ? sections[vise] : null
}

/**
 * Les chants qu'on peut réellement lancer.
 *
 * Un chant en cours de séparation figure dans la bibliothèque mais n'a pas de
 * stems : le sauter est la seule conduite qui ne casse pas un enchaînement.
 */
export function chantsJouables(songs: Song[]): Song[] {
  return songs.filter((s) => s.status === 'ready')
}

/** Le chant d'à côté dans le setlist jouable. `null` au bout. */
export function chantVoisin(
  songs: Song[],
  currentSongId: string | null,
  pas: 1 | -1,
): Song | null {
  const setlist = chantsJouables(songs)
  const index = setlist.findIndex((s) => s.id === currentSongId)
  if (index < 0) return null
  const vise = index + pas
  return vise >= 0 && vise < setlist.length ? setlist[vise] : null
}
