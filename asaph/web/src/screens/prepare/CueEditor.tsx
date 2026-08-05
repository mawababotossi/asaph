import { useState } from 'react'
import { usePlayerStore } from '../../store/playerStore'
import type { CueType } from '../../types'
import { Plus, Trash2, ChevronDown, ChevronUp } from 'lucide-react'

const CUE_TYPES: { value: CueType; label: string }[] = [
  { value: 'key_change', label: 'Modulation' },
  { value: 'dynamic_change', label: 'Dynamique' },
  { value: 'solo_warning', label: 'Solo' },
  { value: 'drum_break', label: 'Break' },
  { value: 'custom', label: 'Custom' },
]

const COLOR_PRESETS = ['#FF6B6B', '#4ECDC4', '#FFE66D', '#A78BFA', '#F472B6', '#34D399']

export function CueEditor() {
  const cues = usePlayerStore(state => state.currentSongCues)
  const currentTime = usePlayerStore(state => state.currentTime)
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const addCue = usePlayerStore(state => state.addCue)
  const updateCue = usePlayerStore(state => state.updateCue)
  const deleteCue = usePlayerStore(state => state.deleteCue)
  const seek = usePlayerStore(state => state.seek)

  const [isOpen, setIsOpen] = useState(false)

  if (!currentSongId) return null

  const handleAdd = () => {
    addCue({
      timestamp: Number(currentTime.toFixed(2)),
      type: 'custom',
      message: '',
      countdown_seconds: 4,
      visual_color: '#FF6B6B',
    })
  }

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = Math.floor(s % 60)
    return `${m}:${sec.toString().padStart(2, '0')}`
  }

  return (
    <div className="border-t border-white/5">
      <button
        className="w-full flex items-center justify-between px-4 py-2 text-xs text-white/50 hover:text-white/70 hover:bg-white/[0.02] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span>Cues additionnels ({cues.length})</span>
        {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {isOpen && (
        <div className="px-4 pb-3 space-y-2">
          <button
            className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded-sm"
            onClick={handleAdd}
          >
            <Plus size={12} />
            Ajouter au {formatTime(currentTime)}
          </button>

          {cues.length === 0 && (
            <p className="text-xs text-white/40 bg-white/[0.02] border border-dashed border-white/10 rounded-md px-3 py-2 text-center">
              Aucun cue pour ce chant — utilisez « Ajouter » ci-dessus pour en placer un à l'instant courant.
            </p>
          )}

          {cues.map(cue => (
            <div key={cue.id} className="flex items-start gap-2 bg-white/[0.02] rounded-md p-2">
              {/* Color dot */}
              <div className="flex flex-col gap-1 pt-1">
                {COLOR_PRESETS.map(c => (
                  <button
                    key={c}
                    className={`w-3 h-3 rounded-full border ${cue.visual_color === c ? 'border-white/60 scale-110' : 'border-white/10'}`}
                    style={{ backgroundColor: c }}
                    onClick={() => updateCue(cue.id, { visual_color: c })}
                  />
                ))}
              </div>

              <div className="flex-1 space-y-1.5 min-w-0">
                {/* Timestamp + type row */}
                <div className="flex items-center gap-2">
                  <button
                    className="text-xs font-mono text-white/60 hover:text-white/90 bg-white/5 px-1.5 py-0.5 rounded"
                    onClick={() => seek(cue.timestamp)}
                    title="Aller au cue"
                  >
                    {formatTime(cue.timestamp)}
                  </button>
                  <select
                    className="text-xs bg-white/5 border border-white/10 rounded px-1 py-0.5 text-white/70"
                    value={cue.type}
                    onChange={e => updateCue(cue.id, { type: e.target.value as CueType })}
                  >
                    {CUE_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                  <select
                    className="text-xs bg-white/5 border border-white/10 rounded px-1 py-0.5 text-white/70 w-14"
                    value={cue.countdown_seconds}
                    onChange={e => updateCue(cue.id, { countdown_seconds: Number(e.target.value) })}
                  >
                    {[2, 3, 4, 6, 8].map(n => (
                      <option key={n} value={n}>{n}s</option>
                    ))}
                  </select>
                </div>

                {/* Message */}
                <input
                  className="w-full text-xs bg-white/5 border border-white/10 rounded px-2 py-1 text-white/80 placeholder-white/20"
                  placeholder="Message (ex: Modulation en Mi)"
                  value={cue.message}
                  onChange={e => updateCue(cue.id, { message: e.target.value })}
                />
              </div>

              <button
                className="text-white/20 hover:text-red-400 p-1 transition-colors"
                onClick={() => deleteCue(cue.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
