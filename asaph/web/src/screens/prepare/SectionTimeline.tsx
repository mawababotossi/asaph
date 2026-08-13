/**
 * La timeline des sections, en préparation.
 *
 * Quand un programme est en scène, elle continue de montrer **toutes** les
 * sections du chant : c'est l'outil d'édition, et on ne redécoupe pas ce qu'on
 * ne voit pas. Elle les hiérarchise, en revanche — les sections programmées
 * portent leur rang dans le déroulé, les autres s'estompent — et le verrou
 * décide de ce qu'un clic peut encore faire : rien sur une section hors
 * programme, une simple sélection sur une section programmée. Cette règle vit
 * dans `useSectionsDuChant`, que la forme d'onde partage : elle y échappait, et
 * le geste refusé ici restait possible trois centimètres plus bas.
 */

import { Repeat } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { usePlayerStore } from '../../store/playerStore'
import { useSectionsDuChant } from '../navigation'
import type { SongSection } from '../../types'

type DragState = {
  sectionId: string
  mode: 'move' | 'resize-start' | 'resize-end'
  startX: number
  origStart: number
  origEnd: number
} | null

const PALETTE = ['#319795', '#6B46C1', '#DD6B20', '#E53E3E', '#3182CE', '#059669']

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

function colorFor(section: SongSection): string {
  if (section.color) return section.color
  const charCode = (section.label.charCodeAt(section.label.length - 1) || 0)
  return PALETTE[charCode % PALETTE.length]
}

