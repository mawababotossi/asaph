/**
 * La file d'import, telle qu'on la voit.
 *
 * Elle n'existait pas : un import était une barre de progression sur une carte
 * de chant, et deux imports lancés coup sur coup ne se racontaient nulle part.
 * Depuis le Lot 6 la file est une vraie donnée du serveur — autant la montrer,
 * avec ce qu'un utilisateur veut savoir d'une attente : combien de temps encore
 * et comment en sortir.
 *
 * Pas d'estimation de durée. Une séparation dépend du GPU, du modèle et de la
 * longueur du morceau, et un chiffre inventé serait pire qu'une place dans la
 * file — celle-ci, au moins, est exacte.
 */

import { Loader2, X } from 'lucide-react'

import type { ImportJob, Song } from '../../../types'

interface ImportQueueProps {
  jobs: ImportJob[]
  songs: Song[]
  onCancel: (jobId: string) => void
  /** Vrai quand le flux d'évènements n'a pas pu s'établir. */
  fallbackPolling: boolean
}

function titreDuChant(songs: Song[], songId: string): string {
  return songs.find((s) => s.id === songId)?.title || 'Chant sans titre'
}

export function ImportQueue({ jobs, songs, onCancel, fallbackPolling }: ImportQueueProps) {
  if (jobs.length === 0) return null

  const enCours = jobs.filter((j) => j.status === 'processing').length
  const enAttente = jobs.length - enCours

  return (
    <div className="mx-3 mt-3 rounded-sm border border-[#404040] bg-[#2a2a2a]">
      <div className="flex items-center justify-between border-b border-[#404040] px-3 py-2">
        <h3 className="text-[10px] font-medium uppercase tracking-wider text-[#d1d5db]">
          File d'import
          <span className="ml-2 font-normal normal-case text-[#9ca3af]">
            {enCours > 0 ? '1 en cours' : 'aucun en cours'}
            {enAttente > 0 && `, ${enAttente} en attente`}
          </span>
        </h3>
        {fallbackPolling && (
          <span
            className="text-[9px] text-[#9ca3af]"
            title="Le flux d'évènements n'a pas pu s'ouvrir ; la progression est relevée périodiquement."
          >
            mode dégradé
          </span>
        )}
      </div>

      <ul className="divide-y divide-[#404040]">
        {jobs.map((job, index) => {
          const actif = job.status === 'processing'
          return (
            <li key={job.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-5 shrink-0 text-center text-[10px] font-mono text-[#6b7280]">
                {actif ? (
                  <Loader2 className="mx-auto h-3 w-3 animate-spin text-[#d946ef]" />
                ) : (
                  index + 1
                )}
              </span>

              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] text-[#d1d5db]">
                  {titreDuChant(songs, job.song_id)}
                </p>
                <div className="mt-1 h-1 overflow-hidden rounded-sm bg-[#3a3a3a]">
                  <div
                    className={`h-1 transition-all duration-500 ${
                      actif ? 'bg-[#d946ef]' : 'bg-[#4a4a4a]'
                    }`}
                    style={{ width: `${Math.round((actif ? job.progress : 0) * 100)}%` }}
                  />
                </div>
              </div>

              <span className="w-16 shrink-0 text-right text-[10px] font-mono text-[#9ca3af]">
                {actif ? `${Math.round(job.progress * 100)} %` : 'en attente'}
              </span>

              {/* Une reprise après incident est une information utile : elle
                  explique pourquoi un import dure plus longtemps que prévu. */}
              {job.attempts > 1 && (
                <span
                  className="shrink-0 text-[9px] text-[#fbbf24]"
                  title={`Reprise après interruption (tentative ${job.attempts})`}
                >
                  ↻{job.attempts}
                </span>
              )}

              <button
                onClick={() => onCancel(job.id)}
                aria-label={`Annuler l'import de ${titreDuChant(songs, job.song_id)}`}
                title="Annuler cet import"
                className="shrink-0 rounded-sm p-1 text-[#9ca3af] transition-colors hover:bg-[#3a3a3a] hover:text-[#ff6b35] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
