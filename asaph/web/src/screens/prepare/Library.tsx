import { useEffect, useState, useRef, useMemo } from "react"
import { usePlayerStore } from "../../store/playerStore"
import { LibraryToolbar } from "./Library/LibraryToolbar"
import { BrowserList } from "./Library/BrowserList"
import { DetailsPanel } from "./Library/DetailsPanel"
import { EngineBanner } from "./EngineBanner"
import type { Song } from "../../types"

type SortField = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'created_at'
type SortDirection = 'asc' | 'desc'

export function Library() {
  const {
    songs,
    activeJobs,
    fetchLibrary,
    deleteSong,
    exportSong,
    exportLibrary,
    importLibrary,
    loadSong,
    setActiveTab,
    importSong,
    startJobPolling,
    settings
  } = usePlayerStore()

  // `null` (statut inconnu) ne bloque pas : on n'empêche personne d'importer
  // sur la foi d'une information qu'on n'a pas encore.
  const engine = usePlayerStore((state) => state.engine)
  const canImport = engine === null || engine.separation

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null)
  const [sortField, setSortField] = useState<SortField>('created_at')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [importing, setImporting] = useState(false)
  const [importingLib, setImportingLib] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewInputRef = useRef<HTMLInputElement>(null)
  const importLibInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetchLibrary()
  }, [fetchLibrary])

  // Filter and sort songs
  const filteredAndSortedSongs = useMemo(() => {
    let filtered = songs

    // Filter by search
    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter(
        s =>
          s.title.toLowerCase().includes(query) ||
          s.artist?.toLowerCase().includes(query) ||
          s.key?.toLowerCase().includes(query)
      )
    }

    // Sort
    const sorted = [...filtered].sort((a, b) => {
      let aVal: any = a[sortField]
      let bVal: any = b[sortField]

      // Handle null/undefined
      if (aVal == null) return 1
      if (bVal == null) return -1

      // String comparison
      if (typeof aVal === 'string') {
        return sortDirection === 'asc'
          ? aVal.localeCompare(bVal)
          : bVal.localeCompare(aVal)
      }

      // Number comparison
      return sortDirection === 'asc' ? aVal - bVal : bVal - aVal
    })

    return sorted
  }, [songs, searchQuery, sortField, sortDirection])

  const selectedSong = useMemo(
    () => songs.find(s => s.id === selectedSongId) || null,
    [songs, selectedSongId]
  )

  const selectedJob = useMemo(
    () => selectedSongId ? Object.values(activeJobs).find(j => j.song_id === selectedSongId) : undefined,
    [activeJobs, selectedSongId]
  )

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }

  const handleLoad = (song: Song) => {
    loadSong(song)
    setActiveTab('player')
  }

  const handleImport = () => fileInputRef.current?.click()
  const handlePreview = () => previewInputRef.current?.click()
  const handleImportLib = () => importLibInputRef.current?.click()

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImporting(true)
    const title = file.name.split('.').slice(0, -1).join('.')

    try {
      const res = await importSong(file, title, "", settings.default_model)
      startJobPolling(res.job_id)
    } finally {
      setImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handlePreviewFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // TODO: Implement preview logic
    console.log('Preview:', file)
    if (previewInputRef.current) previewInputRef.current.value = ''
  }

  const handleImportLibFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImportingLib(true)
    try {
      await importLibrary(file)
    } finally {
      setImportingLib(false)
      if (importLibInputRef.current) importLibInputRef.current.value = ''
    }
  }

  return (
    <div className="flex flex-col h-full bg-[#1e1e1e]">
      {/* Hidden file inputs */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileSelect}
        accept="audio/*,video/*"
        className="hidden"
      />
      <input
        type="file"
        ref={previewInputRef}
        onChange={handlePreviewFile}
        accept="audio/*,video/*"
        className="hidden"
      />
      <input
        type="file"
        ref={importLibInputRef}
        onChange={handleImportLibFile}
        accept=".zip"
        className="hidden"
      />

      {/* Toolbar */}
      <LibraryToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onImport={handleImport}
        onPreview={handlePreview}
        onImportLib={handleImportLib}
        onExportLib={exportLibrary}
        importing={importing}
        importingLib={importingLib}
        canImport={canImport}
      />

      <EngineBanner />

      {/* Main Content: Browser + Details */}
      <div className="flex-1 flex overflow-hidden">
        {/* Browser List */}
        <div className="flex-1 border-r border-[#404040] overflow-hidden">
          <BrowserList
            songs={filteredAndSortedSongs}
            activeJobs={activeJobs}
            selectedSongId={selectedSongId}
            onSelectSong={(song) => setSelectedSongId(song.id)}
            onLoadSong={handleLoad}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
          />
        </div>

        {/* Details Panel */}
        <div className="w-80 bg-[#2a2a2a] overflow-hidden">
          <DetailsPanel
            song={selectedSong}
            job={selectedJob}
            onLoad={handleLoad}
            onDelete={deleteSong}
            onExport={exportSong}
          />
        </div>
      </div>
    </div>
  )
}
