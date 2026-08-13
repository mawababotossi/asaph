/**
 * Lecture/pause et déplacement d'une section à l'autre.
 */

import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { TOUCH } from './constants'
import { useSectionNav } from '../navigation'

export function TransportBar() {
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const isReady = usePlayerStore((s) => s.isReady)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const { precedente, suivante, peutReculer, peutAvancer, courante } = useSectionNav()

  const base = `${TOUCH} rounded-lg border-2 flex items-center justify-center transition-colors disabled:opacity-30`

  return (
    <div className="flex items-center gap-3">
      <button
        data-testid="play-target"
        aria-label="Section précédente"
        onClick={precedente}
        disabled={!peutReculer}
        className={`${base} bg-[#141414] border-[#3a3a3a] text-[#f5f5f5] hover:bg-[#242424] px-2`}
      >
        <ChevronLeft className="h-9 w-9" />
      </button>

      <button
        data-testid="play-target"
        aria-label={isPlaying ? 'Pause' : 'Lecture'}
        onClick={() => void togglePlay()}
        disabled={!isReady}
        className={`min-h-[64px] min-w-[128px] rounded-lg border-2 flex items-center justify-center transition-colors disabled:opacity-30 ${
          isPlaying
            ? 'bg-[#fbbf24] border-[#fbbf24] text-[#1a1200]'
            : 'bg-[#10b981] border-[#10b981] text-[#05140f]'
        }`}
      >
        {isPlaying ? <Pause className="h-10 w-10" /> : <Play className="h-10 w-10 ml-1" />}
      </button>

      <button
        data-testid="play-target"
        aria-label="Section suivante"
        onClick={suivante}
        disabled={!peutAvancer}
        className={`${base} bg-[#141414] border-[#3a3a3a] text-[#f5f5f5] hover:bg-[#242424] px-2`}
      >
        <ChevronRight className="h-9 w-9" />
      </button>

      <span className="ml-2 text-lg font-bold uppercase tracking-wide text-[#f5f5f5] truncate">
        {courante?.section.label ?? '—'}
      </span>
    </div>
  )
}
