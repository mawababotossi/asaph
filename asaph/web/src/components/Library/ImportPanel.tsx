import { useRef, useState, useEffect } from "react"
import { Button } from "../ui/button"
import { Upload, Loader2, Music, FolderDown, FolderUp } from "lucide-react"
import { usePlayerStore } from "../../store/playerStore"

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
      const { api } = await import('../../api/client')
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
        const { api } = await import('../../api/client')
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
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 shadow-2xl mb-8">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
        <div>
          <h2 className="text-xl font-bold text-white mb-2">Ajouter un chant</h2>
          <p className="text-gray-400 text-sm">
            Importez un fichier audio pour commencer la séparation par IA ou restaurez une sauvegarde.
          </p>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <input type="file" className="hidden" ref={fileInputRef} onChange={handleFileSelect} accept="audio/*,video/*" />
            <input type="file" className="hidden" ref={previewInputRef} onChange={handleFilePreview} accept="audio/*,video/*" />
            <input type="file" className="hidden" ref={importLibInputRef} onChange={handleImportLibFile} accept=".zip" />

            <Button
              className="bg-indigo-600 hover:bg-indigo-700 text-white shadow-[0_0_15px_rgba(79,70,229,0.3)] transition-all min-w-[160px]"
              onClick={handleImportClick}
              disabled={importing}
            >
              {importing ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Traitement...</> : <><Upload className="w-4 h-4 mr-2" /> Importer Audio</>}
            </Button>
            
            <Button
              variant="secondary"
              className="bg-gray-800 hover:bg-gray-700 border-gray-700 min-w-[160px]"
              onClick={handlePreviewClick}
              disabled={previewing}
            >
              <Music className="w-4 h-4 mr-2" />
              Pré-écoute (30s)
            </Button>
          </div>

          <div className="flex items-center gap-3 self-end">
            <Button variant="outline" size="sm" className="text-xs h-8 border-gray-700" onClick={handleImportLibClick} disabled={importingLib}>
              {importingLib ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <FolderUp className="w-3 h-3 mr-1" />}
              Restaurer Zip
            </Button>
            <Button variant="outline" size="sm" className="text-xs h-8 border-gray-700" onClick={() => exportLibrary()}>
              <FolderDown className="w-3 h-3 mr-1" />
              Sauvegarder Bibliothèque
            </Button>
          </div>
        </div>
      </div>

      {previewing && previewStatus && previewStatus !== 'done' && (
        <div className="mt-6 bg-gray-950 rounded-lg p-4 border border-indigo-500/20">
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm font-medium text-indigo-400">
              Génération de la pré-écoute... ({Math.round((previewProgress || 0) * 100)}%)
            </span>
            <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
          </div>
          <div className="w-full bg-gray-800 rounded-full h-1.5 overflow-hidden">
            <div className="bg-indigo-500 h-1.5 rounded-full transition-all duration-300 relative" style={{ width: `${Math.max(5, (previewProgress || 0) * 100)}%` }}>
              <div className="absolute inset-0 bg-white/20 animate-pulse"></div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
