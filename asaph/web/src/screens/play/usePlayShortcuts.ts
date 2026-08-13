/**
 * Raccourcis clavier de l'écran JOUER.
 *
 * Un pédalier USB ou une télécommande de présentation émettent des touches :
 * ces raccourcis sont donc aussi la voie d'accès sans écran, en attendant la
 * vraie télécommande du Lot 7.
 */

import { useEffect, useRef } from 'react'

import { usePlayerStore } from '../../store/playerStore'
import { STEMS } from './constants'
import { useSectionNav, useSongNav } from '../navigation'

export function usePlayShortcuts({ onToggleHelp }: { onToggleHelp: () => void }): void {
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const toggleMute = usePlayerStore((s) => s.toggleMute)
  const toggleLoop = usePlayerStore((s) => s.toggleLoop)
  const togglePrayerMode = usePlayerStore((s) => s.togglePrayerMode)
  const sections = useSectionNav()
  const chants = useSongNav()

  // Les fermetures changent à chaque rendu (position dans le chant, setlist).
  // Passer par une référence évite de désabonner puis réabonner l'écouteur
  // soixante fois par seconde pendant la lecture.
  const dernier = useRef({ togglePlay, toggleMute, toggleLoop, togglePrayerMode, sections, chants, onToggleHelp })
  useEffect(() => {
    dernier.current = { togglePlay, toggleMute, toggleLoop, togglePrayerMode, sections, chants, onToggleHelp }
  })

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      // L'écran JOUER n'a aucun champ de saisie, mais l'écran de réglages, si :
      // la garde protège d'un futur où les deux se croiseraient.
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.ctrlKey || e.metaKey || e.altKey) return

      const actions = dernier.current
      const chiffre = Number(e.key)
      if (chiffre >= 1 && chiffre <= STEMS.length) {
        e.preventDefault()
        actions.toggleMute(STEMS[chiffre - 1])
        return
      }

      switch (e.key) {
        case ' ':
          e.preventDefault()
          void actions.togglePlay()
          break
        case 'ArrowLeft':
          e.preventDefault()
          actions.sections.precedente()
          break
        case 'ArrowRight':
          e.preventDefault()
          actions.sections.suivante()
          break
        case 'l':
        case 'L':
          e.preventDefault()
          actions.toggleLoop()
          break
        case 'p':
        case 'P':
          e.preventDefault()
          actions.togglePrayerMode()
          break
        case 'n':
        case 'N':
          e.preventDefault()
          actions.chants.allerSuivant()
          break
        case '?':
          e.preventDefault()
          actions.onToggleHelp()
          break
      }
    }

    window.addEventListener('keydown', surTouche)
    return () => window.removeEventListener('keydown', surTouche)
  }, [])
}
