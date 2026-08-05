/**
 * Le garde-fou de la fermeture accidentelle.
 *
 * Ctrl+W à la place de Ctrl+S, un onglet fermé d'un geste, un « quitter »
 * cliqué par habitude : dix secondes de silence dans une salle pleine, pour
 * une erreur d'un dixième de seconde.
 *
 * Deux situations le méritent, et deux seulement : la lecture en cours, et des
 * écritures encore en file. Le reste — préparer un setlist, régler un pad —
 * ne perd rien à un rechargement, et un navigateur qui demande confirmation
 * pour tout finit par se faire confirmer sans lire.
 *
 * La condition est évaluée **au moment de la fermeture**, pas au montage :
 * c'est ce qui permet de n'avoir qu'un seul écouteur pour toute la session et
 * de refléter malgré tout l'état réel à l'instant du geste.
 */

import { useEffect } from 'react'

import { api } from '../api/client'
import { usePlayerStore } from '../store/playerStore'

export function useGardeFermeture(): void {
  useEffect(() => {
    const garde = (evenement: BeforeUnloadEvent) => {
      const enLecture = usePlayerStore.getState().isPlaying
      if (!enLecture && api.ecrituresEnAttente() === 0) return

      // Les navigateurs modernes ignorent tout message personnalisé et
      // affichent le leur : `preventDefault` est la seule part qui compte.
      evenement.preventDefault()
      evenement.returnValue = ''
    }

    window.addEventListener('beforeunload', garde)
    return () => window.removeEventListener('beforeunload', garde)
  }, [])
}
