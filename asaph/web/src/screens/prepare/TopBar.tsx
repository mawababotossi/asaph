import { usePlayerStore } from "../../store/playerStore"
import { Button } from "../../components/ui/button"
import { Play, Pause, SkipBack, SkipForward, Settings, ListMusic } from "lucide-react"
import { useCallback, useState } from "react"
import { useLocation } from "wouter"
import { SectionEditor } from "./SectionEditor"
import { SectionNavControls } from "./SectionNavControls"
import { SettingsPanel } from "./settings/SettingsPanel"
    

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

  const songs = usePlayerStore(state => state.songs)
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const loadSong = usePlayerStore(state => state.loadSong)
  const [, naviguer] = useLocation()

  /**
   * Un clic, et le culte commence.
   *
   * Si rien n'est chargé, le premier chant du setlist part en même temps que la
   * bascule : c'est ce qui met la mise en route à deux clics — celui-ci, puis
   * PLAY sur l'écran de scène.
   */
  const lancerLeCulte = () => {
    if (!currentSongId) {
      const premier = songs.find(s => s.status === 'ready')
      if (premier) void loadSong(premier)
    }
    naviguer('/play')
  }

  return (
    <header className="bg-[#2a2a2a] border-b border-[#404040] flex items-center justify-between h-14 px-3 shrink-0 select-none">

      {/* Left : Metrics & Timer & PAD */}
      <div className="flex items-center gap-3 w-1/3">
        {/* BPM / signature block (interactive tempo) */}
        <div className="flex items-center gap-1 bg-[#3a3a3a] rounded-sm px-1 py-1 min-w-[72px]">
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment - 0.05)}
            disabled={!isReady}
            className="w-4 h-4 flex items-center justify-center text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/10 rounded-sm text-xs"
            title="Ralentir"
          >
            −
          </button>
          <div
            className="flex flex-col items-center justify-center cursor-pointer"
            onDoubleClick={resetTempo}
            title={`${Math.round((tempoAdjustment - 1) * 100)}% vs original — double-clic pour réinit`}
          >
            <span className="text-[#d1d5db] text-xs font-bold leading-none">
              {isReady && songBpm ? Math.round(songBpm * tempoAdjustment) : '--'}
            </span>
            <div className="w-full h-px bg-[#404040] my-0.5" />
            {tempoAdjustment !== 1 ? (
              <span className="text-[#fbbf24] text-[9px] font-mono leading-none">
                {tempoAdjustment > 1 ? '+' : ''}{Math.round((tempoAdjustment - 1) * 100)}%
              </span>
            ) : (
              <span className="text-[#9ca3af] text-[10px] font-mono leading-none">4/4</span>
            )}
          </div>
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment + 0.05)}
            disabled={!isReady}
            className="w-4 h-4 flex items-center justify-center text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/10 rounded-sm text-xs"
            title="Accélérer"
          >
            +
          </button>
        </div>

        {worshipMode === 'prayer' && (
          <span className="text-[#d946ef] text-[10px] font-bold uppercase tracking-widest animate-pulse">
            🙏 Prière
          </span>
        )}

        {/* Timer */}
        <div className="flex flex-col items-center justify-center bg-[#1e1e1e] rounded-sm px-3 py-1 font-mono text-xs tracking-wider min-w-[90px]">
          <span className="text-[#d1d5db] mb-0.5">{formatTime(currentTime)}</span>
          <span className="text-[#6b7280] text-[10px]">{formatTime(duration)}</span>
        </div>

        {/* Fade controls */}
        <div className="flex items-center gap-1 bg-[#3a3a3a] rounded-sm px-2 py-1">
          <div className="flex flex-col items-center">
            <label className="text-[#9ca3af] text-[9px] leading-none mb-0.5">FIN</label>
            <input
              type="number"
              min="0"
              max="30"
              step="0.5"
              value={fadeInDuration}
              onChange={handleFadeChange(setFadeIn)}
              disabled={!isReady}
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#1e1e1e] text-[#d1d5db] rounded-sm border-none outline-none focus:ring-1 focus:ring-[#10b981]/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
          <div className="flex flex-col items-center">
            <label className="text-[#9ca3af] text-[9px] leading-none mb-0.5">FOUT</label>
            <input
              type="number"
              min="0"
              max="30"
              step="0.5"
              value={fadeOutDuration}
              onChange={handleFadeChange(setFadeOut)}
              disabled={!isReady}
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#1e1e1e] text-[#d1d5db] rounded-sm border-none outline-none focus:ring-1 focus:ring-[#10b981]/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
        </div>

        {/* PAD Toggle */}
        <button
          onClick={togglePad}
          className={`text-xs font-bold px-4 py-1.5 rounded-sm transition-colors h-8 ml-1 ${
            padEnabled
              ? 'bg-[#10b981] text-white animate-pulse'
              : 'bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af]'
          }`}
        >
          PAD
        </button>

      </div>

      {/* Center : Transport */}
      <div className="flex flex-col items-center justify-center w-1/3 gap-1.5">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className="h-8 w-8 text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/5" disabled={!isReady} onClick={handleSkipBack}>
            <SkipBack className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            className="h-10 w-10 text-[#10b981] border border-[#10b981]/30 hover:bg-[#10b981]/10 hover:text-[#10b981] rounded-sm bg-transparent shadow-lg"
            disabled={!isReady} onClick={togglePlay}
          >
            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/5" disabled={!isReady} onClick={handleSkipForward}>
            <SkipForward className="h-4 w-4" />
          </Button>
          <button
            onClick={toggleAutoplay}
            className={`ml-2 px-2 py-1 text-[10px] font-bold rounded-sm transition-colors ${autoplay ? 'bg-[#10b981] text-white' : 'bg-[#3a3a3a] text-[#9ca3af]'}`}
          >
            AUTO
          </button>
        </div>

        {/* Section Navigation */}
        <SectionNavControls />
      </div>

      {/* Right : Extras */}
      <div className="flex items-center justify-end gap-3 w-1/3">

        {/* Bascule vers l'écran de scène */}
        <button
          onClick={lancerLeCulte}
          className="h-8 px-4 rounded-sm text-xs font-bold tracking-widest bg-[#10b981] text-black hover:bg-[#34d399] transition-colors shadow-lg shrink-0"
        >
          ▶ LANCER LE CULTE
        </button>

        {/* Placeholder: Click Volume Triangle */}
        <div className="w-10 h-8 flex items-center justify-center bg-[#3a3a3a] rounded-sm cursor-pointer hover:bg-[#4a4a4a] transition-colors">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M4 20L20 4V20H4Z" stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
        </div>

        {/* CUES Toggle */}
        <button
          onClick={toggleCues}
          className={`text-xs font-bold px-4 py-1.5 rounded-sm transition-colors h-8 ${
            cuesEnabled
              ? 'bg-[#d946ef] text-white'
              : 'bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af]'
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
            className={`h-8 px-3 rounded-sm text-xs font-semibold transition-colors ${editorOpen ? 'bg-[#3b82f6] text-white shadow' : 'bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af]'}`}
          >
            EDIT SONG
          </button>
          {editorOpen && <SectionEditor onClose={() => setEditorOpen(false)} />}
        </div>

        {/* Placeholder: Setlist / Menu */}
        <div className="flex items-center gap-1 bg-[#3a3a3a] rounded-sm h-8 px-1">
           <button className="h-6 w-8 flex items-center justify-center rounded-sm hover:bg-white/10 text-[#9ca3af]">
             <ListMusic className="h-4 w-4" />
           </button>
           <div className="w-px h-4 bg-[#404040]" />
           <button
             onClick={() => setSettingsOpen(true)}
             className="h-6 w-8 flex items-center justify-center rounded-sm hover:bg-white/10 text-[#9ca3af]"
             title="Paramètres"
           >
             <Settings className="h-4 w-4" />
           </button>
        </div>

        {/* Real App Tab switcher (moved to far right for Asaph specific ux) */}
        <div className="flex bg-[#1e1e1e] rounded-sm p-0.5 ml-2">
          <button
            onClick={() => setActiveTab('player')}
            className={`px-3 py-1 text-xs font-semibold rounded-sm transition-all ${activeTab === 'player' ? 'bg-[#3b82f6] text-white shadow' : 'text-[#9ca3af] hover:text-[#d1d5db]'}`}
          >
            NAV
          </button>
          <button
            onClick={() => setActiveTab('library')}
            className={`px-3 py-1 text-xs font-semibold rounded-sm transition-all ${activeTab === 'library' ? 'bg-[#3b82f6] text-white shadow' : 'text-[#9ca3af] hover:text-[#d1d5db]'}`}
          >
            LIB
          </button>
        </div>
      </div>

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </header>
  )
}
