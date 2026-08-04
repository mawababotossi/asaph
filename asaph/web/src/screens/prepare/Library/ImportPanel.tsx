import { useRef, useState, useEffect } from "react"
import { Upload, Loader2, Music, FolderDown, FolderUp } from "lucide-react"
import { usePlayerStore } from "../../../store/playerStore"

interface ImportPanelProps {
  onPreviewIdChange: (id: string | null) => void;
}

export function ImportPanel({ onPreviewIdChange }: ImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewInputRef = useRef<HTMLInputElement>(null)
  const importLibInputRef = useRef<HTMLInputElement>(null)
  
  const [importing, setImporting] = useState(false)
  const [importingLib, setImportingLib] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [previewProgress, setPreviewProgress] = useState(0)
  const [previewStatus, setPreviewStatus] = useState<string | null>(null)
  
  const settings = usePlayerStore(state => state.settings)
  const [selectedModel, setSelectedModel] = useState(settings.default_model)
  const [selectedShifts, setSelectedShifts] = useState(settings.default_shifts)
  const [selectedOverlap, setSelectedOverlap] = useState(settings.default_overlap)

  // Sync when settings finish loading
  useEffect(() => {
    setSelectedModel(settings.default_model)
    setSelectedShifts(settings.default_shifts)
    setSelectedOverlap(settings.default_overlap)
  }, [settings.default_model, settings.default_shifts, settings.default_overlap])

  const previewTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Actions from Store
  const importSong = usePlayerStore(state => state.importSong)
  const startJobPolling = usePlayerStore(state => state.startJobPolling)
  const importLibrary = usePlayerStore(state => state.importLibrary)
  const exportLibrary = usePlayerStore(state => state.exportLibrary)

  const handleImportClick = () => fileInputRef.current?.click()
  const handlePreviewClick = () => previewInputRef.current?.click()
  const handleImportLibClick = () => importLibInputRef.current?.click()

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImporting(true)
    const title = file.name.split('.').slice(0, -1).join('.')
    
    try {
      const res = await importSong(file, title, "", selectedModel)
      // Start polling to track job progress and refresh library when done
      startJobPolling(res.job_id)
    } finally {
      setImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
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

  const handleFilePreview = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setPreviewing(true)
    setPreviewStatus('uploading')
    setPreviewProgress(0)

    try {
      const { api } = await import('../../../api/client')
      const res = await api.createPreview(file, selectedModel, selectedShifts, selectedOverlap)
      setPreviewId(res.preview_id)
      onPreviewIdChange(res.preview_id)
      setPreviewStatus('queued')
    } catch (err) {
      console.error("Preview failed:", err)
      setPreviewing(false)
      setPreviewStatus(null)
    } finally {
      if (previewInputRef.current) previewInputRef.current.value = ''
    }
  }

  useEffect(() => {
    if (!previewId) return
    const pollPreview = async () => {
      try {
        const { api } = await import('../../../api/client')
        const data = await api.getPreviewStatus(previewId)
        setPreviewStatus(data.status)
        setPreviewProgress(data.progress || 0)

        if (data.status === 'done' || data.status === 'error') {
          if (previewTimerRef.current) clearInterval(previewTimerRef.current)
          if (data.status === 'error') setPreviewing(false)
        }
      } catch (err) {
        console.error("Error checking preview status:", err)
      }
    }

    previewTimerRef.current = setInterval(pollPreview, 2000)
    return () => {
      if (previewTimerRef.current) clearInterval(previewTimerRef.current)
    }
  }, [previewId])

  return (
    <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm p-4 mb-4">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <h2 className="text-xs font-medium text-[#d1d5db] mb-1">Ajouter un chant</h2>
          <p className="text-[10px] text-[#9ca3af]">
            Importez un fichier audio pour la séparation IA ou restaurez une sauvegarde.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <input type="file" className="hidden" ref={fileInputRef} onChange={handleFileSelect} accept="audio/*,video/*" />
            <input type="file" className="hidden" ref={previewInputRef} onChange={handleFilePreview} accept="audio/*,video/*" />
            <input type="file" className="hidden" ref={importLibInputRef} onChange={handleImportLibFile} accept=".zip" />

            <button
              className="bg-[#d946ef] hover:bg-[#c026d3] text-white text-[10px] font-medium px-3 py-1.5 rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 min-w-[120px] justify-center"
              onClick={handleImportClick}
              disabled={importing}
            >
              {importing ? <><Loader2 className="w-3 h-3 animate-spin" /> Traitement...</> : <><Upload className="w-3 h-3" /> Importer Audio</>}
            </button>

            <button
              className="bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#d1d5db] text-[10px] font-medium px-3 py-1.5 rounded-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 min-w-[120px] justify-center"
              onClick={handlePreviewClick}
              disabled={previewing}
            >
              <Music className="w-3 h-3" />
              Pré-écoute (30s)
            </button>
          </div>

          <div className="flex items-center gap-2 self-end">
            <button
              className="bg-transparent hover:bg-[#3a3a3a] text-[#9ca3af] hover:text-[#d1d5db] text-[9px] font-medium px-2 py-1 rounded-sm border border-[#404040] transition-colors disabled:opacity-50 flex items-center gap-1"
              onClick={handleImportLibClick}
              disabled={importingLib}
            >
              {importingLib ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <FolderUp className="w-2.5 h-2.5" />}
              Restaurer
            </button>
            <button
              className="bg-transparent hover:bg-[#3a3a3a] text-[#9ca3af] hover:text-[#d1d5db] text-[9px] font-medium px-2 py-1 rounded-sm border border-[#404040] transition-colors flex items-center gap-1"
              onClick={() => exportLibrary()}
            >
              <FolderDown className="w-2.5 h-2.5" />
              Sauvegarder
            </button>
          </div>
        </div>
      </div>

      {previewing && previewStatus && previewStatus !== 'done' && (
        <div className="mt-3 bg-[#1e1e1e] rounded-sm p-3 border border-[#404040]">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-[10px] font-medium text-[#d946ef]">
              Génération pré-écoute... ({Math.round((previewProgress || 0) * 100)}%)
            </span>
            <Loader2 className="w-3 h-3 text-[#d946ef] animate-spin" />
          </div>
          <div className="w-full bg-[#3a3a3a] rounded-sm h-1 overflow-hidden border border-[#404040]">
            <div className="bg-[#d946ef] h-1 transition-all duration-300" style={{ width: `${Math.max(2, (previewProgress || 0) * 100)}%` }} />
          </div>
        </div>
      )}
    </div>
  )
}
