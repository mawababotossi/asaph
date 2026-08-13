import { Play, Trash2, Download, Music2, Clock, Calendar, Disc, RotateCcw } from "lucide-react"
import type { Song, ImportJob } from "../../../types"
import { formatDuration, songStatusLabel } from "../../../utils/format"

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

/** Tracé décoratif tenant lieu de forme d'onde tant qu'aucune n'est chargée.
 *
 * Il était tiré au sort à chaque rendu : les 32 barres sautaient dès qu'on
 * tapait dans la recherche voisine, ce qui donnait l'impression que quelque
 * chose se chargeait. Figé une fois pour toutes, il dit la même chose sans
 * bouger — et le jour où la vraie forme d'onde arrivera ici, elle remplacera
 * une constante, pas un générateur.
 */
const BARRES_DECORATIVES = Array.from({ length: 32 }, (_, i) => {
  const onde = Math.abs(Math.sin(i * 1.7) * Math.sin(i * 0.41 + 0.9))
  return { hauteur: 20 + onde * 60, opacite: 0.3 + onde * 0.7 }
})

interface DetailsPanelProps {
  song: Song | null
  job?: ImportJob
  /** Faux quand la bibliothèque n'a encore aucun chant : le message d'invite change. */
  hasSongs: boolean
  /** Le déroulé est verrouillé : c'est lui qui décide du chant en scène. */
  chargementBloque?: boolean
  onLoad: (song: Song) => void
  onDelete: (songId: string) => void
  onExport: (songId: string) => void
  onRetry: (song: Song) => void
}

