import { useEffect, useState, useCallback } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { AlertCircle } from 'lucide-react'

import { api } from '../api/client'
import type { Song } from '../types'

const CARD_ACCENTS = [
  'from-blue-600/40 to-blue-900/60',
  'from-purple-600/40 to-purple-900/60',
  'from-emerald-600/40 to-emerald-900/60',
  'from-amber-600/40 to-amber-900/60',
  'from-rose-600/40 to-rose-900/60',
  'from-cyan-600/40 to-cyan-900/60',
  'from-indigo-600/40 to-indigo-900/60',
  'from-orange-600/40 to-orange-900/60',
]

/** Placeholder circular icon for transitions between songs */
function TransitionIcon() {
  return (
    <div className="w-5 h-5 rounded-full bg-[#1a1a33] border border-[#333355] flex items-center justify-center shrink-0 shadow-sm z-10 -mx-1">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#8b8bcc" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12h14M12 5l7 7-7 7"/>
      </svg>
    </div>
  )
}

export function SetlistBar() {
  const loadSong = usePlayerStore(state => state.loadSong)
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const [songs, setSongs] = useState<Song[]>([])

  const fetchSongs = useCallback(async () => {
    try {
      const data = await api.getSongs()
      setSongs(data.filter(s => s.status === 'ready' || s.status === 'error'))
    } catch (err) {
      console.error('Failed to fetch songs:', err)
    }
  }, [])

  useEffect(() => {
    fetchSongs()
  }, [fetchSongs])

  const handleSelect = async (song: Song) => {
    if (song.id === currentSongId || song.status !== 'ready') return
    await loadSong(song.id, song.stems)
  }

  if (songs.length === 0) return null

  return (
    <div className="flex items-center px-4 py-2 bg-[#0e0e1c] border-b border-white/5 overflow-x-auto shrink-0 select-none">
      {songs.map((song, i) => {
        const isActive = song.id === currentSongId
        const isError = song.status === 'error'
        const accent = isError ? 'from-red-900/40 to-red-950/60' : CARD_ACCENTS[i % CARD_ACCENTS.length]
        
        return (
          <div key={song.id} className="flex items-center shrink-0">
            {/* Show transition icon between cards */}
            {i > 0 && <TransitionIcon />}
            
            <button
              onClick={() => handleSelect(song)}
              disabled={isError}
              className={`group relative flex items-center gap-3 shrink-0 rounded-lg px-3 py-2 min-w-[180px] max-w-[240px] transition-all overflow-hidden ${
                isActive
                  ? 'ring-1 ring-emerald-500/50 shadow-lg shadow-emerald-900/20'
                  : isError 
                     ? 'opacity-50 cursor-not-allowed'
                     : 'hover:ring-1 hover:ring-white/10 opacity-80 hover:opacity-100'
              }`}
            >
              <div className={`absolute inset-0 bg-gradient-to-br ${accent} ${isActive ? 'opacity-100' : 'opacity-60 group-hover:opacity-80'} transition-opacity`} />
              
              <div className="relative z-10 flex items-center gap-2.5 w-full">
                <div className={`h-11 w-11 rounded-md shrink-0 flex items-center justify-center shadow-inner ${isActive ? 'bg-black/40' : 'bg-black/20'}`}>
                  {isActive ? (
                    <span className="text-emerald-400 text-lg">▶</span>
                  ) : isError ? (
                    <AlertCircle className="h-5 w-5 text-red-400" />
                  ) : (
                    <span className="text-white/60 font-bold font-mono text-sm">{i+1}</span>
                  )}
                </div>

                <div className="flex flex-col items-start min-w-0 flex-1">
                  <span className={`text-[11px] font-bold leading-tight truncate w-full text-left ${isActive ? 'text-white' : 'text-white/90'}`}>
                    {song.title}
                  </span>
                  <div className="flex items-center justify-between w-full mt-1">
                     <span className={`text-[9px] font-mono leading-tight px-1 rounded bg-black/20 ${isActive ? 'text-emerald-300' : 'text-white/50'}`}>
                        KEY: {song.key || '-'}
                     </span>
                     <span className={`text-[9px] font-mono leading-tight px-1 rounded bg-black/20 ${isActive ? 'text-emerald-300' : 'text-white/50'}`}>
                        BPM: {song.bpm ? Math.round(song.bpm) : '-'}
                     </span>
                  </div>
                </div>
              </div>
            </button>
          </div>
        )
      })}
    </div>
  )
}
