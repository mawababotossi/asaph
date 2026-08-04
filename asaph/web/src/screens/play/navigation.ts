/**
 * Déplacements de l'écran JOUER : de section en section, et de chant en chant.
 *
 * Regroupés ici parce que trois consommateurs les partagent — les boutons, les
 * raccourcis clavier et l'en-tête — et qu'une deuxième implémentation de
 * « quel est le chant suivant ? » finirait par diverger.
 */

import { usePlayerStore } from '../../store/playerStore'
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

  const index = sections.findIndex((s) => s.id === activeSectionId)
  const courante = index >= 0 ? sections[index] : null
  const peutReculer = index > 0
  const peutAvancer = index >= 0 && index < sections.length - 1

  return {
    sections,
    courante,
    index,
    peutReculer,
    peutAvancer,
    precedente: () => {
      if (peutReculer) queueSection(sections[index - 1].id)
    },
    suivante: () => {
      if (peutAvancer) queueSection(sections[index + 1].id)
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

  const setlist = songs.filter((s) => s.status === 'ready')
  const index = setlist.findIndex((s) => s.id === currentSongId)
  const precedent = index > 0 ? setlist[index - 1] : null
  const suivant = index >= 0 && index < setlist.length - 1 ? setlist[index + 1] : null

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