export function SectionTimeline() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const duration = usePlayerStore(state => state.duration)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const updateSection = usePlayerStore(state => state.updateSection)
  const addSection = usePlayerStore(state => state.addSection)
  const deleteSection = usePlayerStore(state => state.deleteSection)
  const cues = usePlayerStore(state => state.currentSongCues)
  const cuesEnabled = usePlayerStore(state => state.cuesEnabled)

  const { rangs, geste, toucher } = useSectionsDuChant()

  const trackRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState>(null)
  const [livePreview, setLivePreview] = useState<Record<string, { start: number; end: number }>>({})
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; sectionId: string } | null>(null)

  // Mouse handling for drag
  useEffect(() => {
    if (!drag) return
    const handleMove = (e: MouseEvent) => {
      if (!trackRef.current || duration <= 0) return
      const rect = trackRef.current.getBoundingClientRect()
      const deltaX = e.clientX - drag.startX
      const deltaSeconds = (deltaX / rect.width) * duration

      let newStart = drag.origStart
      let newEnd = drag.origEnd

      if (drag.mode === 'move') {
        newStart = drag.origStart + deltaSeconds
        newEnd = drag.origEnd + deltaSeconds
        const span = drag.origEnd - drag.origStart
        if (newStart < 0) { newStart = 0; newEnd = span }
        if (newEnd > duration) { newEnd = duration; newStart = duration - span }
      } else if (drag.mode === 'resize-start') {
        newStart = Math.max(0, Math.min(drag.origEnd - 0.5, drag.origStart + deltaSeconds))
      } else if (drag.mode === 'resize-end') {
        newEnd = Math.min(duration, Math.max(drag.origStart + 0.5, drag.origEnd + deltaSeconds))
      }

      setLivePreview(p => ({ ...p, [drag.sectionId]: { start: newStart, end: newEnd } }))
    }

    const handleUp = () => {
      const pv = livePreview[drag.sectionId]
      if (pv) {
        updateSection(drag.sectionId, {
          start: Number(pv.start.toFixed(2)),
          end: Number(pv.end.toFixed(2)),
        })
      }
      setLivePreview({})
      setDrag(null)
    }

    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    return () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }, [drag, duration, livePreview, updateSection])

  // Close context menu on any click
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [ctxMenu])

  if (duration <= 0) return null

  // Même règle que la grille de l'écran de scène : c'est le chant ouvert qui
  // décide. Un chant absent du programme se prépare en entier — le contraire
  // estomperait toutes ses sections sans en désigner aucune.
  const sousProgramme = rangs.size > 0

  const startDrag = (e: React.MouseEvent, section: SongSection, mode: DragState extends null ? never : 'move' | 'resize-start' | 'resize-end') => {
    e.stopPropagation()
    e.preventDefault()
    setDrag({
      sectionId: section.id,
      mode,
      startX: e.clientX,
      origStart: section.start,
      origEnd: section.end,
    })
  }

  const handleEmptyDoubleClick = (e: React.MouseEvent) => {
    if (!trackRef.current) return
    const rect = trackRef.current.getBoundingClientRect()
    const x = e.clientX - rect.left
    const clickedTime = (x / rect.width) * duration
    // Avoid creating a section on top of an existing one
    const inside = sections.some(s => clickedTime >= s.start && clickedTime < s.end)
    if (inside) return
    addSection({
      label: `Section ${String.fromCharCode(65 + sections.length)}`,
      start: Number(clickedTime.toFixed(2)),
      end: Number(Math.min(duration, clickedTime + 10).toFixed(2)),
      type: 'manual',
      color: '',
    })
  }

  const handleContextMenu = (e: React.MouseEvent, sectionId: string) => {
    e.preventDefault()
    e.stopPropagation()
    setCtxMenu({ x: e.clientX, y: e.clientY, sectionId })
  }

  return (
    <div className="relative ml-10 mr-0 select-none">
      <div
        ref={trackRef}
        className="relative h-6 bg-transparent border-y border-white/[0.03] rounded-sm overflow-hidden"
        onDoubleClick={handleEmptyDoubleClick}
      >
        {/* Visible empty zones with dashed borders */}
        <div className="absolute inset-0 border border-dashed border-white/[0.03] pointer-events-none" />

        {sections.map(s => {
          const pv = livePreview[s.id]
          const start = pv?.start ?? s.start
          const end = pv?.end ?? s.end
          const left = (start / duration) * 100
          const width = ((end - start) / duration) * 100
          const isSelected = s.id === selectedSectionId
          const isActive = s.id === activeSectionId
          const isQueued = s.id === queuedSectionId
          const color = colorFor(s)
          const programmee = rangs.get(s.id) ?? null
          const horsProgramme = sousProgramme && !programmee
          // Inerte : ni saut, ni glissement, ni menu. Le verrou ne se contente
          // pas de `pointer-events-none` — un clavier ou un test atteindraient
          // encore les gestionnaires.
          const inerte = geste(s.id) === 'inerte'

          return (
            <div
              key={s.id}
              role="button"
              aria-label={s.label}
              aria-disabled={inerte || undefined}
              tabIndex={inerte ? -1 : 0}
              onKeyDown={(e) => {
                if (inerte) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  toucher(s.id)
                }
              }}
              className={`absolute top-0 bottom-0 rounded-sm flex items-center transition-shadow ${FOCUS_RING} focus-visible:ring-inset ${
                inerte ? 'pointer-events-none' : 'cursor-grab'
              } ${
                isQueued ? 'ring-1 ring-emerald-400/50 z-20' : isSelected ? 'ring-1 ring-white/40 z-20' : isActive ? 'ring-1 ring-white/20 z-10' : 'z-0'
              }`}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                backgroundColor: color + '35',
                border: `1px solid ${color}50`,
                // Estompées, pas cachées : on ne redécoupe pas ce qu'on ne voit
                // pas, et c'est là qu'on va chercher la section à ajouter.
                opacity: horsProgramme ? 0.3 : 1,
              }}
              onMouseDown={(e) => {
                if (inerte) return
                startDrag(e, s, 'move')
              }}
              onClick={(e) => {
                e.stopPropagation()
                toucher(s.id)
              }}
              onContextMenu={(e) => {
                if (inerte) return
                handleContextMenu(e, s.id)
              }}
              title={
                inerte
                  ? `${s.label} — hors programme (déverrouiller pour l’éditer)`
                  : geste(s.id) === 'selectionner'
                    ? `${s.label} — déroulé verrouillé (sélection seule)`
                    : s.label
              }
            >
              {/* Resize handle — start */}
              <div
                className="absolute left-0 top-0 bottom-0 w-1 cursor-ew-resize bg-white/20 hover:bg-white/50"
                onMouseDown={(e) => {
                  if (inerte) return
                  startDrag(e, s, 'resize-start')
                }}
              />
              {/* Resize handle — end */}
              <div
                className="absolute right-0 top-0 bottom-0 w-1 cursor-ew-resize bg-white/20 hover:bg-white/50"
                onMouseDown={(e) => {
                  if (inerte) return
                  startDrag(e, s, 'resize-end')
                }}
              />
              {/* Le rang dans le déroulé — le même numéro que dans l'onglet
                  PROG. Deux rangs si la section est reprise. */}
              {programmee && (
                <span
                  className="ml-1 shrink-0 px-1 rounded-sm bg-black/45 text-[9px] font-mono font-bold text-emerald-300 flex items-center gap-0.5 pointer-events-none"
                  data-testid={`rang-${s.id}`}
                >
                  {programmee.rangs.join('·')}
                  {programmee.loop && <Repeat className="w-2 h-2" aria-label="Étape bouclée" />}
                </span>
              )}
              <span className="text-[10px] font-bold text-white drop-shadow pl-2 pr-1 truncate pointer-events-none">
                {s.label}
              </span>
            </div>
          )
        })}

        {/* Cue markers */}
        {cuesEnabled && cues.map(cue => {
          const left = (cue.timestamp / duration) * 100
          return (
            <div
              key={cue.id}
              className="absolute inset-y-0 z-30 flex items-center"
              style={{ left: `${left}%`, transform: 'translateX(-50%)' }}
              title={cue.message || cue.type}
            >
              {/* Vertical line */}
              <div
                className="w-0.5 h-full opacity-60"
                style={{ backgroundColor: cue.visual_color }}
              />
              {/* Triangle marker at bottom (pointing up) */}
              <div
                className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-l-transparent border-r-transparent drop-shadow-lg"
                style={{ borderTopColor: cue.visual_color }}
              />
            </div>
          )
        })}
      </div>

      {ctxMenu && (
        <div
          className="fixed z-[1000] bg-[#1a1a2e] border border-white/10 rounded shadow-xl py-1 text-xs min-w-[140px]"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className={`w-full text-left px-3 py-1.5 text-white/80 hover:bg-white/5 ${FOCUS_RING} focus-visible:ring-inset`}
            onClick={() => {
              const s = sections.find(s => s.id === ctxMenu.sectionId)
              if (!s) return
              const name = prompt('Nouveau nom :', s.label)
              if (name && name !== s.label) updateSection(s.id, { label: name })
              setCtxMenu(null)
            }}
          >
            Renommer
          </button>
          <button
            className={`w-full text-left px-3 py-1.5 text-white/80 hover:bg-white/5 ${FOCUS_RING} focus-visible:ring-inset`}
            onClick={() => {
              const s = sections.find(s => s.id === ctxMenu.sectionId)
              if (!s) return
              const type = prompt('Type (intro/verse/chorus/bridge/outro/manual) :', s.type || 'manual')
              if (type) updateSection(s.id, { type })
              setCtxMenu(null)
            }}
          >
            Changer le type
          </button>
          <div className="border-t border-white/5 my-1" />
          <button
            className={`w-full text-left px-3 py-1.5 text-red-400 hover:bg-red-500/10 ${FOCUS_RING} focus-visible:ring-inset`}
            onClick={() => {
              deleteSection(ctxMenu.sectionId)
              setCtxMenu(null)
            }}
          >
            Supprimer
          </button>
        </div>
      )}
    </div>
  )
}
