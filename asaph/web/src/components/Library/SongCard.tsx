import { Trash2, Download, Music } from "lucide-react"
import { Button } from "../ui/button"
import type { Song, ImportJob } from "../../types"

interface SongCardProps {
  song: Song;
  job?: ImportJob;
  onLoad: (songId: string, stems: string[]) => void;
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
      className={`group relative bg-gray-900 border border-gray-800 rounded-xl p-5 hover:border-gray-700 transition-all hover:shadow-lg hover:shadow-black/50 overflow-hidden flex flex-col h-full ${isReady ? 'cursor-pointer active:scale-[0.98]' : ''}`}
      onClick={() => isReady && onLoad(song.id, song.stems)}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/5 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity"></div>
      
      <div className="flex justify-between items-start mb-4 relative z-10">
        <div>
          <h3 className="font-bold text-lg text-white group-hover:text-indigo-400 transition-colors line-clamp-1">{song.title}</h3>
          <p className="text-gray-400 text-sm line-clamp-1">{song.artist || 'Artiste inconnu'}</p>
        </div>
        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          {isReady && (
            <Button
              variant="ghost" 
              size="icon" 
              className="h-8 w-8 text-gray-400 hover:text-white"
              onClick={(e) => { e.stopPropagation(); onExport(song.id); }}
              title="Exporter le chant (.zip)"
            >
              <Download className="w-4 h-4" />
            </Button>
          )}
          <Button 
            variant="ghost" 
            size="icon" 
            className="h-8 w-8 text-gray-400 hover:text-red-400"
            onClick={(e) => { e.stopPropagation(); onDelete(song.id); }}
            title="Supprimer"
          >
            <Trash2 className="w-4 h-4" />
          </Button>
        </div>
      </div>
      
      <div className="mt-auto space-y-4 relative z-10">
        <div className="text-xs text-gray-500 flex items-center justify-between">
          <span className="flex items-center gap-1.5 bg-gray-800/50 px-2.5 py-1 rounded-md">
            <Music className="w-3 h-3 text-indigo-400" />
            {song.bpm ? `${Math.round(song.bpm)} BPM` : '-- BPM'}
          </span>
          <span className="flex items-center gap-1.5 bg-gray-800/50 px-2.5 py-1 rounded-md">
            <span className="w-2 h-2 rounded-full bg-emerald-500/50"></span>
            {song.key || '--'}
          </span>
        </div>

        {!isReady && (
          isProcessing ? (
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-indigo-400 capitalize bg-indigo-500/10 px-2 py-0.5 rounded text-[10px] uppercase tracking-wider font-semibold">
                  {song.status}
                </span>
                <span className="text-gray-400 font-medium">{progressPercent}%</span>
              </div>
              <div className="w-full bg-gray-800 rounded-full h-1.5 overflow-hidden border border-gray-700/50">
                <div 
                  className="bg-gradient-to-r from-indigo-500 to-purple-500 h-1.5 rounded-full transition-all duration-300 relative shadow-[0_0_10px_rgba(99,102,241,0.5)]" 
                  style={{ width: `${Math.max(5, progressPercent)}%` }}
                >
                  <div className="absolute inset-0 bg-white/20 animate-pulse"></div>
                </div>
              </div>
            </div>
          ) : isError ? (
            <div className="w-full bg-red-500/10 border border-red-500/20 text-red-500 rounded p-2 text-xs font-medium text-center">
              {job?.error || song.error || "Erreur inconnue"}
            </div>
          ) : (
            <div className="w-full bg-gray-800 text-gray-500 rounded p-2 text-xs text-center">
              État inconnu
            </div>
          )
        )}
      </div>
    </div>
  )
}
