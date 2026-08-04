/**
 * Doux / Plein, boucle et prière : les quatre gestes du worship spontané.
 *
 * Ils commandent des actions déjà écrites dans `worshipSlice` — cet écran ne
 * fait que leur donner une cible de la taille d'un pouce.
 */

import { Flame, Heart, Leaf, Repeat } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { TOUCH } from './constants'

function Bouton({
  label,
  actif,
  couleur,
  onClick,
  children,
}: {
  label: string
  actif: boolean
  couleur: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      data-testid="play-target"
      aria-label={label}
      aria-pressed={actif}
      onClick={onClick}
      className={`${TOUCH} flex-1 rounded-lg border-2 flex flex-col items-center justify-center gap-1 transition-colors ${
        actif ? couleur : 'bg-[#141414] border-[#3a3a3a] text-[#f5f5f5] hover:bg-[#242424]'
      }`}
    >
      {children}
      <span className="text-sm font-bold uppercase tracking-widest">{label}</span>
    </button>
  )
}

export function AmbianceBar() {
  const activePreset = usePlayerStore((s) => s.activePreset)
  const applyDynamicPreset = usePlayerStore((s) => s.applyDynamicPreset)
  const isLooping = usePlayerStore((s) => s.isLooping)
  const loopCount = usePlayerStore((s) => s.loopCount)
  const toggleLoop = usePlayerStore((s) => s.toggleLoop)
  const worshipMode = usePlayerStore((s) => s.worshipMode)
  const togglePrayerMode = usePlayerStore((s) => s.togglePrayerMode)

  return (
    <div className="flex gap-3">
      <Bouton
        label="Doux"
        actif={activePreset === 'soft'}
        couleur="bg-[#10b981] border-[#10b981] text-[#05140f]"
        onClick={() => applyDynamicPreset(activePreset === 'soft' ? null : 'soft')}
      >
        <Leaf className="h-7 w-7" />
      </Bouton>

      <Bouton
        label="Plein"
        actif={activePreset === 'full'}
        couleur="bg-[#fbbf24] border-[#fbbf24] text-[#1a1200]"
        onClick={() => applyDynamicPreset(activePreset === 'full' ? null : 'full')}
      >
        <Flame className="h-7 w-7" />
      </Bouton>

      <Bouton
        label={isLooping ? `Boucle ${loopCount}` : 'Boucle'}
        actif={isLooping}
        couleur="bg-[#38bdf8] border-[#38bdf8] text-[#04141d]"
        onClick={toggleLoop}
      >
        <Repeat className="h-7 w-7" />
      </Bouton>

      <Bouton
        label="Prière"
        actif={worshipMode === 'prayer'}
        couleur="bg-[#e879f9] border-[#e879f9] text-[#1c0520]"
        onClick={togglePrayerMode}
      >
        <Heart className="h-7 w-7" />
      </Bouton>
    </div>
  )
}
