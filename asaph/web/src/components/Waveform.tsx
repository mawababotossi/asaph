import { useEffect, useRef } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { usePlayerStore } from '../store/playerStore'
import type { StemName } from '../types'
import { SectionTimeline } from './SectionTimeline'

const STEM_COLORS: Record<StemName, { wave: string; progress: string }> = {
  vocals:  { wave: 'rgba(99, 179, 237, 0.5)',  progress: '#63b3ed' },
  drums:   { wave: 'rgba(237, 137, 54, 0.5)',  progress: '#ed8936' },
  bass:    { wave: 'rgba(72, 187, 120, 0.5)',   progress: '#48bb78' },
  guitar:  { wave: 'rgba(237, 100, 166, 0.5)',  progress: '#ed64a6' },
  piano:   { wave: 'rgba(159, 122, 234, 0.5)',  progress: '#9f7aea' },
  other:   { wave: 'rgba(236, 201, 75, 0.5)',   progress: '#ecc94b' },
}

const STEM_LABELS: Record<StemName, string> = {
  vocals: 'VOX',
  drums: 'DRM',
  bass: 'BSS',
  guitar: 'GTR',
  piano: 'PNO',
  other: 'OTH',
}

function SectionLabelsStrip() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const duration = usePlayerStore(state => state.duration)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const queueSection = usePlayerStore(state => state.queueSection)

  if (duration === 0 || sections.length === 0) return null

  return (
    <div className="relative h-4 ml-10 border-b border-white/[0.03]">
      {sections.map((m) => {
        const leftPercent = (m.start / duration) * 100
        const widthPercent = ((m.end - m.start) / duration) * 100
        const isActive = m.id === activeSectionId
        const isSelected = m.id === selectedSectionId
        const isQueued = m.id === queuedSectionId
        return (
          <div
            key={m.id}
            className={`absolute top-0 bottom-0 flex items-center px-1 cursor-pointer transition-colors ${
              isQueued ? 'bg-emerald-500/15' : isSelected ? 'bg-white/8' : isActive ? 'bg-white/5' : 'hover:bg-white/[0.03]'
            }`}
            style={{ left: `${leftPercent}%`, width: `${widthPercent}%` }}
            onClick={() => queueSection(m.id)}
          >
            <span className="text-[9px] font-bold text-white/80 uppercase truncate">
              {isQueued ? `▸ ${m.label}` : m.label}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** Colored semi-transparent regions drawn above the stems waveforms (WYSIWYG). */
function SectionRegions() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const duration = usePlayerStore(state => state.duration)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const queueSection = usePlayerStore(state => state.queueSection)

  if (duration <= 0) return null

  return (
    <div className="absolute inset-0 ml-10 pointer-events-none z-[1]">
      {sections.map(s => {
        const left = (s.start / duration) * 100
        const width = ((s.end - s.start) / duration) * 100
        const color = s.color || '#6b46c1'
        const isSelected = s.id === selectedSectionId
        const isActive = s.id === activeSectionId
        const isQueued = s.id === queuedSectionId
        return (
          <div
            key={s.id}
            className={`absolute top-0 bottom-0 pointer-events-auto cursor-pointer transition-all ${
              isQueued ? 'ring-1 ring-emerald-400/50 ring-dashed' : isSelected ? 'ring-1 ring-white/30' : isActive ? 'ring-1 ring-white/15' : ''
            }`}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              backgroundColor: isQueued ? color + '18' : color + '0a',
              borderLeft: `1px solid ${color}40`,
              borderRight: `1px solid ${color}40`,
            }}
            onClick={(e) => {
              e.stopPropagation()
              queueSection(s.id)
            }}
          />
        )
      })}
    </div>
  )
}

/** Overlay showing the active loop region. */
function LoopRegion() {
  const isLooping = usePlayerStore(state => state.isLooping)
  const loopCount = usePlayerStore(state => state.loopCount)
  const duration = usePlayerStore(state => state.duration)
  const sections = usePlayerStore(state => state.currentSongSections)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)

  if (!isLooping || duration <= 0) return null
  const section = sections.find(s => s.id === activeSectionId)
  if (!section) return null

  const left = (section.start / duration) * 100
  const width = ((section.end - section.start) / duration) * 100

  return (
    <>
      <div
        className="absolute top-0 bottom-0 ml-10 pointer-events-none z-[2]"
        style={{
          left: `${left}%`,
          width: `${width}%`,
          backgroundColor: 'rgba(16, 185, 129, 0.15)',
        }}
      />
      <div className="absolute top-1 right-3 z-[3] bg-emerald-500/90 text-black text-[10px] font-bold px-2 py-0.5 rounded shadow pointer-events-none">
        Loop {loopCount}/∞
      </div>
    </>
  )
}

function SingleStemWaveform({ stem, songId }: { stem: StemName; songId: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)

  // Use state individually to avoid `currentTime` causing 60fps re-renders
  const duration = usePlayerStore(state => state.duration)
  const seek = usePlayerStore(state => state.seek)
  const isMuted = usePlayerStore(state => state.stems[stem].muted)
  const isSolo = usePlayerStore(state => state.stems[stem].solo)
  const anySolo = usePlayerStore(state => Object.values(state.stems).some(s => s.solo))

  const colors = STEM_COLORS[stem]
  const isAudible = isSolo || (!isMuted && !anySolo)

  useEffect(() => {
    if (!containerRef.current) return

    if (wsRef.current) {
      wsRef.current.destroy()
      wsRef.current = null
    }

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: colors.wave,
      progressColor: colors.progress,
      cursorColor: 'rgba(255,255,255,0.8)',
      cursorWidth: 2,
      barWidth: 1,
      barGap: 1,
      barRadius: 0,
      height: 48,
      normalize: true,
      interact: true,
      hideScrollbar: true,
      fillParent: true,
    })

    // Fetch precomputed peaks instead of the whole file
    fetch(`/api/songs/${songId}/stems/${stem}.json`)
      .then(r => r.json())
      .then((peaks: number[]) => {
        if (!wsRef.current) return
        // Use a tiny silent data URI instead of an empty blob to avoid ERR_REQUEST_RANGE_NOT_SATISFIABLE
        const silentUrl = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='
        ws.load(silentUrl, [peaks], duration > 0 ? duration : 300)
      })
      .catch(console.error)

    ws.on('interaction', (progress: number) => {
      seek(progress * duration)
    })

    ws.setVolume(0)
    wsRef.current = ws

    return () => { ws.destroy() }
  }, [songId, stem, colors, duration, seek])

  useEffect(() => {
    // Manually subscribe to playerStore to update WaveSurfer
    // This avoids triggering a React render 60 times a second on this heavy component.
    const unsub = usePlayerStore.subscribe(
      (state) => {
        const ws = wsRef.current
        const d = state.duration
        if (ws && d > 0) {
          const progress = state.currentTime / d
          if (progress >= 0 && progress <= 1) {
            ws.seekTo(progress)
          }
        }
      }
    )
    return unsub
  }, [])

  return (
    <div className={`flex items-center gap-0 transition-opacity duration-200 relative ${isAudible ? 'opacity-100' : 'opacity-25'}`}>
      <div className="w-10 shrink-0 text-[10px] font-mono font-bold text-center z-10" style={{ color: colors.progress }}>
        {STEM_LABELS[stem]}
      </div>
      <div
        ref={containerRef}
        className="flex-1 bg-white/[0.02] border-b border-white/5 cursor-pointer overflow-hidden z-0"
      />
    </div>
  )
}

