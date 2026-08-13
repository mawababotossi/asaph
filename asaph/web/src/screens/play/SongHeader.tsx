/**
 * Titre du chant, position dans le setlist, et les deux boutons qui en sortent.
 *
 * Le bouton « quitter » demande un appui long : un coude posé sur la tablette ne
 * doit pas renvoyer vers l'écran de préparation au milieu d'un chant.
 */

import { Lock, LockOpen } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { TOUCH } from './constants'
import { useSongNav } from '../navigation'
import { useLongPress } from './useLongPress'

export function SongHeader({
  verrouille,
  onBasculerVerrou,
  onQuitter,
}: {
  verrouille: boolean
  onBasculerVerrou: () => void
  onQuitter: () => void
}) {
  const titre = usePlayerStore((s) => s.currentSongTitle)
  const tonalite = usePlayerStore((s) => s.currentSongKey)
  const { index, setlist } = useSongNav()

  const verrou = useLongPress(onBasculerVerrou)
  const sortie = useLongPress(onQuitter)

  return (
    <header className="flex items-center gap-4">
      <button
        data-testid="exit-button"
        aria-label="Quitter (appui long)"
        disabled={verrouille}
        {...sortie.handlers}
        className={`${TOUCH} relative overflow-hidden rounded-lg border-2 border-[#3a3a3a] bg-[#141414] text-[#f5f5f5] px-4 text-sm font-bold uppercase tracking-widest disabled:opacity-25`}
      >
        <span
          className="absolute inset-y-0 left-0 bg-[#f5f5f5]/20"
          style={{ width: `${sortie.progress * 100}%` }}
        />
        <span className="relative">Quitter</span>
      </button>

      <div className="flex-1 min-w-0">
        <h1 className="text-4xl font-bold text-[#f5f5f5] truncate leading-tight">
          {titre || 'Aucun chant'}
        </h1>
        <p className="text-lg text-[#8a8a8a] mt-1">
          {index >= 0 ? `Chant ${index + 1} sur ${setlist.length}` : 'Hors setlist'}
          {tonalite ? ` · ${tonalite}` : ''}
        </p>
      </div>

      <button
        data-testid="lock-button"
        aria-label={verrouille ? 'Déverrouiller (appui long)' : 'Verrouiller (appui long)'}
        aria-pressed={verrouille}
        {...verrou.handlers}
        className={`${TOUCH} relative overflow-hidden rounded-lg border-2 flex items-center justify-center ${
          verrouille
            ? 'bg-[#e879f9] border-[#e879f9] text-[#1c0520]'
            : 'bg-[#141414] border-[#3a3a3a] text-[#f5f5f5]'
        }`}
      >
        <span
          className="absolute inset-y-0 left-0 bg-white/25"
          style={{ width: `${verrou.progress * 100}%` }}
        />
        {verrouille ? <Lock className="relative h-8 w-8" /> : <LockOpen className="relative h-8 w-8" />}
      </button>
    </header>
  )
}
