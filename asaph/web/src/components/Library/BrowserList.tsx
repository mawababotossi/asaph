import { ChevronDown, ChevronUp } from "lucide-react"
import type { Song, ImportJob } from "../../types"
import { formatDuration } from "../../utils/format"

type SortField = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'created_at'
type SortDirection = 'asc' | 'desc'

interface BrowserListProps {
  songs: Song[]
  activeJobs: Record<string, ImportJob>
  selectedSongId: string | null
  onSelectSong: (song: Song) => void
  onLoadSong: (song: Song) => void
  sortField: SortField
  sortDirection: SortDirection
  onSort: (field: SortField) => void
}

export function BrowserList({
  songs,
  activeJobs,
  selectedSongId,
  onSelectSong,
  onLoadSong,
  sortField,
  sortDirection,
  onSort
}: BrowserListProps) {
  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null
    return sortDirection === 'asc' ? (
      <ChevronUp className="w-2.5 h-2.5" />
    ) : (
      <ChevronDown className="w-2.5 h-2.5" />
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Column Headers */}
      <div className="h-6 bg-[#2a2a2a] border-b border-[#404040] flex items-center px-2 text-[9px] font-medium text-[#9ca3af] uppercase tracking-wider shrink-0">
        <button
          onClick={() => onSort('title')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors flex-1 min-w-0"
        >
          Titre {renderSortIcon('title')}
        </button>
        <button
          onClick={() => onSort('artist')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-32"
        >
          Artiste {renderSortIcon('artist')}
        </button>
        <button
          onClick={() => onSort('bpm')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-14 justify-end"
        >
          BPM {renderSortIcon('bpm')}
        </button>
        <button
          onClick={() => onSort('key')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-12 justify-end"
        >
          Key {renderSortIcon('key')}
        </button>
        <button
          onClick={() => onSort('duration')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-16 justify-end"
        >
          Durée {renderSortIcon('duration')}
        </button>
        <button
          onClick={() => onSort('created_at')}
          className="flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-20 justify-end"
        >
          Date {renderSortIcon('created_at')}
        </button>
        <div className="w-16" /> {/* Status column */}
      </div>

      {/* Song Rows */}
      <div className="flex-1 overflow-y-auto">
        {songs.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <p className="text-[10px] text-[#6b7280]">Aucun chant</p>
          </div>
        ) : (
          songs.map((song) => {
            const job = Object.values(activeJobs).find(j => j.song_id === song.id)
            const isSelected = selectedSongId === song.id
            const isReady = song.status === 'ready'
            const isProcessing = ['importing', 'separating', 'analyzing'].includes(song.status)
            const isError = song.status === 'error' || job?.status === 'error'
            const progressPercent = job?.progress ? Math.round(job.progress * 100) : 0

            return (
              <div
                key={song.id}
                onClick={() => onSelectSong(song)}
                onDoubleClick={() => isReady && onLoadSong(song)}
                className={`h-7 flex items-center px-2 text-[10px] border-b border-[#2d2d2d] cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[#3a3a3a] text-[#d1d5db]'
                    : 'text-[#9ca3af] hover:bg-[#2d2d2d]'
                } ${!isReady ? 'opacity-60' : ''}`}
              >
                {/* Title */}
                <div className="flex-1 min-w-0 truncate font-medium">
                  {song.title}
                </div>

                {/* Artist */}
                <div className="w-32 truncate text-[#6b7280]">
                  {song.artist || '—'}
                </div>

                {/* BPM */}
                <div className="w-14 text-right font-mono">
                  {song.bpm ? Math.round(song.bpm) : '—'}
                </div>

                {/* Key */}
                <div className="w-12 text-right font-mono">
                  {song.key || '—'}
                </div>

                {/* Duration */}
                <div className="w-16 text-right font-mono text-[9px]">
                  {formatDuration(song.duration)}
                </div>

                {/* Created */}
                <div className="w-20 text-right font-mono text-[9px] text-[#6b7280]">
                  {new Date(song.created_at).toLocaleDateString('fr-FR', {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit'
                  })}
                </div>

                {/* Status */}
                <div className="w-16 flex items-center justify-end">
                  {isProcessing ? (
                    <div className="flex items-center gap-1">
                      <div className="w-12 h-1 bg-[#3a3a3a] rounded-sm overflow-hidden">
                        <div
                          className="h-1 bg-[#d946ef] transition-all"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    </div>
                  ) : isError ? (
                    <span className="text-[#ff6b35] text-[8px] uppercase font-medium">Error</span>
                  ) : isReady ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                  ) : null}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
