/**
 * Chant précédent / chant suivant, avec leur titre.
 *
 * Le titre est affiché parce qu'à l'aveugle, « suivant » ne dit pas si c'est le
 * chant de louange ou celui de l'offrande.
 */

import { SkipBack, SkipForward } from 'lucide-react'

import { TOUCH } from './constants'
import { useSongNav } from '../navigation'

export function SongNav() {
  const { precedent, suivant, allerPrecedent, allerSuivant } = useSongNav()

  const style = `${TOUCH} flex-1 rounded-lg border-2 border-[#3a3a3a] bg-[#141414] text-[#f5f5f5] flex items-center gap-3 px-4 transition-colors hover:bg-[#242424] disabled:opacity-25`

  return (
    <div className="flex gap-3">
      <button
        data-testid="play-target"
        aria-label="Chant précédent"
        onClick={allerPrecedent}
        disabled={!precedent}
        className={style}
      >
        <SkipBack className="h-7 w-7 shrink-0" />
        <span className="text-base font-semibold truncate text-left">
          {precedent?.title ?? 'Début du setlist'}
        </span>
      </button>

      <button
        data-testid="play-target"
        aria-label="Chant suivant"
        onClick={allerSuivant}
        disabled={!suivant}
        className={`${style} justify-end`}
      >
        <span className="text-base font-semibold truncate text-right">
          {suivant?.title ?? 'Fin du setlist'}
        </span>
        <SkipForward className="h-7 w-7 shrink-0" />
      </button>
    </div>
  )
}
