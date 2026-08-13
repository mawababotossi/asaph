import { usePlayerStore } from "../../store/playerStore"
import { Button } from "../../components/ui/button"
import { Play, Pause, SkipBack, SkipForward, Settings, ClipboardCheck } from "lucide-react"
import { useCallback, useState } from "react"
import { useLocation } from "wouter"
import { doitSInterposer } from "../../store/preflight"
import { BeatGridEditor } from "./BeatGridEditor"
import { PreflightPanel } from "./PreflightPanel"
import { SectionEditor } from "./SectionEditor"
import { SectionNavControls } from "./SectionNavControls"
import { SettingsPanel } from "./settings/SettingsPanel"

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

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
  const programmeActifId = usePlayerStore(state => state.programmeActifId)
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
  const [grilleOuverte, setGrilleOuverte] = useState(false)

  const beatGrid = usePlayerStore(state => state.beatGrid)
  const tempoDeReference = beatGrid?.bpm ?? songBpm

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
  const etapesEnScene = usePlayerStore(state => state.etapesEnScene)
  const allerAEtape = usePlayerStore(state => state.allerAEtape)
  const lancerLePrevol = usePlayerStore(state => state.lancerLePrevol)
  const [prevolOuvert, setPrevolOuvert] = useState(false)
  const [, naviguer] = useLocation()

  /**
   * Un clic, et le culte commence.
   *
   * Si rien n'est chargé, le premier chant part en même temps que la bascule :
   * c'est ce qui met la mise en route à deux clics — celui-ci, puis PLAY sur
   * l'écran de scène.
   *
   * « Le premier » se lit d'abord dans le programme en scène, et seulement à
   * défaut dans la bibliothèque. Sinon le culte s'ouvrait sur le premier chant
   * importé — un chant de l'an dernier, très exactement celui que le déroulé
   * avait été écrit pour ne pas jouer.
   */
  const allerSurScene = () => {
    if (!currentSongId) {
      const premiereEtape = etapesEnScene()[0]
      if (premiereEtape) allerAEtape(premiereEtape.etape.id)
      else {
        const premier = songs.find(s => s.status === 'ready')
        if (premier) void loadSong(premier)
      }
    }
    setPrevolOuvert(false)
    naviguer('/play')
  }

  /**
   * Le pré-vol s'interpose, mais seulement quand il a quelque chose à dire.
   *
   * Sur un problème réel — un chant amputé d'un stem, un moteur audio
   * endormi — le panneau s'ouvre avant la bascule. Sur une simple réserve, il
   * ne se montre pas : un écran qui s'ouvre chaque dimanche pour signaler une
   * batterie à 48 % devient un écran qu'on ferme sans lire, et le jour où il
   * aurait eu quelque chose d'important à dire, on le fermerait pareil.
   */
  const lancerLeCulte = async () => {
    if (doitSInterposer(await lancerLePrevol())) {
      setPrevolOuvert(true)
      return
    }
    allerSurScene()
  }

  // `h-20` (80 px) et non `h-14` (56 px) : la colonne centrale empile le
  // transport (40 px), un écart de 6 px et la navigation par sections (24 px),
  // soit 70 px qui débordaient de la barre. Hauteur fixe plutôt qu'`h-auto`,
  // car la rangée de sections n'apparaît qu'une fois un chant chargé : une
  // barre qui grandirait à ce moment-là ferait sauter tout l'écran sous elle.
  return (
    <header className="bg-[#2a2a2a] border-b border-[#404040] flex items-center justify-between h-20 px-3 shrink-0 select-none">

      {/* Left : Metrics & Timer & PAD */}
      <div className="flex items-center gap-3 w-1/3">
        {/* BPM / signature block (interactive tempo) */}
        <div className="flex items-center gap-1 bg-[#3a3a3a] rounded-sm px-1 py-1 min-w-[72px]">
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment - 0.05)}
            disabled={!isReady}
            className={`w-4 h-4 flex items-center justify-center text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent rounded-sm text-xs transition-colors ${FOCUS_RING}`}
            title="Ralentir"
          >
            −
          </button>
          {/* La mesure n'est plus décorative : elle vient de la grille détectée,
              et un clic ouvre de quoi la corriger. Un point ambre signale une
              grille posée à la main — donc à ne pas redétecter par mégarde. */}
          <button
            onClick={() => setGrilleOuverte(!grilleOuverte)}
            onDoubleClick={resetTempo}
            disabled={!isReady}
            className={`flex flex-col items-center justify-center rounded-sm px-1 disabled:cursor-not-allowed ${FOCUS_RING}`}
            title={
              beatGrid
                ? `${beatGrid.timeSignature}/4 · ${Math.round((tempoAdjustment - 1) * 100)}% vs original — clic pour la grille, double-clic pour réinit`
                : 'Aucune grille rythmique — clic pour en poser une'
            }
          >
            {/* Le tempo de la grille prime sur celui de l'analyse : c'est
                celui qui quantifie réellement les sauts, et les deux peuvent
                diverger de 10 % sur du worship. Afficher un nombre que rien ne
                vérifie serait une commodité trompeuse. */}
            <span className="text-[#d1d5db] text-xs font-bold leading-none">
              {isReady && tempoDeReference ? Math.round(tempoDeReference * tempoAdjustment) : '--'}
            </span>
            <div className="w-full h-px bg-[#404040] my-0.5" />
            {tempoAdjustment !== 1 ? (
              <span className="text-[#fbbf24] text-[9px] font-mono leading-none">
                {tempoAdjustment > 1 ? '+' : ''}{Math.round((tempoAdjustment - 1) * 100)}%
              </span>
            ) : (
              <span
                className={`text-[10px] font-mono leading-none ${
                  beatGrid ? 'text-[#9ca3af]' : 'text-[#6b7280] line-through'
                }`}
              >
                {beatGrid ? `${beatGrid.timeSignature}/4` : '4/4'}
              </span>
            )}
          </button>
          <button
            onClick={() => setTempoAdjustment(tempoAdjustment + 0.05)}
            disabled={!isReady}
            className={`w-4 h-4 flex items-center justify-center text-[#9ca3af] hover:text-[#d1d5db] hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent rounded-sm text-xs transition-colors ${FOCUS_RING}`}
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
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#1e1e1e] text-[#d1d5db] rounded-sm border-none outline-none focus:ring-1 focus:ring-[#10b981]/50 disabled:opacity-40 disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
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
              className="w-10 h-5 text-center text-[10px] font-mono bg-[#1e1e1e] text-[#d1d5db] rounded-sm border-none outline-none focus:ring-1 focus:ring-[#10b981]/50 disabled:opacity-40 disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
        </div>

        {/* PAD Toggle */}
        <button
          onClick={togglePad}
          className={`text-xs font-bold px-4 py-1.5 rounded-sm transition-colors h-8 ml-1 ${FOCUS_RING} ${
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
            className={`ml-2 px-2 py-1 text-[10px] font-bold rounded-sm transition-colors ${FOCUS_RING} ${autoplay ? 'bg-[#10b981] text-white' : 'bg-[#3a3a3a] text-[#9ca3af]'}`}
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
          onClick={() => void lancerLeCulte()}
          className={`h-8 px-4 rounded-sm text-xs font-bold tracking-widest bg-[#10b981] text-black hover:bg-[#34d399] transition-colors shadow-lg shrink-0 ${FOCUS_RING}`}
        >
          ▶ LANCER LE CULTE
        </button>

        {/* Le pré-vol à la demande : la même liste, mais consultée avant que
            l'urgence s'en mêle. */}
        <button
          onClick={() => setPrevolOuvert(true)}
          aria-label="Pré-vol"
          className={`h-8 w-8 flex items-center justify-center rounded-sm bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af] hover:text-[#d1d5db] transition-colors ${FOCUS_RING}`}
          title="Pré-vol"
        >
          <ClipboardCheck className="h-4 w-4" />
        </button>

        {/* CUES Toggle */}
        <button
          onClick={toggleCues}
          className={`text-xs font-bold px-4 py-1.5 rounded-sm transition-colors h-8 ${FOCUS_RING} ${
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
            className={`h-8 px-3 rounded-sm text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#3a3a3a] ${FOCUS_RING} ${editorOpen ? 'bg-[#3b82f6] text-white shadow' : 'bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af]'}`}
          >
            EDIT SONG
          </button>
          {editorOpen && <SectionEditor onClose={() => setEditorOpen(false)} />}
        </div>

        <button
          onClick={() => setSettingsOpen(true)}
          className={`h-8 w-8 flex items-center justify-center rounded-sm bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af] hover:text-[#d1d5db] transition-colors ${FOCUS_RING}`}
          title="Paramètres"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* Real App Tab switcher (moved to far right for Asaph specific ux) */}
        <div className="flex bg-[#1e1e1e] rounded-sm p-0.5 ml-2">
          <button
            onClick={() => setActiveTab('player')}
            className={`px-3 py-1 text-xs font-semibold rounded-sm transition-colors ${FOCUS_RING} ${activeTab === 'player' ? 'bg-[#3b82f6] text-white shadow' : 'text-[#9ca3af] hover:text-[#d1d5db]'}`}
          >
            NAV
          </button>
          <button
            onClick={() => setActiveTab('library')}
            className={`px-3 py-1 text-xs font-semibold rounded-sm transition-colors ${FOCUS_RING} ${activeTab === 'library' ? 'bg-[#3b82f6] text-white shadow' : 'text-[#9ca3af] hover:text-[#d1d5db]'}`}
          >
            LIB
          </button>
          {/* Une pastille quand un programme est en scène : c'est lui qui décide
              de ce que JOUER montrera, et l'oublier se paie devant l'assemblée. */}
          <button
            onClick={() => setActiveTab('programme')}
            className={`px-3 py-1 text-xs font-semibold rounded-sm transition-colors flex items-center gap-1 ${FOCUS_RING} ${activeTab === 'programme' ? 'bg-[#3b82f6] text-white shadow' : 'text-[#9ca3af] hover:text-[#d1d5db]'}`}
          >
            PROG
            {programmeActifId && (
              <span
                aria-label="Un programme est en scène"
                className="h-1.5 w-1.5 rounded-full bg-emerald-400"
              />
            )}
          </button>
        </div>
      </div>

      {grilleOuverte && <BeatGridEditor onClose={() => setGrilleOuverte(false)} />}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      {prevolOuvert && (
        <PreflightPanel onClose={() => setPrevolOuvert(false)} onLancer={allerSurScene} />
      )}
    </header>
  )
}
