import { useState, useEffect, useRef } from 'react'
import { usePlayerStore } from '../../store/playerStore'
import { Trash2, Plus, RefreshCw, X } from 'lucide-react'
import type { SongSection } from '../../types'

const SECTION_TYPES = ['auto', 'manual', 'intro', 'verse', 'chorus', 'bridge', 'outro']

// Même anneau que les champs du panneau (focus:ring-emerald-500 sur les inputs).
const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"

export function SectionEditor({ onClose }: { onClose: () => void }) {
  const sections = usePlayerStore(state => state.currentSongSections)
  const addSection = usePlayerStore(state => state.addSection)
  const updateSection = usePlayerStore(state => state.updateSection)
  const deleteSection = usePlayerStore(state => state.deleteSection)
  const redetectSections = usePlayerStore(state => state.redetectSections)
  const currentTime = usePlayerStore(state => state.currentTime)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const setSelectedSection = usePlayerStore(state => state.setSelectedSection)

  const [isRedetecting, setIsRedetecting] = useState(false)
  const refs = useRef<Record<string, HTMLDivElement | null>>({})

  // Auto-scroll to selected section
  useEffect(() => {
    if (selectedSectionId && refs.current[selectedSectionId]) {
      refs.current[selectedSectionId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [selectedSectionId])

  const handleAdd = async () => {
    const newLabel = `Section ${String.fromCharCode(65 + sections.length)}`
    await addSection({
      label: newLabel,
      start: Number(currentTime.toFixed(1)),
      end: Number((currentTime + 10).toFixed(1)),
      type: 'manual',
      color: ''
    })
  }

  const handleUpdate = <K extends keyof SongSection>(
    id: string,
    field: K,
    value: SongSection[K],
  ) => {
    updateSection(id, { [field]: value })
  }

  const handleRedetect = async () => {
    if (confirm("Attention : cela va remplacer toutes les sections modifiées par une détection automatique. Continuer ?")) {
      setIsRedetecting(true)
      await redetectSections()
      setIsRedetecting(false)
    }
  }

  return (
    <div className="fixed right-0 top-14 bottom-0 w-80 bg-[#111122] border-l border-white/5 shadow-2xl z-50 flex flex-col pt-0 text-left">
      <div className="flex items-center justify-between p-3 border-b border-white/5 bg-[#1a1a2e]">
        <h3 className="text-white/90 text-sm font-bold uppercase tracking-wider">Éditeur de Sections</h3>
        <button onClick={onClose} aria-label="Fermer" className={`text-[#8b8baa] hover:text-white transition-colors rounded ${FOCUS_RING}`}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2 relative border-b border-white/5">
        {isRedetecting && (
           <div className="absolute inset-0 bg-[#111122]/80 z-10 flex items-center justify-center">
             <RefreshCw className="h-6 w-6 text-emerald-500 animate-spin" />
           </div>
        )}
        
        {sections.map((s) => {
          const isSelected = s.id === selectedSectionId
          return (
          <div
            key={s.id}
            ref={el => { refs.current[s.id] = el }}
            onClick={() => setSelectedSection(s.id)}
            tabIndex={0}
            onKeyDown={(e) => {
              // Uniquement sur la carte elle-même : les inputs enfants gardent
              // Entrée/Espace pour la saisie.
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setSelectedSection(s.id)
              }
            }}
            className={`bg-[#1a1a2e] rounded p-2 flex flex-col gap-2 border transition-all cursor-pointer ${FOCUS_RING} ${
              isSelected ? 'border-emerald-500/60 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]' : 'border-white/5'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                value={s.label}
                onChange={e => handleUpdate(s.id, 'label', e.target.value)}
                className="bg-black/20 text-white text-xs font-bold px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500 flex-1"
              />
              <input
                type="color"
                value={s.color || '#6b46c1'}
                onChange={e => handleUpdate(s.id, 'color', e.target.value)}
                title="Couleur de la section"
                aria-label="Couleur de la section"
                className={`w-7 h-7 rounded cursor-pointer bg-transparent border border-white/10 ${FOCUS_RING}`}
              />
              <button
                onClick={() => deleteSection(s.id)}
                aria-label={`Supprimer la section ${s.label}`}
                className={`text-red-400 hover:bg-red-500/20 p-1 rounded transition-colors ${FOCUS_RING}`}
                title="Supprimer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex flex-col flex-1">
                <span className="text-[9px] text-[#666688] uppercase mb-0.5">Start (s)</span>
                <input
                  type="number"
                  step="0.1"
                  value={s.start}
                  onChange={e => handleUpdate(s.id, 'start', parseFloat(e.target.value) || 0)}
                  className="bg-[#2a2a4a] text-white text-[10px] font-mono px-1.5 py-1 rounded w-full border-none outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div className="flex flex-col flex-1">
                <span className="text-[9px] text-[#666688] uppercase mb-0.5">End (s)</span>
                <input
                  type="number"
                  step="0.1"
                  value={s.end}
                  onChange={e => handleUpdate(s.id, 'end', parseFloat(e.target.value) || 0)}
                  className="bg-[#2a2a4a] text-white text-[10px] font-mono px-1.5 py-1 rounded w-full border-none outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div className="flex flex-col flex-1">
                <span className="text-[9px] text-[#666688] uppercase mb-0.5">Type</span>
                <select
                  value={s.type || 'auto'}
                  onChange={e => handleUpdate(s.id, 'type', e.target.value)}
                  className="bg-[#2a2a4a] text-white text-[10px] uppercase font-bold px-1.5 py-1 rounded w-full border-none outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  {SECTION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>
          </div>
          )
        })}

        <button 
          onClick={handleAdd}
          className={`mt-2 flex items-center justify-center gap-1.5 bg-[#2a2a4a] hover:bg-[#333355] text-white/80 py-2 border border-dashed border-white/20 rounded text-xs transition-colors font-bold ${FOCUS_RING}`}
        >
          <Plus className="h-3 w-3" /> AJOUTER À T={currentTime.toFixed(1)}s
        </button>
      </div>

      <div className="p-3 bg-[#1a1a2e] flex flex-col gap-2 shrink-0">
         <button 
            onClick={handleRedetect}
            disabled={isRedetecting}
            className={`flex items-center justify-center gap-2 bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300 py-2 border border-indigo-500/30 rounded text-[10px] font-bold transition-colors w-full disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-indigo-600/20 ${FOCUS_RING}`}
         >
            <RefreshCw className={`h-3 w-3 ${isRedetecting ? 'animate-spin' : ''}`} />
            RE-DETECTER AUTO
         </button>
      </div>
    </div>
  )
}
