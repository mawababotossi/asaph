/**
 * Écran JOUER — dimanche matin.
 *
 * Construit à partir de zéro sur un budget fermé (principe P4) : titre et
 * position dans le setlist, grille des sections, transport, Doux/Plein, boucle
 * et prière, six coupures d'urgence, chant précédent/suivant. Rien d'autre n'y
 * entrera sans qu'autre chose en sorte.
 *
 * Interdits sur cet écran, vérifiés par `playScreenBudget.test.ts` : fenêtre
 * modale, menu déroulant, champ de saisie, infobulle, défilement horizontal.
 */

import { useEffect, useState } from 'react'
import { useLocation } from 'wouter'
import { HelpCircle } from 'lucide-react'

import { usePlayerStore } from '../store/playerStore'
import { AmbianceBar } from './play/AmbianceBar'
import { SectionGrid } from './play/SectionGrid'
import { ShortcutHelp } from './play/ShortcutHelp'
import { SongHeader } from './play/SongHeader'
import { SongNav } from './play/SongNav'
import { StemDots } from './play/StemDots'
import { TOUCH } from './play/constants'
import { TransportBar } from './play/TransportBar'
import { usePlayShortcuts } from './play/usePlayShortcuts'
import { useWakeLock } from './play/useWakeLock'

export function PlayScreen() {
  const [, naviguer] = useLocation()
  const [verrouille, setVerrouille] = useState(false)
  const [aide, setAide] = useState(false)

  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const isLoading = usePlayerStore((s) => s.isLoading)
  const loadingProgress = usePlayerStore((s) => s.loadingProgress)
  const preloadProgress = usePlayerStore((s) => s.preloadProgress)
  const prefetchSetlist = usePlayerStore((s) => s.prefetchSetlist)

  useWakeLock(true)
  usePlayShortcuts({ onToggleHelp: () => setAide((v) => !v) })

  // Sortir de l'écran de scène coupe le verrou : le retour se fait par appui
  // long, mais un rechargement de page ne doit pas laisser l'utilisateur bloqué.
  useEffect(() => () => setVerrouille(false), [])

  // Entrer ici, c'est déclarer que le culte commence : à partir de maintenant
  // le réseau ne doit plus être sur le chemin critique. Le préchargement est de
  // fond, personne ne l'attend, et il ne s'affiche que par un liseré.
  useEffect(() => {
    void prefetchSetlist()
  }, [prefetchSetlist])

  return (
    <div className="h-screen bg-black text-[#f5f5f5] flex flex-col gap-4 p-4 overflow-hidden select-none">
      <SongHeader
        verrouille={verrouille}
        onBasculerVerrou={() => setVerrouille((v) => !v)}
        onQuitter={() => naviguer('/')}
      />

      {isLoading && (
        <div className="h-1.5 bg-[#242424] rounded-full overflow-hidden shrink-0">
          <div
            className="h-full bg-[#10b981] transition-all duration-300"
            style={{ width: `${Math.round(loadingProgress * 100)}%` }}
          />
        </div>
      )}

      {/* Préchargement du culte : un liseré, rien de plus. Il ne bloque rien et
          ne doit jamais se confondre avec le chargement du chant en cours. */}
      {!isLoading && preloadProgress !== null && (
        <div className="h-0.5 bg-[#141414] rounded-full overflow-hidden shrink-0">
          <div
            className="h-full bg-[#3a3a3a] transition-all duration-500"
            style={{ width: `${Math.round(preloadProgress * 100)}%` }}
          />
        </div>
      )}

      {currentSongId ? (
        <SectionGrid />
      ) : (
        <div className="flex-1 flex items-center justify-center text-center text-[#8a8a8a] text-xl px-8">
          Aucun chant chargé. Revenez à la préparation pour en choisir un.
        </div>
      )}

      {aide && <ShortcutHelp onClose={() => setAide(false)} />}

      <div className="flex items-center justify-between gap-3 shrink-0">
        <TransportBar />
        <button
          data-testid="play-target"
          aria-label="Raccourcis clavier"
          aria-pressed={aide}
          onClick={() => setAide((v) => !v)}
          className={`${TOUCH} rounded-lg border-2 border-[#3a3a3a] bg-[#141414] text-[#f5f5f5] flex items-center justify-center shrink-0`}
        >
          <HelpCircle className="h-8 w-8" />
        </button>
      </div>

      <AmbianceBar />
      <StemDots />
      <SongNav />
    </div>
  )
}
