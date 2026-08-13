/**
 * Le nav de la barre du haut : ◀ ↻ ▶, et ce qu'on est en train de jouer.
 *
 * Il suit le programme quand il y en a un en scène — les mêmes étapes, dans le
 * même ordre que l'écran de scène — parce qu'il pose la même question, et que
 * `useSectionNav` y répond déjà pour les deux régimes. Préparer un culte en
 * parcourant des sections que personne ne jouera n'aurait aucun sens.
 *
 * S'y ajoute le verrou du déroulé : il ne vit pas sur la timeline, qui est trop
 * étroite, mais ici, où il est visible depuis tous les onglets.
 */

import { Lock, Repeat, SkipBack, SkipForward, Unlock } from 'lucide-react'
import { useCallback, useEffect } from 'react'

import { usePlayerStore } from '../../store/playerStore'
import { useSectionNav } from '../navigation'

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

const BOUTON = `h-6 w-6 bg-[#3a3a3a] hover:bg-[#4a4a4a] disabled:bg-[#2a2a2a] disabled:text-[#6b7280] disabled:cursor-not-allowed text-[#d1d5db] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`

export function SectionNavControls() {
  const isLooping = usePlayerStore(state => state.isLooping)
  const toggleLoop = usePlayerStore(state => state.toggleLoop)
  const isReady = usePlayerStore(state => state.isReady)
  const sections = usePlayerStore(state => state.currentSongSections)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const beatsUntilJump = usePlayerStore(state => state.beatsUntilJump)
  const verrouille = usePlayerStore(state => state.programmeVerrouille)
  const basculerVerrou = usePlayerStore(state => state.basculerVerrouProgramme)

  const { pastilles, courante, precedente, suivante, peutReculer, peutAvancer } = useSectionNav()

  const currentSection = courante?.section ?? null
  // La section en file se cherche dans le chant entier : on peut l'avoir
  // demandée hors du programme, et il faut quand même l'annoncer.
  const queuedSection = sections.find(s => s.id === queuedSectionId) ?? null
  // Un chant hors programme n'a rien à verrouiller : toutes ses sections sont
  // jouables, et le cadenas ne voudrait rien dire.
  const sousProgramme = pastilles.some(p => p.etapeId !== null)

  const handleLoop = useCallback(() => {
    if (!currentSection) return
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
        precedente()
      }
      // ] or Shift+Right: Next section
      else if (e.key === ']' || (e.shiftKey && e.key === 'ArrowRight')) {
        e.preventDefault()
        suivante()
      }
      // L: Toggle loop
      else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault()
        handleLoop()
      }
    }

    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [precedente, suivante, handleLoop])

  if (!isReady || pastilles.length === 0) {
    return null
  }

  return (
    <div className="flex items-center gap-1">
      {/* Previous Section */}
      <button
        onClick={precedente}
        disabled={!peutReculer}
        aria-label="Previous Section"
        className={BOUTON}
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
        onClick={suivante}
        disabled={!peutAvancer}
        aria-label="Next Section"
        className={BOUTON}
        title="Next Section (])"
      >
        <SkipForward className="w-3 h-3" />
      </button>

      {/* Verrou du déroulé */}
      {sousProgramme && (
        <button
          onClick={basculerVerrou}
          aria-label={verrouille ? 'Déverrouiller le déroulé' : 'Verrouiller le déroulé'}
          aria-pressed={verrouille}
          className={`ml-1 h-6 w-6 rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING} ${
            verrouille
              ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
              : 'bg-[#3a3a3a] text-[#fbbf24] hover:bg-[#4a4a4a]'
          }`}
          title={
            verrouille
              ? 'Déroulé verrouillé — le culte suit son ordre ; cliquer pour éditer'
              : 'Déroulé déverrouillé — un clic peut sortir de l’ordre programmé'
          }
        >
          {verrouille ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
        </button>
      )}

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
