/**
 * Ce que l'écran de scène sait des paroles.
 *
 * Deux questions, et elles n'ont pas la même nature. « Quel texte pour cette
 * section ? » se répond toujours, parce que le rattachement ne dépend pas du
 * temps. « Quelle ligne en ce moment ? » ne se répond que si le `.lrc` d'origine
 * portait des horodatages — et son absence ne coûte que le surlignage.
 *
 * C'est le point du modèle : sauter au refrain, boucler un pont trois fois, ou
 * revenir au premier couplet ne dérange rien ici. Un défilement piloté par la
 * position de lecture, lui, mentirait dès la première boucle.
 */

import { usePlayerStore } from '../../store/playerStore'
import { blocDeSection } from '../../store/songDataSlice'
import type { LyricLine, LyricsDisplay } from '../../types'

export interface EtatParoles {
  /** Le mode choisi dans PRÉPARER. L'écran de scène ne fait que l'appliquer. */
  mode: LyricsDisplay
  /**
   * Les lignes de la section en cours, **déjà débarrassées des vides**.
   *
   * Le filtrage se fait ici et nulle part ailleurs : `ligneCourante` indexe
   * cette liste, et refiltrer à l'affichage décalerait le surlignage d'autant
   * de lignes vides que le bloc en contient.
   */
  lignes: LyricLine[]
  /** Rang dans `lignes` de ce qui se chante à l'instant, ou `-1` sans horodatage. */
  ligneCourante: number
  /** Vrai si la section a un bloc rattaché, même sans texte utile. */
  rattachee: boolean
  /** Vrai si au moins un bloc de ce chant porte du texte. */
  disponible: boolean
}

/** Les lignes qui portent quelque chose à chanter. */
export function lignesUtiles(lignes: LyricLine[]): LyricLine[] {
  return lignes.filter((ligne) => ligne.text.trim())
}

/**
 * Le rang de la ligne en cours parmi des lignes horodatées.
 *
 * La dernière ligne dont l'instant est passé — pas la plus proche : entre deux
 * lignes, c'est celle qu'on est en train de chanter qui doit rester éclairée.
 */
export function rangDeLigne(lignes: LyricLine[], instant: number): number {
  let rang = -1
  for (let i = 0; i < lignes.length; i++) {
    const at = lignes[i].at
    if (at === null || at > instant) continue
    rang = i
  }
  return rang
}

export function useLyrics(sectionId: string | null): EtatParoles {
  const lyrics = usePlayerStore((s) => s.currentSongLyrics)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const mode = usePlayerStore((s) => s.settings.lyrics_display)

  const bloc = blocDeSection(lyrics, sectionId)
  const lignes = lignesUtiles(bloc?.lines ?? [])

  return {
    mode,
    lignes,
    ligneCourante: rangDeLigne(lignes, currentTime),
    rattachee: bloc !== null,
    disponible: lyrics.some((b) => lignesUtiles(b.lines).length > 0),
  }
}