export function DetailsPanel({ song, job, hasSongs, chargementBloque, onLoad, onDelete, onExport, onRetry }: DetailsPanelProps) {
  if (!song) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-4">
        <Music2 className="w-12 h-12 text-[#404040] mb-3" />
        <p className="text-sm text-[#9ca3af]">
          {hasSongs ? 'Sélectionnez un chant' : 'Rien à afficher pour le moment'}
        </p>
        <p className="text-xs text-[#6b7280] mt-1">
          {hasSongs ? 'pour voir les détails' : 'importez un chant pour commencer'}
        </p>
      </div>
    )
  }

  const isReady = song.status === 'ready'
  const isProcessing = ['importing', 'separating', 'analyzing'].includes(song.status)
  const isError = song.status === 'error' || job?.status === 'error'
  const progressPercent = job?.progress ? Math.round(job.progress * 100) : 0

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="h-6 bg-[#2a2a2a] border-b border-[#404040] flex items-center px-3 shrink-0">
        <span className="text-sm font-medium text-[#9ca3af] uppercase tracking-wider">
          Détails
        </span>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Waveform placeholder */}
        <div className="h-20 bg-[#1e1e1e] border border-[#404040] rounded-sm flex items-center justify-center">
          <div className="flex items-center gap-16 opacity-30">
            {BARRES_DECORATIVES.map(({ hauteur, opacite }, i) => (
              <div
                key={i}
                className="w-0.5 bg-[#d946ef] rounded-full"
                style={{ height: `${hauteur}%`, opacity: opacite }}
              />
            ))}
          </div>
        </div>

        {/* Title & Artist */}
        <div>
          <h3 className="text-base font-medium text-[#d1d5db] mb-0.5 line-clamp-2">
            {song.title}
          </h3>
          <p className="text-sm text-[#9ca3af]">
            {song.artist || 'Artiste inconnu'}
          </p>
        </div>

        {/* Metadata Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Music2 className="w-3 h-3 text-[#d946ef]" />
              <span className="text-xs text-[#6b7280] uppercase tracking-wider">BPM</span>
            </div>
            <span className="text-base font-mono text-[#d1d5db]">
              {song.bpm ? Math.round(song.bpm) : '—'}
            </span>
          </div>

          <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Disc className="w-3 h-3 text-[#d946ef]" />
              <span className="text-xs text-[#6b7280] uppercase tracking-wider">Tonalité</span>
            </div>
            <span className="text-base font-mono text-[#d1d5db]">
              {song.key || '—'}
            </span>
          </div>

          <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Clock className="w-3 h-3 text-[#d946ef]" />
              <span className="text-xs text-[#6b7280] uppercase tracking-wider">Durée</span>
            </div>
            <span className="text-base font-mono text-[#d1d5db]">
              {formatDuration(song.duration)}
            </span>
          </div>

          <div className="bg-[#2a2a2a] border border-[#404040] rounded-sm p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Calendar className="w-3 h-3 text-[#d946ef]" />
              <span className="text-xs text-[#6b7280] uppercase tracking-wider">Ajouté</span>
            </div>
            <span className="text-sm font-mono text-[#d1d5db]">
              {new Date(song.created_at).toLocaleDateString('fr-FR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
              })}
            </span>
          </div>
        </div>

        {/* Stems */}
        <div>
          <span className="text-xs text-[#6b7280] uppercase tracking-wider block mb-1.5">
            Pistes ({song.stems.length})
          </span>
          <div className="flex flex-wrap gap-1">
            {song.stems.map(stem => (
              <span
                key={stem}
                className="text-sm font-mono bg-[#3a3a3a] text-[#9ca3af] px-2 py-1 rounded-sm"
              >
                {stem}
              </span>
            ))}
          </div>
        </div>

        {/* Status */}
        {!isReady && (
          <div className="bg-[#1e1e1e] border border-[#404040] rounded-sm p-2">
            {isProcessing ? (
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-xs text-[#d946ef] uppercase font-medium">
                    {songStatusLabel(song.status)}
                  </span>
                  <span className="text-xs text-[#9ca3af] font-mono">{progressPercent}%</span>
                </div>
                <div className="w-full bg-[#3a3a3a] rounded-sm h-1 overflow-hidden">
                  <div
                    className="bg-[#d946ef] h-1 transition-all"
                    style={{ width: `${Math.max(2, progressPercent)}%` }}
                  />
                </div>
              </div>
            ) : isError ? (
              <p className="text-sm text-[#ff6b35]">
                {job?.error || song.error || 'Erreur inconnue'}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/* Actions Footer */}
      <div className="h-12 border-t border-[#404040] flex items-center gap-2 px-3 shrink-0">
        {isError ? (
          <>
            <button
              onClick={() => onRetry(song)}
              className={`flex-1 h-7 bg-[#d946ef] hover:bg-[#c026d3] text-white text-sm font-medium rounded-sm transition-colors flex items-center justify-center gap-1.5 ${FOCUS_RING}`}
              title="Choisir à nouveau le fichier : ce chant sera remplacé"
            >
              <RotateCcw className="w-3 h-3" />
              Réessayer
            </button>

            <button
              onClick={() => {
                if (confirm('Supprimer ce chant ?')) {
                  onDelete(song.id)
                }
              }}
              className={`h-7 w-7 bg-[#3a3a3a] hover:bg-[#ff6b35]/20 text-[#9ca3af] hover:text-[#ff6b35] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`}
              title="Supprimer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => onLoad(song)}
              disabled={!isReady || chargementBloque}
              title={
                isProcessing
                  ? 'Séparation en cours'
                  : chargementBloque
                    ? 'Déroulé verrouillé — le culte suit son programme'
                    : undefined
              }
              className={`flex-1 h-7 bg-[#d946ef] hover:bg-[#c026d3] disabled:bg-[#3a3a3a] disabled:text-[#6b7280] disabled:cursor-not-allowed text-white text-sm font-medium rounded-sm transition-colors flex items-center justify-center gap-1.5 ${FOCUS_RING}`}
            >
              <Play className="w-3 h-3" />
              Charger
            </button>

            {isReady && (
              <>
                <button
                  onClick={() => onExport(song.id)}
                  className={`h-7 w-7 bg-[#3a3a3a] hover:bg-[#4a4a4a] text-[#9ca3af] hover:text-[#d1d5db] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`}
                  title="Exporter"
                >
                  <Download className="w-3 h-3" />
                </button>

                <button
                  onClick={() => {
                    if (confirm('Supprimer ce chant ?')) {
                      onDelete(song.id)
                    }
                  }}
                  className={`h-7 w-7 bg-[#3a3a3a] hover:bg-[#ff6b35]/20 text-[#9ca3af] hover:text-[#ff6b35] rounded-sm transition-colors flex items-center justify-center ${FOCUS_RING}`}
                  title="Supprimer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
