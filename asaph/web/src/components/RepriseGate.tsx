/**
 * « Reprendre le culte à *10 000 Reasons*, 2:14 ? »
 *
 * Ce que coûte un crash n'est pas le crash — dix secondes de silence, tout le
 * monde comprend. C'est de devoir retrouver où l'on en était devant
 * l'assemblée, dans une bibliothèque de quarante chants.
 *
 * **Ce n'est pas une fenêtre modale.** C'est une porte : tant que la question
 * n'est pas tranchée, il n'y a rien derrière. Le distinguo n'est pas cosmétique
 * — une modale se ferme d'un clic à côté, et fermer celle-ci par mégarde
 * effacerait précisément ce qu'on cherchait à sauver.
 *
 * La reprise n'est jamais automatique. Un rechargement volontaire de la page
 * ne doit pas ramener le chant d'il y a vingt minutes sans qu'on l'ait demandé.
 */

import { useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'wouter'
import { RotateCcw } from 'lucide-react'

import { usePlayerStore } from '../store/playerStore'
import { lireLaSession, oublierLaSession, reprendreLaSession } from '../store/persistence'
import type { Session } from '../store/persistence'
import { formatDuration } from '../utils/format'

/**
 * La session lue une seule fois, à la toute première image.
 *
 * Lue ici et non dans un effet : ce qui est enregistré ne bouge plus, et
 * relire le stockage à chaque rendu ferait dépendre l'écart de temps affiché
 * du moment où React redessine. L'initialiseur d'un `useState` est exactement
 * l'endroit prévu pour une valeur calculée une fois pour toutes.
 */
function lireUneFois(): { session: Session | null; depuis: number } {
  const maintenant = Date.now()
  const session = lireLaSession(maintenant)
  return { session, depuis: session ? maintenant - session.horodatage : 0 }
}

export function RepriseGate({ children }: { children: ReactNode }) {
  const songs = usePlayerStore((s) => s.songs)
  const [{ session, depuis }] = useState(lireUneFois)
  const [tranche, setTranche] = useState(false)
  const [reprise, setReprise] = useState(false)
  const [, naviguer] = useLocation()

  // La proposition n'apparaît qu'une fois la bibliothèque arrivée : proposer
  // de reprendre un chant qu'on ne saurait pas charger serait une promesse
  // qu'on ne peut pas tenir. Elle disparaît dès que la question est tranchée.
  const proposable =
    !tranche && session !== null && songs.some((chant) => chant.id === session.songId)

  if (!proposable || !session) return <>{children}</>

  const reprendre = async () => {
    setReprise(true)
    const repris = await reprendreLaSession(usePlayerStore, session)
    setTranche(true)
    setReprise(false)
    // Le crash a eu lieu pendant le culte : c'est là qu'il faut revenir, et
    // non sur l'écran de préparation.
    if (repris) naviguer('/play')
  }

  const recommencer = () => {
    oublierLaSession()
    setTranche(true)
  }

  return (
    <div className="flex h-screen select-none flex-col items-center justify-center gap-8 bg-black px-8 text-[#f5f5f5]">
      <RotateCcw className="h-12 w-12 text-[#8a8a8a]" />

      <div className="max-w-2xl text-center">
        <p className="text-lg text-[#8a8a8a]">Asaph s’est arrêté en cours de culte.</p>
        <h1 className="mt-3 text-4xl font-bold leading-tight">
          Reprendre {session.titre || 'le chant en cours'} à {formatDuration(session.position)} ?
        </h1>
        <p className="mt-3 text-base text-[#8a8a8a]">
          Interrompu {ilYA(depuis)}. La lecture ne repartira pas toute seule.
        </p>
      </div>

      <div className="flex gap-4">
        <button
          onClick={() => void reprendre()}
          disabled={reprise}
          className="min-h-[88px] min-w-[220px] rounded-lg border-2 border-[#10b981] bg-[#10b981] px-8 text-xl font-bold uppercase tracking-widest text-black disabled:opacity-50"
        >
          {reprise ? 'Chargement…' : 'Reprendre'}
        </button>
        <button
          onClick={recommencer}
          disabled={reprise}
          className="min-h-[88px] min-w-[220px] rounded-lg border-2 border-[#3a3a3a] bg-[#141414] px-8 text-xl font-bold uppercase tracking-widest text-[#f5f5f5] disabled:opacity-50"
        >
          Recommencer
        </button>
      </div>
    </div>
  )
}

/** « il y a 12 minutes ». Approximatif à dessein : c'est un ordre de grandeur. */
function ilYA(millisecondes: number): string {
  const minutes = Math.round(millisecondes / 60_000)
  if (minutes < 1) return 'il y a quelques secondes'
  if (minutes < 60) return `il y a ${minutes} minute${minutes > 1 ? 's' : ''}`
  const heures = Math.round(minutes / 60)
  return `il y a ${heures} heure${heures > 1 ? 's' : ''}`
}