function TrackSelector() {
  const stems = usePlayerStore(state => state.stems)
  const toggleMute = usePlayerStore(state => state.toggleMute)

  const activeStemKeysUnsorted = (Object.keys(stems) as StemName[]).filter(k => stems[k].player !== null)
  const activeStemKeys = [
    ...activeStemKeysUnsorted.filter(k => k !== 'vocals'),
    ...activeStemKeysUnsorted.filter(k => k === 'vocals')
  ]

  return (
    <div className="flex items-center justify-between px-3 py-1 bg-[#111122] border-b border-white/5">
      <div className="flex items-center gap-1 overflow-x-auto">
        <span className="text-[10px] text-[#555577] font-bold uppercase mr-2 tracking-widest px-1">Tracks</span>
        {activeStemKeys.map(stem => {
          const color = STEM_COLORS[stem].progress
          const isMuted = stems[stem].muted
          return (
            <button
              key={stem}
              onClick={() => toggleMute(stem)}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide transition-all shrink-0 ${
                isMuted
                  ? 'bg-white/5 text-[#444466] opacity-50'
                  : 'bg-white/[0.07] text-[#ccccdd] hover:bg-white/10'
              }`}
            >
              <div
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-opacity ${isMuted ? 'opacity-30' : ''}`}
                style={{ backgroundColor: color }}
              />
              {STEM_LABELS[stem]}
            </button>
          )
        })}
      </div>
      
      {/* Prime has a "DONE" or layout button here usually, throwing a placeholder */}
      <button className="text-[10px] bg-white/10 text-white/50 px-2 py-1 rounded font-bold hover:bg-white/20">
        LAYOUT
      </button>
    </div>
  )
}

export function MultiTrackWaveform() {
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const stems = usePlayerStore(state => state.stems)

  const activeStemKeysUnsorted = (Object.keys(stems) as StemName[]).filter(k => stems[k].player !== null)
  const activeStemKeys = [
    ...activeStemKeysUnsorted.filter(k => k !== 'vocals'),
    ...activeStemKeysUnsorted.filter(k => k === 'vocals')
  ]

  if (!currentSongId || activeStemKeys.length === 0) return null

  return (
    <div className="flex flex-col bg-[#0d0d1a] border-b border-white/5 h-full overflow-hidden">
      <TrackSelector />

      {/* Labels strip (simplified, above timeline) */}
      <SectionLabelsStrip />

      {/* WYSIWYG section timeline editor */}
      <SectionTimeline />

      <div className="flex-1 overflow-y-auto relative py-2 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
         <div className="flex flex-col gap-[1px] relative z-0">
           {activeStemKeys.map(stem => (
             <SingleStemWaveform key={stem} stem={stem} songId={currentSongId} />
           ))}
         </div>

         {/* Section regions overlay + loop visualization */}
         <SectionRegions />
         <LoopRegion />
      </div>
    </div>
  )
}
