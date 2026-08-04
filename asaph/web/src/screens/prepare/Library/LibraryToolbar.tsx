import { Search, Upload, Download, FolderUp, Music, SlidersHorizontal } from "lucide-react"
import { useState } from "react"

interface LibraryToolbarProps {
  searchQuery: string
  onSearchChange: (query: string) => void
  onImport: () => void
  onPreview: () => void
  onImportLib: () => void
  onExportLib: () => void
  importing: boolean
  importingLib: boolean
  /** Faux quand le moteur de séparation manque : importer échouerait en 503. */
  canImport?: boolean
}

export function LibraryToolbar({
  searchQuery,
  onSearchChange,
  onImport,
  onPreview,
  onImportLib,
  onExportLib,
  importing,
  importingLib,
  canImport = true
}: LibraryToolbarProps) {
  const [showFilters, setShowFilters] = useState(false)

  return (
    <div className="h-9 bg-[#2a2a2a] border-b border-[#404040] flex items-center px-3 gap-3 shrink-0">
      {/* Search */}
      <div className="flex items-center gap-1.5 bg-[#1e1e1e] border border-[#404040] rounded-sm px-2 py-1 flex-1 max-w-xs">
        <Search className="w-3 h-3 text-[#9ca3af]" />
        <input
          type="text"
          placeholder="Rechercher..."
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="bg-transparent text-sm text-[#d1d5db] placeholder:text-[#6b7280] outline-none flex-1 w-full"
        />
      </div>

      {/* Filters toggle */}
      <button
        onClick={() => setShowFilters(!showFilters)}
        className={`h-6 px-2 rounded-sm text-sm font-medium transition-colors flex items-center gap-1 ${
          showFilters
            ? 'bg-[#d946ef] text-white'
            : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
        }`}
      >
        <SlidersHorizontal className="w-3 h-3" />
        Filtres
      </button>

      {/* Divider */}
      <div className="w-px h-5 bg-[#404040]" />

      {/* Actions */}
      <button
        onClick={onImport}
        disabled={importing || !canImport}
        title={canImport ? undefined : "Le moteur de séparation n'est pas installé"}
        className="h-6 px-2 bg-[#d946ef] hover:bg-[#c026d3] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-sm transition-colors flex items-center gap-1"
      >
        <Upload className="w-3 h-3" />
        {importing ? 'Import...' : 'Importer'}
      </button>

      <button
        onClick={onPreview}
        disabled={!canImport}
        title={canImport ? undefined : "Le moteur de séparation n'est pas installé"}
        className="h-6 px-2 bg-[#3a3a3a] hover:bg-[#4a4a4a] disabled:opacity-50 disabled:cursor-not-allowed text-[#d1d5db] text-sm font-medium rounded-sm transition-colors flex items-center gap-1"
      >
        <Music className="w-3 h-3" />
        Preview
      </button>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Library actions */}
      <button
        onClick={onImportLib}
        disabled={importingLib}
        className="h-6 px-2 bg-transparent hover:bg-[#3a3a3a] border border-[#404040] text-[#9ca3af] hover:text-[#d1d5db] text-sm font-medium rounded-sm transition-colors flex items-center gap-1"
      >
        <FolderUp className="w-2.5 h-2.5" />
        Restaurer
      </button>

      <button
        onClick={onExportLib}
        className="h-6 px-2 bg-transparent hover:bg-[#3a3a3a] border border-[#404040] text-[#9ca3af] hover:text-[#d1d5db] text-sm font-medium rounded-sm transition-colors flex items-center gap-1"
      >
        <Download className="w-2.5 h-2.5" />
        Exporter
      </button>
    </div>
  )
}
