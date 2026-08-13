/**
 * La colonne d'où viennent les étapes : les chants, et leurs sections.
 *
 * Un chant se déplie sur ses sections, et chaque section s'ajoute d'un clic à la
 * fin du déroulé. Ajouter à la fin plutôt qu'à un rang choisi : on compose un
 * culte dans l'ordre où on le chantera, et les rares corrections passent par les
 * flèches de la colonne d'à côté.
 */

import { useState } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'

import { usePlayerStore } from '../../../store/playerStore'
import type { Programme, Song } from '../../../types'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

export function BibliothequeProgramme({ programme }: { programme: Programme | null }) {
  const songs = usePlayerStore((s) => s.songs)
  const ajouterEtapes = usePlayerStore((s) => s.ajouterEtapes)
  const [deplie, setDeplie] = useState<string | null>(null)

  const jouables = songs.filter((s) => s.status === 'ready')

  const ajouter = (song: Song, sectionIds: string[]) => {
    if (!programme) return
    void ajouterEtapes(
      programme.id,
      sectionIds.map((section_id) => ({ song_id: song.id, section_id })),
    )
  }

  if (jouables.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-center text-xs text-[#666688] px-6">
        Aucun chant prêt. Importez-en depuis la bibliothèque.
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-1.5">
      {jouables.map((song) => {
        const ouvert = deplie === song.id
        return (
          <div key={song.id} className="bg-[#1a1a2e] rounded border border-white/5">
            <div className="flex items-center gap-2 p-2">
              <button
                onClick={() => setDeplie(ouvert ? null : song.id)}
                aria-expanded={ouvert}
                aria-label={`Sections de ${song.title}`}
                className={`flex-1 flex items-center gap-2 min-w-0 text-left rounded ${FOCUS_RING}`}
              >
                {ouvert ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#8b8baa] shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#8b8baa] shrink-0" />
                )}
                <span className="text-xs font-bold text-white/90 truncate">{song.title}</span>
                <span className="text-[9px] font-mono text-[#8b8baa] shrink-0">
                  {song.key || '—'} · {song.sections.length} sect.
                </span>
              </button>

              <button
                onClick={() => ajouter(song, song.sections.map((s) => s.id))}
                disabled={!programme || song.sections.length === 0}
                aria-label={`Ajouter tout ${song.title} au programme`}
                className={`text-[9px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/40 transition-colors disabled:opacity-30 ${FOCUS_RING}`}
              >
                Tout
              </button>
            </div>

            {ouvert && (
              <div className="px-2 pb-2 flex flex-wrap gap-1.5">
                {song.sections.length === 0 && (
                  <span className="text-[10px] text-[#666688]">Ce chant n’a pas de sections.</span>
                )}
                {song.sections.map((section) => (
                  <button
                    key={section.id}
                    onClick={() => ajouter(song, [section.id])}
                    disabled={!programme}
                    aria-label={`Ajouter ${section.label} au programme`}
                    className={`flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded bg-[#2a2a4a] text-white/80 hover:bg-[#333355] transition-colors disabled:opacity-30 ${FOCUS_RING}`}
                  >
                    <Plus className="h-3 w-3" />
                    {section.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
