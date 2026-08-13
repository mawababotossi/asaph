/**
 * Écran PRÉPARER — samedi soir.
 *
 * Hérite de tout l'existant : bibliothèque, import, mixer, éditeur de sections,
 * éditeur de cues, pads, réglages. Le Lot 3 n'y a rien retiré ; il y a seulement
 * ajouté le bouton qui bascule vers l'écran de scène.
 */

import { Loader2, Music } from 'lucide-react'

import { usePlayerStore } from '../store/playerStore'
import { CueEditor } from './prepare/CueEditor'
import { CueNotification } from './prepare/CueNotification'
import { TranscriptionEditorPanel } from './prepare/editor/TranscriptionEditorPanel'
import { Library } from './prepare/Library'
import { LyricsEditor } from './prepare/LyricsEditor'
import { Mixer } from './prepare/Mixer'
import { ProgrammePanel } from './prepare/ProgrammePanel'
import { SetlistBar } from './prepare/SetlistBar'
import { TopBar } from './prepare/TopBar'
import { MultiTrackWaveform } from './prepare/Waveform'

export function PrepareScreen() {
  const activeTab = usePlayerStore((state) => state.activeTab)
  const isReady = usePlayerStore((state) => state.isReady)
  const isLoading = usePlayerStore((state) => state.isLoading)
  const loadingProgress = usePlayerStore((state) => state.loadingProgress)
  const worshipMode = usePlayerStore((state) => state.worshipMode)

  return (
    <div
      className={`h-screen bg-[#1e1e1e] text-[#ffffff] flex flex-col font-sans overflow-hidden transition-all duration-500 ${
        worshipMode === 'prayer' ? 'ring-2 ring-inset ring-[#d946ef]/20' : ''
      }`}
    >
      <CueNotification />
      <TranscriptionEditorPanel />
      <TopBar />

      {activeTab === 'library' && (
        <main className="flex-1 overflow-y-auto p-6">
          <Library />
        </main>
      )}

      {activeTab === 'programme' && <ProgrammePanel />}

      {activeTab === 'player' && (
        <main className="flex-1 flex flex-col overflow-hidden">
          <SetlistBar />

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
                    <p className="text-sm text-[#9ca3af]">
                      Sélectionnez un chant depuis la bibliothèque pour commencer.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <MultiTrackWaveform />
            )}
          </div>

          <LyricsEditor />
          <CueEditor />
          <Mixer />
        </main>
      )}
    </div>
  )
}
