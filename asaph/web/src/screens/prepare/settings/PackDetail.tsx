/**
 * Grille des douze notes d'un pack de pad : un fichier audio par tonalité.
 */

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Play, Trash2, Upload } from 'lucide-react'

import { api } from '../../../api/client'
import type { PadFile, PadPack } from '../../../types'

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"

export function PackDetail({
  pack,
  padFiles,
  onBack,
  uploadPadFile,
  deletePadFile,
  uploadError,
  setUploadError,
}: {
  pack: PadPack
  padFiles: PadFile[]
  onBack: () => void
  uploadPadFile: (file: File, packId?: string, note?: string) => Promise<void>
  deletePadFile: (id: string) => void
  uploadError: string | null
  setUploadError: (e: string | null) => void
}) {
  const champFichier = useRef<HTMLInputElement>(null)
  const [noteEnCours, setNoteEnCours] = useState<string | null>(null)
  const [apercuId, setApercuId] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  const parNote = new Map<string, PadFile>()
  for (const f of padFiles) if (f.note) parNote.set(f.note, f)

  const choisirFichier = (note: string) => {
    setNoteEnCours(note)
    setUploadError(null)
    champFichier.current?.click()
  }

  const envoyer = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0]
    if (!fichier || !noteEnCours) return
    setUploadError(null)
    try {
      await uploadPadFile(fichier, pack.id, noteEnCours)
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Erreur lors de l'envoi")
    }
    setNoteEnCours(null)
    if (champFichier.current) champFichier.current.value = ''
  }

  const basculerApercu = (fileId: string) => {
    audio.current?.pause()
    if (apercuId === fileId) {
      audio.current = null
      setApercuId(null)
      return
    }
    const lecteur = new Audio(api.padFileAudioUrl(fileId))
    lecteur.play().catch(console.error)
    lecteur.onended = () => {
      setApercuId(null)
      audio.current = null
    }
    audio.current = lecteur
    setApercuId(fileId)
  }

  useEffect(() => () => audio.current?.pause(), [])

  return (
    <div className="flex flex-col">
      <button
        onClick={onBack}
        className={`flex items-center gap-1 text-[#9999bb] hover:text-white text-xs mb-4 self-start transition-colors rounded ${FOCUS_RING}`}
      >
        <ChevronLeft className="h-4 w-4" />
        Retour aux packs
      </button>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mb-3">{pack.name}</h3>

      {uploadError && (
        <div className="text-red-400 text-xs bg-red-500/10 border border-red-500/20 rounded px-3 py-2 mb-3">
          {uploadError}
        </div>
      )}

      <input type="file" accept="audio/*" className="hidden" ref={champFichier} onChange={envoyer} />

      <div className="grid grid-cols-4 gap-2">
        {NOTES.map((note) => {
          const fichier = parNote.get(note)
          const enLecture = fichier ? apercuId === fichier.id : false

          return (
            <div
              key={note}
              className={`rounded border p-2 flex flex-col items-center gap-1.5 min-h-[80px] justify-center transition-colors ${
                fichier ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-[#1a1a2e] border-white/5'
              }`}
            >
              <span className={`text-xs font-bold ${fichier ? 'text-emerald-400' : 'text-[#666688]'}`}>
                {note}
              </span>

              {fichier ? (
                <>
                  <span className="text-[10px] text-white/60 truncate max-w-full px-1">
                    {fichier.filename}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => basculerApercu(fichier.id)}
                      aria-label={enLecture ? `Arrêter ${note}` : `Écouter ${note}`}
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${FOCUS_RING} ${
                        enLecture
                          ? 'bg-emerald-500 text-black'
                          : 'bg-white/10 text-emerald-400 hover:bg-emerald-500/20'
                      }`}
                    >
                      {enLecture ? <span className="text-[8px] font-bold">■</span> : <Play className="h-2.5 w-2.5" />}
                    </button>
                    <button
                      onClick={() => deletePadFile(fichier.id)}
                      aria-label={`Supprimer le fichier de ${note}`}
                      className={`text-red-400 hover:bg-red-500/20 p-1 rounded transition-colors ${FOCUS_RING}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </>
              ) : (
                <button
                  onClick={() => choisirFichier(note)}
                  aria-label={`Envoyer un fichier pour ${note}`}
                  className={`text-[#666688] hover:text-emerald-400 hover:bg-white/5 p-1.5 rounded transition-colors ${FOCUS_RING}`}
                >
                  <Upload className="h-4 w-4" />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <p className="text-[#555577] text-[10px] mt-3 text-center">
        Cliquez sur une note vide pour envoyer un fichier audio (60 Mo maximum). Le pad choisit
        celui qui correspond à la tonalité du chant — et transpose la note la plus proche pour
        les tonalités manquantes, si bien qu’un seul fichier suffit déjà à jouer.
      </p>
    </div>
  )
}
