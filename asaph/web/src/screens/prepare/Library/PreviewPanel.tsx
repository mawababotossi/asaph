import { useEffect, useRef, useState } from "react"
import { Loader2, X } from "lucide-react"

import { api } from "../../../api/client"
import type { StemName } from "../../../types"

const STEM_NAMES: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

/** Mêmes couleurs que la table de mixage : la pré-écoute doit se reconnaître dans le mixeur. */
const STEM_COLORS: Record<StemName, string> = {
  vocals: '#d946ef',
  drums: '#ff6b35',
  bass: '#10b981',
  guitar: '#ef4444',
  piano: '#3b82f6',
  other: '#fbbf24',
}

type PreviewStatus = 'queued' | 'processing' | 'done' | 'error'

interface PreviewPanelProps {
  previewId: string
  fileName: string
  onClose: () => void
}

/**
 * Pré-écoute de 30s : sépare un extrait avant l'import complet, pour vérifier
 * qu'un fichier vaut la peine d'attendre la séparation entière.
 *
 * Poll léger et volontairement simple — une pré-écoute est un aller simple
 * (créer, attendre, écouter, fermer), pas un objet à faire vivre dans le store
 * global aux côtés des vrais chants.
 */
export function PreviewPanel({ previewId, fileName, onClose }: PreviewPanelProps) {
  const [status, setStatus] = useState<PreviewStatus>('queued')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const cancelled = useRef(false)

  useEffect(() => {
    cancelled.current = false

    const poll = async () => {
      try {
        const data = await api.getPreviewStatus(previewId)
        if (cancelled.current) return
        setStatus(data.status as PreviewStatus)
        setProgress(data.progress ?? 0)
        if (data.status === 'error') {
          setError(data.error || 'Erreur de séparation')
          return
        }
        if (data.status !== 'done') {
          setTimeout(poll, 1500)
        }
      } catch (e) {
        if (cancelled.current) return
        setStatus('error')
        setError(e instanceof Error ? e.message : "La pré-écoute a échoué")
      }
    }

    void poll()
    return () => { cancelled.current = true }
  }, [previewId])

  const progressPercent = Math.round(progress * 100)

  return (
    <div className="mx-3 mt-3 rounded-sm border border-[#404040] bg-[#2a2a2a] px-3 py-2.5 text-sm">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-medium text-[#d1d5db] truncate">
          Pré-écoute — {fileName}
        </span>
        <button
          onClick={onClose}
          aria-label="Fermer la pré-écoute"
          className="shrink-0 h-5 w-5 flex items-center justify-center rounded-sm text-[#9ca3af] hover:text-[#d1d5db] hover:bg-[#3a3a3a] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {status === 'error' ? (
        <p className="text-xs text-[#ff6b35]">{error}</p>
      ) : status !== 'done' ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs text-[#9ca3af]">
            <Loader2 className="h-3 w-3 animate-spin text-[#d946ef]" />
            Séparation de l'extrait… {progressPercent}%
          </div>
          <div className="w-full bg-[#3a3a3a] rounded-sm h-1 overflow-hidden">
            <div
              className="bg-[#d946ef] h-1 transition-all"
              style={{ width: `${Math.max(2, progressPercent)}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {STEM_NAMES.map((stem) => (
            <div key={stem} className="flex flex-col gap-1 bg-[#1e1e1e] border border-[#404040] rounded-sm p-1.5">
              <span
                className="text-[10px] font-medium uppercase tracking-wide"
                style={{ color: STEM_COLORS[stem] }}
              >
                {stem}
              </span>
              <audio
                controls
                preload="none"
                className="h-7 w-full"
                src={api.previewStemUrl(previewId, stem)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
