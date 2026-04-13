import { usePlayerStore } from "../store/playerStore"
import type { StemName } from "../types"
import { Headphones, Music } from "lucide-react"
import { ChannelStrip } from "./Mixer/ChannelStrip"
import { Fader } from "./Mixer/Fader"
import { PadPanel } from "./PadPanel"
import { WorshipControls } from "./WorshipControls"

export function Mixer() {
  const activeStems = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as StemName[]
  
  const masterVolume = usePlayerStore(state => state.masterVolume)
  const setMasterVolume = usePlayerStore(state => state.setMasterVolume)

  return (
    <div className="w-full flex items-stretch justify-center p-4 gap-6">
      {/* Flat Mixer Chassis */}
      <div className="bg-[#12121a] border border-[#22222d] rounded-lg shadow-2xl flex overflow-hidden max-w-full">
        
        {/* Left padding/screws block */}
        <div className="w-8 shrink-0 bg-[#0d0d14] border-r border-[#222] flex flex-col justify-between py-4 items-center opacity-30">
          <div className="w-2 h-2 rounded-full border border-gray-600 box-border bg-[#111]" />
          <div className="w-2 h-2 rounded-full border border-gray-600 box-border bg-[#111]" />
        </div>

        {/* Dynamic Channel Strips */}
        <div className="flex flex-1 dividers-x bg-[#151520]">
          {activeStems.map((stem) => (
            <div key={stem} className="flex-1 min-w-[90px] border-r border-[#22222d] last:border-r-0">
              <ChannelStrip stem={stem} />
            </div>
          ))}
        </div>

        {/* Master Strip */}
        <div className="flex shrink-0 min-w-[100px] px-2 bg-[#181822] py-2 border-l border-r border-[#22222d]">
          <div className="flex flex-col items-center justify-end gap-2 flex-1">
            <div className="flex gap-1.5 opacity-50 pointer-events-none">
              <button className="w-7 h-6 rounded-sm flex items-center justify-center bg-[#20202d] text-[#666688]">
                <Headphones className="w-3 h-3" />
              </button>
              <button className="w-7 h-6 rounded-sm flex items-center justify-center bg-[#20202d] text-[#666688]">
                <Music className="w-3 h-3" />
              </button>
            </div>

            <Fader 
              value={masterVolume} 
              onChange={setMasterVolume} 
              color="#ef4444" 
            />

            <div className="flex flex-col items-center mt-1">
               <span className="text-[10px] font-bold text-amber-500/80 tracking-widest">MASTER</span>
               <span className="text-[9px] font-mono text-[#555577] mt-0.5 bg-black/30 px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
                 {masterVolume}%
               </span>
            </div>
          </div>
        </div>

        {/* Worship Controls Strip */}
        <div className="flex shrink-0 bg-[#0d0d14] border-l border-[#000] py-2">
           <WorshipControls />
        </div>
      </div>

      {/* Pad Panel Strip */}
      <PadPanel />
    </div>
  )
}
