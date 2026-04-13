import { useEffect } from "react"
import { TopBar } from "./components/TopBar"
import { Mixer } from "./components/Mixer"
import { Library } from "./components/Library"
import { SetlistBar } from "./components/SetlistBar"
import { MultiTrackWaveform } from "./components/Waveform"
import { CueNotification } from "./components/CueNotification"
import { CueEditor } from "./components/CueEditor"
import { usePlayerStore } from "./store/playerStore"
import { Music, Loader2 } from "lucide-react"
import { ErrorBoundary } from "./components/ErrorBoundary"

function App() {
  const activeTab = usePlayerStore((state) => state.activeTab)
  const isReady = usePlayerStore((state) => state.isReady)
  const isLoading = usePlayerStore((state) => state.isLoading)
  const loadingProgress = usePlayerStore((state) => state.loadingProgress)
  const fetchSettings = usePlayerStore((state) => state.fetchSettings)
  const worshipMode = usePlayerStore((state) => state.worshipMode)

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  return (
    <ErrorBoundary>
      <div
        className={`h-screen bg-[#1e1e1e] text-[#ffffff] flex flex-col font-sans overflow-hidden transition-all duration-500 ${
          worshipMode === 'prayer' ? 'ring-2 ring-inset ring-[#d946ef]/20' : ''
        }`}
      >
      <CueNotification />
      <TopBar />
      
      {activeTab === 'library' && (
        <main className="flex-1 overflow-y-auto p-6">
          <Library />
        </main>
      )}
      
      {activeTab === 'player' && (
        <main className="flex-1 flex flex-col overflow-hidden">
          {/* Setlist bar — always visible in player mode */}
          <SetlistBar />

          {/* Main content area — takes available space */}
          <div className="flex-1 overflow-hidden">
            {!isReady ? (
              <div className="flex items-center justify-center h-full">
                {isLoading ? (
                  <div className="flex flex-col items-center justify-center text-center max-w-md gap-4">
                    <Loader2 className="h-10 w-10 text-primary animate-spin" />
                    <h2 className="text-xl font-semibold text-[#d1d5db]">Chargement des pistes…</h2>
                    <div className="w-64">
                      <div className="h-2 bg-[#2a2a2a] rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-[#d946ef] transition-all duration-300 rounded-sm"
                          style={{ width: `${Math.round(loadingProgress * 100)}%` }}
                        />
                      </div>
                      <p className="text-xs text-[#9ca3af] mt-2">{Math.round(loadingProgress * 100)}%</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center text-center max-w-md gap-4">
                    <div className="h-16 w-16 bg-[#2a2a2a] rounded-sm flex items-center justify-center">
                      <Music className="h-8 w-8 text-[#9ca3af]" />
                    </div>
                    <h2 className="text-xl font-semibold text-[#d1d5db]">Aucun chant chargé</h2>
                    <p className="text-sm text-[#9ca3af]">Sélectionnez un chant depuis la bibliothèque pour commencer.</p>
                  </div>
                )}
              </div>
            ) : (
              <MultiTrackWaveform />
            )}
          </div>

          {/* Cue editor — above mixer */}
          <CueEditor />

          {/* Mixer area — always visible at bottom */}
          <Mixer />
        </main>
      )}
      </div>
    </ErrorBoundary>
  )
}

export default App
