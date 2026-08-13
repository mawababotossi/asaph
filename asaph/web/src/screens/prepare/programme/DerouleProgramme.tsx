/**
 * Le déroulé : ce qu'on jouera, dans l'ordre.
 *
 * Une ligne par étape, et non par section : « refrain, couplet, refrain » fait
 * trois lignes. Le titre du chant n'est répété qu'au changement de chant, ce qui
 * fait apparaître les blocs sans avoir à les dessiner.
 *
 * Une étape dont la section a disparu — `sections/redetect` régénère les
 * identifiants — reste affichée et se signale. La lecture la sautera ; ici on
 * veut la voir, parce que c'est le seul endroit où on peut la réparer.
 */

import { ArrowDown, ArrowUp, Copy, Repeat, Trash2 } from 'lucide-react'

import { usePlayerStore } from '../../../store/playerStore'
import { resoudreEtapes } from '../../../store/navigation'
import type { Programme } from '../../../types'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

const BOUTON = `p-1 rounded transition-colors text-[#8b8baa] hover:text-white hover:bg-white/10 disabled:opacity-25 disabled:hover:bg-transparent ${FOCUS_RING}`

export function DerouleProgramme({ programme }: { programme: Programme | null }) {
  const songs = usePlayerStore((s) => s.songs)
  const deplacerEtape = usePlayerStore((s) => s.deplacerEtape)
  const dupliquerEtape = usePlayerStore((s) => s.dupliquerEtape)
  const retirerEtape = usePlayerStore((s) => s.retirerEtape)
  const basculerBoucleEtape = usePlayerStore((s) => s.basculerBoucleEtape)

  if (!programme) return null

  const resolues = resoudreEtapes(programme.steps, songs)

  if (resolues.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-center text-xs text-[#666688] px-6">
        Programme vide. Ajoutez des sections depuis la colonne de gauche : elles se
        joueront dans l’ordre où vous les posez.
      </div>
    )
  }

  return (
    <ol className="flex-1 overflow-y-auto p-3 flex flex-col gap-1" data-testid="deroule">
      {resolues.map(({ etape, song, section }, rang) => {
        const orpheline = !song || !section
        const nouveauChant = rang === 0 || resolues[rang - 1].etape.song_id !== etape.song_id

        return (
          <li key={etape.id} className="flex flex-col">
            {nouveauChant && (
              <div className="flex items-baseline gap-2 mt-2 first:mt-0 mb-1 px-1">
                <span className="text-[11px] font-bold text-white/90 truncate">
                  {song?.title ?? 'Chant supprimé'}
                </span>
                <span className="text-[9px] font-mono text-[#8b8baa]">{song?.key || '—'}</span>
              </div>
            )}

            <div
              className={`flex items-center gap-2 rounded px-2 py-1.5 border ${
                orpheline
                  ? 'bg-red-950/30 border-red-500/30'
                  : 'bg-[#1a1a2e] border-white/5'
              }`}
            >
              <span className="text-[9px] font-mono text-[#666688] w-5 shrink-0">{rang + 1}</span>

              <span
                className={`flex-1 text-xs font-bold uppercase tracking-wide truncate ${
                  orpheline ? 'text-red-300' : 'text-white/80'
                }`}
              >
                {section?.label ?? 'Section introuvable'}
              </span>

              {orpheline && (
                <span className="text-[9px] text-red-300/80 uppercase tracking-wider shrink-0">
                  à réparer
                </span>
              )}

              <button
                onClick={() => void basculerBoucleEtape(programme.id, etape.id)}
                aria-label={`Boucler ${section?.label ?? 'cette étape'}`}
                aria-pressed={etape.loop}
                className={`p-1 rounded transition-colors ${FOCUS_RING} ${
                  etape.loop
                    ? 'bg-emerald-600/30 text-emerald-300'
                    : 'text-[#8b8baa] hover:text-white hover:bg-white/10'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
              </button>

              <button
                onClick={() => void deplacerEtape(programme.id, etape.id, -1)}
                disabled={rang === 0}
                aria-label="Monter l’étape"
                className={BOUTON}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => void deplacerEtape(programme.id, etape.id, 1)}
                disabled={rang === resolues.length - 1}
                aria-label="Descendre l’étape"
                className={BOUTON}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => void dupliquerEtape(programme.id, etape.id)}
                aria-label="Dupliquer l’étape"
                className={BOUTON}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => void retirerEtape(programme.id, etape.id)}
                aria-label="Retirer l’étape"
                className={`p-1 rounded transition-colors text-red-400 hover:bg-red-500/20 ${FOCUS_RING}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
