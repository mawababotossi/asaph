import { SkipBack, SkipForward, Repeat } from 'lucide-react'
import { usePlayerStore } from '../../store/playerStore'
import { useCallback, useEffect } from 'react'

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

export function SectionNavControls() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const isLooping = usePlayerStore(state => state.isLooping)
  const seekToSection = usePlayerStore(state => state.seekToSection)
  const toggleLoop = usePlayerStore(state => state.toggleLoop)
  const isReady = usePlayerStore(state => state.isReady)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const beatsUntilJump = usePlayerStore(state => state.beatsUntilJump)

  // Find current section index
  const currentIndex = sections.findIndex(s => s.id === activeSectionId)
  const currentSection = currentIndex >= 0 ? sections[currentIndex] : null
  const queuedSection = sections.find(s => s.id === queuedSectionId) ?? null
  const canGoPrevious = currentIndex > 0
  const canGoNext = currentIndex < sections.length - 1

  const handlePrevious = useCallback(() => {
    if (!canGoPrevious) return
    seekToSection(sections[currentIndex - 1].id)
  }, [canGoPrevious, sections, currentIndex, seekToSection])

  const handleNext = useCallback(() => {
    if (!canGoNext) return
    seekToSection(sections[currentIndex + 1].id)
  }, [canGoNext, sections, currentIndex, seekToSection])

  const handleLoop = useCallback(() => {
    if (!currentSection) {
      // TODO: Show toast "Select a section first"
      return
    }
    toggleLoop()
  }, [currentSection, toggleLoop])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // Skip if typing in input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }

      // [ or Shift+Left: Previous section
      if (e.key === '[' || (e.shiftKey && e.key === 'ArrowLeft')) {
        e.preventDefault()
        handlePrevious()
      }
      // ] or Shift+Right: Next section
      else if (e.key === ']' || (e.shiftKey && e.key === 'ArrowRight')) {
        e.preventDefault()
        handleNext()
      }
      // L: Toggle loop
      else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault()
        handleLoop()
      }
    }

    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [handlePrevious, handleNext, handleLoop])

  if (!isReady || sections.length === 0) {
    return null
  }

  return (
    <div className="flex items-center gap-1">
      {/* Previous Section */}
      <button
        onClick={handlePrevious}
        disabled={!canGoPrevious}
        aria-label="Previous Section"
        className={`h-6 w-6 bg-[#3a3a3a] hover:bg-[#4a4a4a] disabled:bg-[#2a2a2a] disabled:text-[#6b7280] disabled:cursor-not-allowed text-[#d1d5db] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`}
        title="Previous Section ([)"
      >
        <SkipBack className="w-3 h-3" />
      </button>

      {/* Loop Section */}
      <button
        onClick={handleLoop}
        disabled={!currentSection}
        aria-label="Loop Section"
        className={`h-6 px-2 rounded-sm transition-all flex items-center justify-center gap-1 ${FOCUS_RING} ${
          isLooping
            ? 'bg-[#d946ef] text-white shadow-[0_0_8px_rgba(217,70,239,0.5)]'
            : 'bg-[#3a3a3a] hover:bg-[#4a4a4a] disabled:bg-[#2a2a2a] text-[#d1d5db] disabled:text-[#6b7280] disabled:cursor-not-allowed'
        }`}
        title={currentSection ? `Loop "${currentSection.label}" (L)` : 'Select a section (L)'}
      >
        <Repeat className="w-3 h-3" />
        {isLooping && <span className="text-[9px] font-medium">Loop</span>}
      </button>

      {/* Next Section */}
      <button
        onClick={handleNext}
        disabled={!canGoNext}
        aria-label="Next Section"
        className={`h-6 w-6 bg-[#3a3a3a] hover:bg-[#4a4a4a] disabled:bg-[#2a2a2a] disabled:text-[#6b7280] disabled:cursor-not-allowed text-[#d1d5db] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`}
        title="Next Section (])"
      >
        <SkipForward className="w-3 h-3" />
      </button>

      {/* Saut armé : la même information que sur l'écran de scène, en plus
          discret. En préparation on la lit ; en culte on la voit du fond. */}
      {queuedSection && (
        <div className="ml-2 px-2 py-0.5 bg-[#fbbf24]/15 border border-[#fbbf24]/40 rounded-sm flex items-center gap-1.5 animate-pulse">
          <span className="text-[9px] font-bold text-[#fbbf24] uppercase tracking-wider">
            {queuedSection.label}
          </span>
          <span className="text-[9px] font-mono text-[#fbbf24]/80">
            {beatsUntilJump !== null
              ? beatsUntilJump > 0
                ? `dans ${beatsUntilJump}`
                : 'maintenant'
              : 'en attente'}
          </span>
        </div>
      )}

      {/* Current Section Indicator */}
      {currentSection && (
        <div className="ml-2 px-2 py-0.5 bg-[#2a2a2a] border border-[#404040] rounded-sm flex items-center gap-1.5">
          {currentSection.color && (
            <div
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: currentSection.color }}
            />
          )}
          <span className="text-[9px] font-medium text-[#d1d5db]">
            {currentSection.label}
          </span>
        </div>
      )}
    </div>
  )
}
