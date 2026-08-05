/**
 * Le bandeau qui dit que le son a bougé.
 *
 * Débrancher un casque en plein chant ne coupe pas la lecture : le navigateur
 * rebascule sur la sortie par défaut et continue. Ce qu'il ne fait pas, c'est
 * le dire — et c'est exactement l'information dont on a besoin quand on ne
 * comprend pas pourquoi la salle n'entend plus rien.
 *
 * Il vit au niveau de l'application et non dans un écran : la panne qu'il
 * signale arrive pendant le culte, donc sur JOUER, et le budget fermé du
 * Lot 3 interdit d'ajouter quoi que ce soit à cet écran. Ce bandeau n'est pas
 * une commande — il n'ajoute aucun geste à apprendre, il porte une phrase et
 * disparaît d'un doigt.
 */

import { X } from 'lucide-react'

import { usePlayerStore } from '../store/playerStore'

export function AlerteSortie() {
  const alerte = usePlayerStore((s) => s.sortieAlerte)
  const effacer = usePlayerStore((s) => s.effacerAlerteSortie)

  if (!alerte) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[200] flex justify-center p-3">
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-[#fbbf24]/40 bg-[#221a06] px-4 py-2.5 shadow-2xl">
        <span className="text-sm font-semibold text-[#fbbf24]">{alerte}</span>
        <button
          onClick={effacer}
          aria-label="Fermer l’alerte"
          className="rounded text-[#fbbf24]/70 transition-colors hover:text-[#fbbf24] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#fbbf24]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
