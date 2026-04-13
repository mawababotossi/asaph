import { Trash2, Download, Music } from "lucide-react"
import type { Song, ImportJob } from "../../types"

interface SongCardProps {
  song: Song;
  job?: ImportJob;
  onLoad: (song: Song) => void;
  onDelete: (songId: string) => void;
  onExport: (songId: string) => void;
}

export function SongCard({ song, job, onLoad, onDelete, onExport }: SongCardProps) {
  const isReady = song.status === 'ready'
  const isError = song.status === 'error' || job?.status === 'error'
  const isProcessing = ['importing', 'separating', 'analyzing'].includes(song.status) || job?.status === 'processing'

  const progressPercent = job?.progress ? Math.round(job.progress * 100) : 0

  return (
    <div
      className={`group relative bg-[#2a2a2a] border border-[#404040] rounded-sm p-3 hover:border-[#4a4a4a] transition-colors overflow-hidden flex flex-col h-full ${isReady ? 'cursor-pointer' : ''}`}
      onClick={() => isReady && onLoad(song)}
    >
      {/* Header with title and actions */}
      <div className="flex justify-between items-start mb-3">
        <div className="flex-1 min-w-0 mr-2">
          <h3 className="text-xs font-medium text-[#d1d5db] group-hover:text-[#d946ef] transition-colors line-clamp-1">
            {song.title}
          </h3>
          <p className="text-[10px] text-[#9ca3af] line-clamp-1 mt-0.5">
            {song.artist || 'Artiste inconnu'}
          </p>
        </div>
        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          {isReady && (
            <button
              className="h-6 w-6 flex items-center justify-center text-[#9ca3af] hover:text-[#d1d5db] hover:bg-[#3a3a3a] rounded-sm transition-colors"
              onClick={(e) => { e.stopPropagation(); onExport(song.id); }}
              title="Exporter le chant (.zip)"
            >
              <Download className="w-3 h-3" />
            </button>
          )}
          <button
            className="h-6 w-6 flex items-center justify-center text-[#9ca3af] hover:text-[#ff6b35] hover:bg-[#3a3a3a] rounded-sm transition-colors"
            onClick={(e) => { e.stopPropagation(); onDelete(song.id); }}
            title="Supprimer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Metadata and status */}
      <div className="mt-auto space-y-2">
        <div className="text-[10px] text-[#9ca3af] flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 bg-[#3a3a3a] px-2 py-1 rounded-sm">
            <Music className="w-2.5 h-2.5 text-[#d946ef]" />
            {song.bpm ? `${Math.round(song.bpm)}` : '--'}
          </span>
          <span className="flex items-center gap-1 bg-[#3a3a3a] px-2 py-1 rounded-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]"></span>
            {song.key || '--'}
          </span>
        </div>

        {!isReady && (
          isProcessing ? (
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-[#d946ef] capitalize bg-[#d946ef]/10 px-1.5 py-0.5 rounded-sm text-[9px] uppercase tracking-wider font-medium">
                  {song.status}
                </span>
                <span className="text-[#9ca3af] text-[9px] font-mono">{progressPercent}%</span>
              </div>
              <div className="w-full bg-[#3a3a3a] rounded-sm h-1 overflow-hidden border border-[#404040]">
                <div
                  className="bg-[#d946ef] h-1 transition-all duration-300"
                  style={{ width: `${Math.max(2, progressPercent)}%` }}
                />
              </div>
            </div>
          ) : isError ? (
            <div className="w-full bg-[#ff6b35]/10 border border-[#ff6b35]/30 text-[#ff6b35] rounded-sm p-1.5 text-[9px] font-medium text-center">
              {job?.error || song.error || "Erreur"}
            </div>
          ) : (
            <div className="w-full bg-[#3a3a3a] text-[#6b7280] rounded-sm p-1.5 text-[9px] text-center">
              État inconnu
            </div>
          )
        )}
      </div>
    </div>
  )
}
