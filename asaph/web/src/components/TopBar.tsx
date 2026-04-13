import { usePlayerStore } from "../store/playerStore"
import { Button } from "./ui/button"
import { Play, Pause, SkipBack, SkipForward, Settings, ListMusic } from "lucide-react"
import { useCallback, useState } from "react"
import { SectionEditor } from "./SectionEditor"
import { SettingsModal } from "./SettingsModal"
    

function formatTime(seconds: number) {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function TopBar() {
  const isPlaying = usePlayerStore(state => state.isPlaying)
  const togglePlay = usePlayerStore(state => state.togglePlay)
  const currentTime = usePlayerStore(state => state.currentTime)
  const duration = usePlayerStore(state => state.duration)
  const isReady = usePlayerStore(state => state.isReady)
  const seek = usePlayerStore(state => state.seek)

  const activeTab = usePlayerStore(state => state.activeTab)
  const setActiveTab = usePlayerStore(state => state.setActiveTab)

  const songBpm = usePlayerStore(state => state.currentSongBpm)

  const tempoAdjustment = usePlayerStore(state => state.tempoAdjustment)
  const setTempoAdjustment = usePlayerStore(state => state.setTempoAdjustment)
  const resetTempo = usePlayerStore(state => state.resetTempo)
  const worshipMode = usePlayerStore(state => state.worshipMode)

  const autoplay = usePlayerStore(state => state.autoplay)
  const toggleAutoplay = usePlayerStore(state => state.toggleAutoplay)
  
  const padEnabled = usePlayerStore(state => state.padEnabled)
  const togglePad = usePlayerStore(state => state.togglePad)

  const cuesEnabled = usePlayerStore(state => state.cuesEnabled)
  const toggleCues = usePlayerStore(state => state.toggleCues)

  const [editorOpen, setEditorOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const fadeInDuration = usePlayerStore(state => state.fadeInDuration)
  const fadeOutDuration = usePlayerStore(state => state.fadeOutDuration)
  const setFadeIn = usePlayerStore(state => state.setFadeIn)
  const setFadeOut = usePlayerStore(state => state.setFadeOut)

  const handleFadeChange = useCallback((setter: (v: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value)
    if (!isNaN(val) && val >= 0) setter(val)
  }, [])

  const handleSkipBack = () => seek(Math.max(0, currentTime - 5))
  const handleSkipForward = () => seek(Math.min(duration, currentTime + 5))

  return (
    <header className="bg-[#1a1a2e] border-b border-white/5 flex items-center justify-between h-14 px-3 shrink-0 select-none">
      
      {/* Left : Metrics & Timer & PAD */}
      <div className="flex items-center gap-3 w-1/3">
        {/* BPM / signature block (interactive tempo) */}
        <div className="flex items-center gap-1 bg-[#2a2a4a] rounded px-1 py-1 min-w-[72px]">
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment - 0.05)}
            disabled={!isReady}
            className="w-4 h-4 flex items-center justify-center text-[#9999bb] hover:text-white hover:bg-white/10 rounded text-xs"
            title="Ralentir"
          >
            −
          </button>
          <div
            className="flex flex-col items-center justify-center cursor-pointer"
            onDoubleClick={resetTempo}
            title={`${Math.round((tempoAdjustment - 1) * 100)}% vs original — double-clic pour réinit`}
          >
            <span className="text-white/90 text-xs font-bold leading-none">
              {isReady && songBpm ? Math.round(songBpm * tempoAdjustment) : '--'}
            </span>
            <div className="w-full h-px bg-white/10 my-0.5" />
            {tempoAdjustment !== 1 ? (
              <span className="text-amber-400 text-[9px] font-mono leading-none">
                {tempoAdjustment > 1 ? '+' : ''}{Math.round((tempoAdjustment - 1) * 100)}%
              </span>
            ) : (
              <span className="text-[#8b8baa] text-[10px] font-mono leading-none">4/4</span>
            )}
          </div>
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment + 0.05)}
            disabled={!isReady}
            className="w-4 h-4 flex items-center justify-center text-[#9999bb] hover:text-white hover:bg-white/10 rounded text-xs"
            title="Accélérer"
          >
            +
          </button>
        </div>

        {worshipMode === 'prayer' && (
          <span className="text-violet-400 text-[10px] font-bold uppercase tracking-widest animate-pulse">
            🙏 Prière
          </span>
        )}

        {/* Timer */}
        <div className="flex flex-col items-center justify-center bg-[#111122] rounded px-3 py-1 font-mono text-xs tracking-wider min-w-[90px]">
          <span className="text-white mb-0.5">{formatTime(currentTime)}</span>
          <span className="text-[#666688] text-[10px]">{formatTime(duration)}</span>
        </div>

        {/* Fade controls */}
        <div className="flex items-center gap-1 bg-[#2a2a4a] rounded px-2 py-1">
          <div className="flex flex-col items-center">
            <label className="text-[#666688] text-[9px] leading-none mb-0.5">FIN</label>
            <input
              type="number"
              min="0"
              max="30"
              step="0.5"
              value={fadeInDuration}
              onChange={handleFadeChange(setFadeIn)}
              disabled={!isReady}
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#111122] text-white/80 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
          <div className="flex flex-col items-center">
            <label className="text-[#666688] text-[9px] leading-none mb-0.5">FOUT</label>
            <input
              type="number"
              min="0"
              max="30"
              step="0.5"
              value={fadeOutDuration}
              onChange={handleFadeChange(setFadeOut)}
              disabled={!isReady}
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#111122] text-white/80 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
        </div>

        {/* PAD Toggle */}
        <button
          onClick={togglePad}
          className={`text-white text-xs font-bold px-4 py-1.5 rounded transition-colors h-8 ml-1 ${
            padEnabled
              ? 'bg-emerald-600 animate-pulse'
              : 'bg-[#2a2a4a] hover:bg-[#333355] text-[#8b8baa]'
          }`}
        >
          PAD
        </button>

      </div>

      {/* Center : Transport */}
      <div className="flex flex-col items-center justify-center w-1/3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className="h-8 w-8 text-[#8b8bcc] hover:text-white hover:bg-white/5" disabled={!isReady} onClick={handleSkipBack}>
            <SkipBack className="h-4 w-4" />
          </Button>
          <Button 
            size="icon" 
            className="h-10 w-10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-300 rounded-sm bg-transparent shadow-lg"
            disabled={!isReady} onClick={togglePlay}
          >
            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 text-[#8b8bcc] hover:text-white hover:bg-white/5" disabled={!isReady} onClick={handleSkipForward}>
            <SkipForward className="h-4 w-4" />
          </Button>
          <button
            onClick={toggleAutoplay}
            className={`ml-2 px-2 py-1 text-[10px] font-bold rounded transition-colors ${autoplay ? 'bg-emerald-600/80 text-white' : 'bg-[#2a2a4a] text-[#666688]'}`}
          >
            AUTO
          </button>
        </div>
      </div>

      {/* Right : Extras */}
      <div className="flex items-center justify-end gap-3 w-1/3">

        {/* Placeholder: Click Volume Triangle */}
        <div className="w-10 h-8 flex items-center justify-center bg-[#2a2a4a] rounded cursor-pointer hover:bg-white/10 transition-colors">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M4 20L20 4V20H4Z" stroke="#8b8baa" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
        </div>

        {/* CUES Toggle */}
        <button
          onClick={toggleCues}
          className={`text-white text-xs font-bold px-4 py-1.5 rounded transition-colors h-8 ${
            cuesEnabled
              ? 'bg-violet-600 text-white'
              : 'bg-[#2a2a4a] hover:bg-[#333355] text-[#8b8baa]'
          }`}
          title="Activer/désactiver les indications band (transitions sections + cues manuels)"
        >
          CUES
        </button>

        {/* Edit Song */}
        <div className="relative flex items-center">
          <button 
            onClick={() => setEditorOpen(!editorOpen)}
            disabled={!isReady}
            className={`h-8 px-3 rounded text-xs font-semibold transition-colors ${editorOpen ? 'bg-indigo-600 text-white shadow' : 'bg-[#2a2a4a] hover:bg-[#333355] text-[#8b8baa]'}`}
          >
            EDIT SONG
          </button>
          {editorOpen && <SectionEditor onClose={() => setEditorOpen(false)} />}
        </div>

        {/* Placeholder: Setlist / Menu */}
        <div className="flex items-center gap-1 bg-[#2a2a4a] rounded h-8 px-1">
           <button className="h-6 w-8 flex items-center justify-center rounded hover:bg-white/10 text-[#8b8bcc]">
             <ListMusic className="h-4 w-4" />
           </button>
           <div className="w-px h-4 bg-white/10" />
           <button
             onClick={() => setSettingsOpen(true)}
             className="h-6 w-8 flex items-center justify-center rounded hover:bg-white/10 text-[#8b8bcc]"
             title="Paramètres"
           >
             <Settings className="h-4 w-4" />
           </button>
        </div>

        {/* Real App Tab switcher (moved to far right for Asaph specific ux) */}
        <div className="flex bg-[#111122] rounded p-0.5 ml-2">
          <button 
            onClick={() => setActiveTab('player')}
            className={`px-3 py-1 text-xs font-semibold rounded transition-all ${activeTab === 'player' ? 'bg-[#4a4a8a] text-white shadow' : 'text-[#666688] hover:text-[#9999bb]'}`}
          >
            NAV
          </button>
          <button 
            onClick={() => setActiveTab('library')}
            className={`px-3 py-1 text-xs font-semibold rounded transition-all ${activeTab === 'library' ? 'bg-[#4a4a8a] text-white shadow' : 'text-[#666688] hover:text-[#9999bb]'}`}
          >
            LIB
          </button>
        </div>
      </div>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </header>
  )
}
