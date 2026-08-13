import { usePlayerStore } from "../../store/playerStore"
import type { StemName } from "../../types"
import { ChannelStrip } from "./Mixer/ChannelStrip"
import { Fader } from "./Mixer/Fader"
import { PadPanel } from "./PadPanel"
import { WorshipControls } from "./WorshipControls"

export function Mixer() {
  const activeStems = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as StemName[]
  
  const masterVolume = usePlayerStore(state => state.masterVolume)
  const setMasterVolume = usePlayerStore(state => state.setMasterVolume)

  return (
    <div className="w-full flex items-stretch justify-center p-2 gap-4">
      {/* Logic Pro Mixer Chassis */}
      <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm flex overflow-hidden max-w-full">

        {/* Dynamic Channel Strips */}
        <div className="flex flex-1 bg-[#2a2a2a]">
          {activeStems.map((stem) => (
            <div key={stem} className="flex-1 min-w-[80px] border-r border-[#404040] last:border-r-0">
              <ChannelStrip stem={stem} />
            </div>
          ))}
        </div>

        {/* Master Strip */}
        <div className="flex shrink-0 min-w-[90px] px-2 bg-[#3a3a3a] py-2 border-l border-[#404040]">
          <div className="flex flex-col items-center gap-2 flex-1">
            {/* Le volume, à la hauteur du bouton de coupure des tranches. */}
            <div className="flex items-center justify-center h-6">
              <span className="text-[9px] font-mono text-[#d1d5db] bg-black/20 px-1.5 py-0.5 rounded-sm">
                {masterVolume}%
              </span>
            </div>

            {/* Le master n'a pas de panoramique : cette hauteur vide est ce qui
                aligne son fader sur ceux des tranches. Deux boutons décoratifs
                l'occupaient — un casque et une note qui ne commandaient rien. */}
            <div className="h-6" aria-hidden="true" />

            <Fader
              value={masterVolume}
              onChange={setMasterVolume}
              color="#ff6b35"
              ariaLabel="Volume master"
            />

            {/* Label and Value - same structure as channel strips */}
            <div className="flex flex-col items-center mt-1">
              <span className="text-[10px] font-bold text-[#fbbf24] tracking-widest">MASTER</span>
            </div>
          </div>
        </div>

        {/* Worship Controls Strip */}
        <div className="flex shrink-0 bg-[#2a2a2a] border-l border-[#404040] py-2">
           <WorshipControls />
        </div>
      </div>

      {/* Pad Panel Strip */}
      <PadPanel />
    </div>
  )
}
