import { usePlayerStore } from "../../../store/playerStore"
import type { StemName } from "../../../types"
import { Fader } from "./Fader"
import { PanKnob } from "./PanKnob"

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

const STEM_COLORS: Record<StemName, string> = {
  vocals:  '#d946ef',  // Magenta
  drums:   '#ff6b35',  // Orange
  bass:    '#10b981',  // Green
  guitar:  '#ef4444',  // Red
  piano:   '#3b82f6',  // Blue
  other:   '#fbbf24',  // Yellow
}

interface ChannelStripProps {
  stem: StemName;
}

export function ChannelStrip({ stem }: ChannelStripProps) {
  const storeStem = usePlayerStore(state => state.stems[stem])
  const setVolume = usePlayerStore(state => state.setStemVolume)
  const setPan = usePlayerStore(state => state.setStemPan)
  const toggleMute = usePlayerStore(state => state.toggleMute)
  const toggleSolo = usePlayerStore(state => state.toggleSolo)

  // Un stem coupé au chargement n'est pas encore câblé : le démuter est permis,
  // il devient simplement audible à son arrivée. Le dire vaut mieux que de
  // laisser croire à une piste vide.
  const isPending = usePlayerStore(state => state.pendingStems.includes(stem))

  const color = STEM_COLORS[stem]
  const label = stem.charAt(0).toUpperCase() + stem.slice(1)
  const isMuted = storeStem.muted

  return (
    // `group` : l'indicateur de volume (group-hover) s'affiche au survol de la tranche.
    <div className="group flex flex-col items-center gap-2 flex-1 min-w-[90px] px-2 py-2">
      {/* S / M buttons */}
      <div className="flex gap-1.5">
        <button
          onClick={() => toggleSolo(stem)}
          aria-label={`Solo ${label}`}
          aria-pressed={storeStem.solo}
          className={`w-7 h-6 rounded-sm flex items-center justify-center text-[10px] font-bold transition-colors ${FOCUS_RING} ${
            storeStem.solo 
              ? 'bg-amber-500 text-black' 
              : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc]'
          }`}
        >
          S
        </button>
        <button
          onClick={() => toggleMute(stem)}
          aria-label={`Mute ${label}`}
          aria-pressed={storeStem.muted}
          className={`w-7 h-6 rounded-sm flex items-center justify-center text-[10px] font-bold transition-colors ${FOCUS_RING} ${
            storeStem.muted 
              ? 'bg-red-500 text-black' 
              : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc]'
          }`}
        >
          M
        </button>
      </div>

      <PanKnob
        value={storeStem.pan}
        onChange={(val) => setPan(stem, val)}
        color={color}
        ariaLabel={`Panoramique ${label}`}
      />

      <Fader
        value={storeStem.volume}
        onChange={(val) => setVolume(stem, val)}
        color={color}
        isMuted={isMuted}
        ariaLabel={`Volume ${label}`}
      />

      {/* Label and Value */}
      <div className="flex flex-col items-center mt-1">
         <span
           className={`text-[10px] font-bold uppercase tracking-widest ${isMuted ? 'text-[#555577] line-through' : 'text-[#aaaabb]'}`}
           title={isPending ? `${label} arrive` : undefined}
         >
           {label}
           {isPending && (
             <span className="ml-1 inline-block h-1 w-1 rounded-full bg-[#d946ef] animate-pulse align-middle" />
           )}
         </span>
         {/* Small volume indicator text */}
         <span className="text-[9px] font-mono text-[#555577] mt-0.5 bg-black/30 px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
            {isPending ? 'chargement' : `${storeStem.volume}%`}
         </span>
      </div>
    </div>
  )
}
