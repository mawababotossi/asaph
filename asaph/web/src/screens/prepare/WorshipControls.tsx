import { usePlayerStore } from '../../store/playerStore'
import { Repeat, Sparkles, Heart, Leaf, Flame } from 'lucide-react'

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

/** Worship mode control cluster — doux/plein/prière/loop count */
export function WorshipControls() {
  const isLooping = usePlayerStore(state => state.isLooping)
  const toggleLoop = usePlayerStore(state => state.toggleLoop)
  const loopCount = usePlayerStore(state => state.loopCount)
  const beatQuantize = usePlayerStore(state => state.beatQuantize)
  const toggleBeatQuantize = usePlayerStore(state => state.toggleBeatQuantize)

  const activePreset = usePlayerStore(state => state.activePreset)
  const applyDynamicPreset = usePlayerStore(state => state.applyDynamicPreset)

  const worshipMode = usePlayerStore(state => state.worshipMode)
  const togglePrayerMode = usePlayerStore(state => state.togglePrayerMode)

  const persistMixer = usePlayerStore(state => state.persistMixer)
  const setPersistMixer = usePlayerStore(state => state.setPersistMixer)

  const handleSoft = () => applyDynamicPreset(activePreset === 'soft' ? null : 'soft')
  const handleFull = () => applyDynamicPreset(activePreset === 'full' ? null : 'full')

  return (
    <div className="flex flex-col gap-1.5 items-center justify-center px-3 min-w-[100px]">
      {/* Loop */}
      <button
        onClick={toggleLoop}
        className={`w-20 h-8 rounded-sm text-[10px] font-bold transition-colors flex items-center justify-center gap-1.5 ${FOCUS_RING} ${
          isLooping ? 'bg-emerald-500 text-black' : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-white'
        }`}
      >
        <Repeat className="h-3 w-3" />
        LOOP {isLooping && `${loopCount}`}
      </button>

      {/* Beat quantize toggle */}
      <button
        onClick={toggleBeatQuantize}
        title="Quantifier les loops au beat"
        className={`w-20 h-6 rounded-sm text-[9px] font-bold transition-colors flex items-center justify-center ${FOCUS_RING} ${
          beatQuantize ? 'bg-amber-500/80 text-black' : 'bg-[#20202d] text-[#555577] hover:bg-[#28283a]'
        }`}
      >
        BEAT SNAP
      </button>

      {/* Dynamic presets */}
      <div className="flex gap-1 mt-2">
        <button
          onClick={handleSoft}
          title="Ambiance douce : fade drums/bass/guitar"
          className={`w-9 h-8 rounded-sm text-[9px] font-bold transition-colors flex flex-col items-center justify-center gap-0.5 ${FOCUS_RING} ${
            activePreset === 'soft' ? 'bg-emerald-500 text-black' : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-white'
          }`}
        >
          <Leaf className="h-3 w-3" />
          DOUX
        </button>
        <button
          onClick={handleFull}
          title="Ambiance pleine : tous les stems"
          className={`w-9 h-8 rounded-sm text-[9px] font-bold transition-colors flex flex-col items-center justify-center gap-0.5 ${FOCUS_RING} ${
            activePreset === 'full' ? 'bg-amber-500 text-black' : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-white'
          }`}
        >
          <Flame className="h-3 w-3" />
          PLEIN
        </button>
      </div>

      {/* Prière */}
      <button
        onClick={togglePrayerMode}
        title="Mode prière : tout fade vers le pad"
        className={`w-20 h-8 rounded-sm text-[10px] font-bold transition-all flex items-center justify-center gap-1.5 mt-1 ${FOCUS_RING} ${
          worshipMode === 'prayer'
            ? 'bg-violet-500 text-white shadow-[0_0_20px_rgba(139,92,246,0.6)] animate-pulse'
            : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-white'
        }`}
      >
        <Heart className="h-3 w-3" />
        PRIÈRE
      </button>

      {/* Persist mixer (KEEP) */}
      <button
        onClick={() => setPersistMixer(!persistMixer)}
        title="Persist Mixer Settings (KEEP)"
        className={`w-20 h-6 rounded-sm text-[9px] font-bold transition-colors flex items-center justify-center gap-1 mt-1 ${FOCUS_RING} ${
          persistMixer ? 'bg-blue-500 text-black' : 'bg-[#20202d] text-[#555577] hover:bg-[#28283a]'
        }`}
      >
        <Sparkles className="h-3 w-3" />
        KEEP
      </button>
    </div>
  )
}
