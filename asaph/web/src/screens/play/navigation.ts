/**
 * Déplacements de l'écran JOUER : de section en section, et de chant en chant.
 *
 * Regroupés ici parce que trois consommateurs les partagent — les boutons, les
 * raccourcis clavier et l'en-tête — et qu'une deuxième implémentation de
 * « quel est le chant suivant ? » finirait par diverger.
 *
 * Depuis le Lot 7 le calcul lui-même vit dans `store/navigation.ts` : la
 * télécommande et la pédale MIDI posent la même question hors de tout
 * composant, donc hors de tout hook. Ce fichier n'est plus que l'habillage
 * React de fonctions pures — ce qui est exactement ce qu'on voulait éviter de
 * dupliquer.
 */

import { usePlayerStore } from '../../store/playerStore'
import { chantsJouables, chantVoisin, indexSection, sectionVoisine } from '../../store/navigation'
import type { Song, SongSection } from '../../types'

export interface SectionNav {
  sections: SongSection[]
  courante: SongSection | null
  index: number
  precedente: () => void
  suivante: () => void
  peutReculer: boolean
  peutAvancer: boolean
}

export function useSectionNav(): SectionNav {
  const sections = usePlayerStore((s) => s.currentSongSections)
  const activeSectionId = usePlayerStore((s) => s.activeSectionId)
  const queueSection = usePlayerStore((s) => s.queueSection)

  const index = indexSection(sections, activeSectionId)
  const courante = index >= 0 ? sections[index] : null
  const avant = sectionVoisine(sections, activeSectionId, -1)
  const apres = sectionVoisine(sections, activeSectionId, 1)

  return {
    sections,
    courante,
    index,
    peutReculer: avant !== null,
    peutAvancer: apres !== null,
    precedente: () => {
      if (avant) queueSection(avant.id)
    },
    suivante: () => {
      if (apres) queueSection(apres.id)
    },
  }
}

export interface SongNav {
  /** Chants jouables du setlist, dans l'ordre. */
  setlist: Song[]
  index: number
  precedent: Song | null
  suivant: Song | null
  allerPrecedent: () => void
  allerSuivant: () => void
}

export function useSongNav(): SongNav {
  const songs = usePlayerStore((s) => s.songs)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const loadSong = usePlayerStore((s) => s.loadSong)

  const setlist = chantsJouables(songs)
  const index = setlist.findIndex((s) => s.id === currentSongId)
  const precedent = chantVoisin(songs, currentSongId, -1)
  const suivant = chantVoisin(songs, currentSongId, 1)

  return {
    setlist,
    index,
    precedent,
    suivant,
    allerPrecedent: () => {
      if (precedent) void loadSong(precedent)
    },
    allerSuivant: () => {
      if (suivant) void loadSong(suivant)
    },
  }
}
