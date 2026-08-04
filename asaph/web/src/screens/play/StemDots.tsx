/**
 * Six pastilles de coupure d'urgence.
 *
 * Pas de fader : en plein culte, on ne dose pas, on coupe. Le réglage fin se
 * fait la veille, sur l'écran PRÉPARER.
 */

import { usePlayerStore } from '../../store/playerStore'
import { STEMS, STEM_LABELS, TOUCH } from './constants'

export function StemDots() {
  const stems = usePlayerStore((s) => s.stems)
  const loadedStems = usePlayerStore((s) => s.loadedStems)
  const toggleMute = usePlayerStore((s) => s.toggleMute)

  return (
    <div className="flex gap-3">
      {STEMS.map((name, i) => {
        const charge = loadedStems.includes(name)
        const coupe = stems[name].muted

        return (
          <button
            key={name}
            data-testid="play-target"
            aria-label={`${STEM_LABELS[name]} ${coupe ? 'coupé' : 'actif'}`}
            aria-pressed={!coupe}
            onClick={() => toggleMute(name)}
            disabled={!charge}
            className={`${TOUCH} flex-1 rounded-lg border-2 flex flex-col items-center justify-center gap-0.5 transition-colors disabled:opacity-25 ${
              coupe
                ? 'bg-[#141414] border-[#3a3a3a] text-[#8a8a8a]'
                : 'bg-[#f5f5f5] border-[#f5f5f5] text-[#0a0a0a]'
            }`}
          >
            <span className="text-base font-bold tracking-wide">{STEM_LABELS[name]}</span>
            <span className="text-[11px] font-mono opacity-70">{i + 1}</span>
          </button>
        )
      })}
    </div>
  )
}
