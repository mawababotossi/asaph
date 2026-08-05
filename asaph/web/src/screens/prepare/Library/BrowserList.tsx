import { ChevronDown, ChevronUp, Search, Upload, X } from "lucide-react"
import type { Song, ImportJob } from "../../../types"
import { formatDuration, songStatusLabel } from "../../../utils/format"

type SortField = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'created_at'
type SortDirection = 'asc' | 'desc'

interface BrowserListProps {
  songs: Song[]
  /** Nombre total de chants avant filtrage : distingue bibliothèque vide et recherche sans résultat. */
  totalSongsCount: number
  searchQuery: string
  onClearSearch: () => void
  activeJobs: Record<string, ImportJob>
  selectedSongId: string | null
  onSelectSong: (song: Song) => void
  onLoadSong: (song: Song) => void
  onImport: () => void
  canImport: boolean
  sortField: SortField
  sortDirection: SortDirection
  onSort: (field: SortField) => void
}

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

export function BrowserList({
  songs,
  totalSongsCount,
  searchQuery,
  onClearSearch,
  activeJobs,
  selectedSongId,
  onSelectSong,
  onLoadSong,
  onImport,
  canImport,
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
      <div className="h-6 bg-[#2a2a2a] border-b border-[#404040] flex items-center px-2 text-xs font-medium text-[#9ca3af] uppercase tracking-wider shrink-0">
        <button
          onClick={() => onSort('title')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors flex-1 min-w-0 rounded-sm ${FOCUS_RING}`}
        >
          Titre {renderSortIcon('title')}
        </button>
        <button
          onClick={() => onSort('artist')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-32 rounded-sm ${FOCUS_RING}`}
        >
          Artiste {renderSortIcon('artist')}
        </button>
        <button
          onClick={() => onSort('bpm')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-14 justify-end rounded-sm ${FOCUS_RING}`}
        >
          BPM {renderSortIcon('bpm')}
        </button>
        <button
          onClick={() => onSort('key')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-12 justify-end rounded-sm ${FOCUS_RING}`}
        >
          Key {renderSortIcon('key')}
        </button>
        <button
          onClick={() => onSort('duration')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-16 justify-end rounded-sm ${FOCUS_RING}`}
        >
          Durée {renderSortIcon('duration')}
        </button>
        <button
          onClick={() => onSort('created_at')}
          className={`flex items-center gap-1 hover:text-[#d1d5db] transition-colors w-20 justify-end rounded-sm ${FOCUS_RING}`}
        >
          Date {renderSortIcon('created_at')}
        </button>
        <div className="w-24" /> {/* Status column */}
      </div>

      {/* Song Rows */}
      <div className="flex-1 overflow-y-auto">
        {songs.length === 0 ? (
          totalSongsCount === 0 ? (
            <EmptyLibrary onImport={onImport} canImport={canImport} />
          ) : (
            <EmptySearchResult query={searchQuery} onClear={onClearSearch} />
          )
        ) : (
          songs.map((song) => {
            const job = Object.values(activeJobs).find(j => j.song_id === song.id)
            const isSelected = selectedSongId === song.id
            const isReady = song.status === 'ready'
            const isProcessing = ['importing', 'separating', 'analyzing'].includes(song.status)
            const isError = song.status === 'error' || job?.status === 'error'
            const progressPercent = job?.progress ? Math.round(job.progress * 100) : 0
            const errorMessage = job?.error || song.error || 'Erreur inconnue'

            return (
              <div
                key={song.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectSong(song)}
                onDoubleClick={() => isReady && onLoadSong(song)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onSelectSong(song)
                  } else if (e.key === ' ') {
                    e.preventDefault()
                    if (isReady) onLoadSong(song)
                  }
                }}
                className={`h-7 flex items-center px-2 text-sm border-b border-[#2d2d2d] cursor-pointer transition-colors ${FOCUS_RING} focus-visible:ring-inset ${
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
                <div className="w-16 text-right font-mono text-xs">
                  {formatDuration(song.duration)}
                </div>

                {/* Created */}
                <div className="w-20 text-right font-mono text-xs text-[#6b7280]">
                  {new Date(song.created_at).toLocaleDateString('fr-FR', {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit'
                  })}
                </div>

                {/* Status */}
                <div className="w-24 flex flex-col items-end justify-center gap-0.5">
                  {isProcessing ? (
                    <>
                      <span className="text-[9px] text-[#d946ef] font-medium uppercase tracking-wide leading-none">
                        {songStatusLabel(song.status)} {progressPercent}%
                      </span>
                      <div className="w-16 h-1 bg-[#3a3a3a] rounded-sm overflow-hidden">
                        <div
                          className="h-1 bg-[#d946ef] transition-all"
                          style={{ width: `${Math.max(4, progressPercent)}%` }}
                        />
                      </div>
                    </>
                  ) : isError ? (
                    <span
                      className="text-[#ff6b35] text-xs uppercase font-medium cursor-help"
                      title={errorMessage}
                    >
                      Erreur
                    </span>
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

/** Premier lancement : rien n'a encore été importé. */
function EmptyLibrary({ onImport, canImport }: { onImport: () => void; canImport: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center px-6 gap-3">
      <div className="h-12 w-12 rounded-sm bg-[#2a2a2a] border border-[#404040] flex items-center justify-center">
        <Upload className="w-5 h-5 text-[#6b7280]" />
      </div>
      <div>
        <p className="text-sm font-medium text-[#d1d5db]">Votre bibliothèque est vide</p>
        <p className="text-xs text-[#6b7280] mt-1 max-w-xs">
          Importez un fichier audio pour créer vos premières pistes séparées.
        </p>
      </div>
      <button
        onClick={onImport}
        disabled={!canImport}
        title={canImport ? undefined : "Le moteur de séparation n'est pas installé"}
        className={`h-7 px-3 bg-[#d946ef] hover:bg-[#c026d3] disabled:bg-[#3a3a3a] disabled:text-[#6b7280] disabled:cursor-not-allowed text-white text-sm font-medium rounded-sm transition-colors flex items-center gap-1.5 ${FOCUS_RING}`}
      >
        <Upload className="w-3 h-3" />
        Importer un chant
      </button>
    </div>
  )
}

/** Il y a des chants, mais la recherche en cours n'en trouve aucun. */
function EmptySearchResult({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center px-6 gap-3">
      <div className="h-12 w-12 rounded-sm bg-[#2a2a2a] border border-[#404040] flex items-center justify-center">
        <Search className="w-5 h-5 text-[#6b7280]" />
      </div>
      <div>
        <p className="text-sm font-medium text-[#d1d5db]">Aucun résultat pour « {query} »</p>
        <p className="text-xs text-[#6b7280] mt-1">Essayez un autre titre, artiste ou tonalité.</p>
      </div>
      <button
        onClick={onClear}
        className={`h-7 px-3 bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#d1d5db] text-sm font-medium rounded-sm transition-colors flex items-center gap-1.5 ${FOCUS_RING}`}
      >
        <X className="w-3 h-3" />
        Effacer la recherche
      </button>
    </div>
  )
}
