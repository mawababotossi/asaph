import { usePlayerStore } from '../../store/playerStore'

export function CueNotification() {
  const activeCueId = usePlayerStore(state => state.activeCueId)
  const upcomingSectionId = usePlayerStore(state => state.upcomingSectionId)
  const cues = usePlayerStore(state => state.currentSongCues)
  const sections = usePlayerStore(state => state.currentSongSections)
  const currentTime = usePlayerStore(state => state.currentTime)
  const cuesEnabled = usePlayerStore(state => state.cuesEnabled)

  // Don't show any countdown if cues are disabled
  if (!cuesEnabled) return null

  // Priority: manual cues first, then section transitions
  if (activeCueId) {
    const cue = cues.find(c => c.id === activeCueId)
    if (!cue) return null

    const remaining = Math.max(0, Math.ceil(cue.timestamp - currentTime))

    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-pulse">
        <div
          className="px-6 py-4 rounded-sm backdrop-blur-md border shadow-2xl text-center min-w-[200px]"
          style={{
            backgroundColor: `#2a2a2a`,
            borderColor: cue.visual_color,
            borderWidth: '2px',
            boxShadow: `0 0 30px ${cue.visual_color}60, inset 0 0 60px ${cue.visual_color}15`,
          }}
        >
          {cue.message && (
            <div className="text-[#d1d5db] font-bold text-lg mb-1">{cue.message}</div>
          )}
          <div
            className="text-5xl font-black tabular-nums"
            style={{ color: cue.visual_color }}
          >
            {remaining}
          </div>
          <div className="text-xs text-[#9ca3af] mt-1 uppercase tracking-wider font-mono">
            {cue.type.replace('_', ' ')}
          </div>
        </div>
      </div>
    )
  }

  // Section transition countdown
  if (upcomingSectionId) {
    const section = sections.find(s => s.id === upcomingSectionId)
    if (!section) return null

    const remaining = Math.max(0, Math.ceil(section.start - currentTime))
    const color = section.color || '#4ECDC4'

    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-pulse">
        <div
          className="px-6 py-4 rounded-sm backdrop-blur-md border shadow-2xl text-center min-w-[200px]"
          style={{
            backgroundColor: `#2a2a2a`,
            borderColor: color,
            borderWidth: '2px',
            boxShadow: `0 0 30px ${color}60, inset 0 0 60px ${color}15`,
          }}
        >
          <div className="text-[#d1d5db] font-bold text-lg mb-1">{section.label}</div>
          <div
            className="text-5xl font-black tabular-nums"
            style={{ color }}
          >
            {remaining}
          </div>
          <div className="text-xs text-[#9ca3af] mt-1 uppercase tracking-wider font-mono">
            Section
          </div>
        </div>
      </div>
    )
  }

  return null
}
