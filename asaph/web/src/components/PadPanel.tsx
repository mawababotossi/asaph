import { usePlayerStore } from "../store/playerStore"
import { normalizeKey } from "../store/padSlice"
import { Slider } from "./ui/slider"

const ALL_KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function PadPanel() {
  const padVolume = usePlayerStore(s => s.padVolume)
  const setPadVolume = usePlayerStore(s => s.setPadVolume)
  const padKey = usePlayerStore(s => s.padKey)
  const setPadKey = usePlayerStore(s => s.setPadKey)
  const padChordType = usePlayerStore(s => s.padChordType)
  const setPadChordType = usePlayerStore(s => s.setPadChordType)
  const padPreset = usePlayerStore(s => s.padPreset)
  const setPadPreset = usePlayerStore(s => s.setPadPreset)
  const padAutoTransition = usePlayerStore(s => s.padAutoTransition)
  const setPadAutoTransition = usePlayerStore(s => s.setPadAutoTransition)

  const currentSongKey = usePlayerStore(s => s.currentSongKey)
  const effectiveKey = padKey ?? currentSongKey ?? 'C'

  return (
    <div className="flex shrink-0 flex-col bg-[#0d0d14] border border-[#22222d] rounded-lg shadow-xl p-4 w-[420px] self-stretch">
      <div className="flex gap-4 flex-1 mt-1">
        {/* Left Column: Vol + Key Grid */}
        <div className="flex-1 flex flex-col">
          {/* Volume */}
          <div className="mb-3">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[#8b8baa] text-[9px]">Volume</span>
              <span className="text-white/60 text-[9px] font-mono">{padVolume}%</span>
            </div>
            <Slider
              value={[padVolume]}
              onValueChange={([v]) => setPadVolume(v)}
              min={0}
              max={100}
              step={1}
              className="w-full"
            />
          </div>

          {/* Key grid */}
          <div className="mb-0">
            <span className="text-[#8b8baa] text-[9px] block mb-1">Tonalité</span>
            <div className="grid grid-cols-6 gap-1.5">
              <button
                onClick={() => setPadKey(null)}
                className={`col-span-6 h-8 text-xs font-bold rounded transition-colors flex items-center justify-center gap-1 ${
                  padKey === null
                    ? 'bg-emerald-600/80 text-white'
                    : 'bg-[#2a2a4a] text-[#666688] hover:text-[#9999bb] hover:bg-[#333355]'
                }`}
              >
                <span>Auto</span>
                {padKey === null && (
                  <span className="bg-black/20 px-1.5 py-0.5 rounded text-[10px] font-bold">
                    {effectiveKey}
                    {normalizeKey(effectiveKey).type === 'minor' ? ' min' : ''}
                  </span>
                )}
              </button>
              {ALL_KEYS.map(k => {
                const { root: effectiveRoot } = normalizeKey(effectiveKey)
                const isSuggested = k === effectiveRoot && padKey === null
                
                return (
                  <button
                    key={k}
                    onClick={() => setPadKey(k)}
                    className={`h-8 text-xs font-bold rounded transition-colors ${
                      padKey === k
                        ? 'bg-emerald-600/80 text-white'
                        : isSuggested
                          ? 'bg-emerald-600/30 text-emerald-300 ring-1 ring-emerald-500/30'
                          : 'bg-[#2a2a4a] text-[#666688] hover:text-[#9999bb] hover:bg-[#333355]'
                    }`}
                  >
                    {k}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Chord + Preset + Auto Transition */}
        <div className="w-[130px] flex flex-col justify-between border-l border-[#22222d] pl-4">
          
          <div className="flex flex-col gap-3">
            {/* Chord type */}
            <div>
              <span className="text-[#8b8baa] text-[9px] block mb-1">Accord</span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setPadChordType('major')}
                  className={`flex-1 px-1 h-8 text-xs font-bold rounded transition-colors ${
                    padChordType === 'major'
                      ? 'bg-emerald-600/80 text-white'
                      : 'bg-[#2a2a4a] text-[#666688] hover:text-[#9999bb] hover:bg-[#333355]'
                  }`}
                >
                  MAJ
                </button>
                <button
                  onClick={() => setPadChordType('minor')}
                  className={`flex-1 px-1 h-8 text-xs font-bold rounded transition-colors ${
                    padChordType === 'minor'
                      ? 'bg-emerald-600/80 text-white'
                      : 'bg-[#2a2a4a] text-[#666688] hover:text-[#9999bb] hover:bg-[#333355]'
                  }`}
                >
                  min
                </button>
              </div>
            </div>

            {/* Preset */}
            <div>
              <span className="text-[#8b8baa] text-[9px] block mb-1">Timbre</span>
              <div className="flex flex-col gap-1.5">
                {(['warm', 'bright', 'strings'] as const).map(p => (
                  <button
                    key={p}
                    onClick={() => setPadPreset(p)}
                    className={`w-full px-2 h-8 text-xs font-bold rounded capitalize transition-colors ${
                      padPreset === p
                        ? 'bg-emerald-600/80 text-white'
                        : 'bg-[#2a2a4a] text-[#666688] hover:text-[#9999bb] hover:bg-[#333355]'
                    }`}
                  >
                    {p === 'warm' ? 'Warm' : p === 'bright' ? 'Bright' : 'Strings'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Auto Transition Toggle */}
          <div className="mt-3 pt-2 border-t border-[#22222d] flex items-center justify-between">
            <span className="text-[#8b8baa] text-[9px] font-bold uppercase">AUTO TRANS</span>
            <button 
              onClick={() => setPadAutoTransition(!padAutoTransition)}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors focus:outline-none ${padAutoTransition ? 'bg-emerald-600/80' : 'bg-[#2a2a4a]'}`}
            >
              <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${padAutoTransition ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
