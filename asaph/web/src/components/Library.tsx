import { useEffect, useState } from "react"
import { usePlayerStore } from "../store/playerStore"
import { ImportPanel } from "./Library/ImportPanel"
import { SongCard } from "./Library/SongCard"

export function Library() {
  const {
    songs,
    activeJobs,
    fetchLibrary,
    deleteSong,
    exportSong,
    loadSong,
    setActiveTab,
  } = usePlayerStore()

  const [previewId, setPreviewId] = useState<string | null>(null)

  useEffect(() => {
    fetchLibrary()
  }, [fetchLibrary])

  const handleLoad = (songId: string, stems: string[]) => {
    loadSong(songId, stems)
    setActiveTab('player')
  }

  const handleDelete = (songId: string) => {
    if (confirm("Voulez-vous vraiment supprimer ce chant ?")) {
      deleteSong(songId)
    }
  }

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto min-h-[calc(100vh-4rem)]">
      <div className="mb-10 text-center md:text-left pt-4">
        <h1 className="text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-white via-gray-200 to-gray-500 tracking-tight leading-none mb-3">
          Bibliothèque
        </h1>
        <p className="text-gray-400 text-lg max-w-2xl font-light">
          Gérez vos chants, importez de nouveaux fichiers audio et préparez-les pour le worship.
        </p>
      </div>

      <ImportPanel onPreviewIdChange={setPreviewId} />

      {previewId && (
         <div className="mt-8 mb-8 p-6 bg-gradient-to-br from-indigo-900/40 to-gray-900 border border-indigo-500/30 rounded-xl shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-4">Résultat de la pré-écoute</h3>
            <div className="flex bg-black/40 rounded-lg p-2 gap-2 h-16 w-full max-w-md items-center justify-between px-4">
               <span className="text-sm font-medium text-gray-300">Preview stems ready</span>
               <audio controls src={`/api/previews/${previewId}/stems/vocals.ogg`} title="Vocals Preview" preload="none" className="h-8 w-48" />
            </div>
         </div>
      )}

      {songs.length === 0 ? (
        <div className="text-center py-20 bg-gray-900/50 border border-dashed border-gray-700/50 rounded-2xl">
          <p className="text-gray-500 text-lg">Aucun chant dans la bibliothèque.</p>
          <p className="text-gray-600 text-sm mt-2">Importez un fichier ci-dessus pour commencer.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {songs.map((song) => {
            // Find if there is an active job for this song (from polling)
            const jobObj = Object.values(activeJobs).find(j => j.song_id === song.id)
            return (
              <SongCard 
                key={song.id} 
                song={song} 
                job={jobObj} 
                onLoad={handleLoad} 
                onDelete={handleDelete}
                onExport={exportSong} 
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
