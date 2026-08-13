/**
 * Le setlist, en haut de PRÉPARER.
 *
 * Quand un programme est en scène, cette barre montre **ses blocs** et non la
 * bibliothèque entière : c'est le rôle qu'elle prétendait tenir depuis le
 * début, et le seul endroit de la préparation où l'on voit le culte tel qu'il
 * se déroulera. Sans programme, elle reste ce qu'elle était.
 *
 * Verrou fermé, elle *montre* tout le culte mais n'en ouvre que le voisinage :
 * on lit le déroulé entier — c'est à cela qu'il sert — et l'on ne peut partir
 * que de son premier chant, puis avancer de chant en chant. Une carte plus
 * loin s'estompe au lieu de disparaître : cacher le culte pour empêcher d'y
 * sauter reviendrait à protéger le déroulé en le rendant illisible.
 */

import { usePlayerStore } from '../../store/playerStore'
import { AlertCircle, Lock } from 'lucide-react'

import {
  blocsDuProgramme,
  etapesAtteignables,
  etapesJouables,
  indexBloc,
  programmeActif,
} from '../../store/navigation'
import type { Song } from '../../types'

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

const CARD_ACCENTS = [
  'from-blue-600/40 to-blue-900/60',
  'from-purple-600/40 to-purple-900/60',
  'from-emerald-600/40 to-emerald-900/60',
  'from-amber-600/40 to-amber-900/60',
  'from-rose-600/40 to-rose-900/60',
  'from-cyan-600/40 to-cyan-900/60',
  'from-indigo-600/40 to-indigo-900/60',
  'from-orange-600/40 to-orange-900/60',
]

/** Placeholder circular icon for transitions between songs */
function TransitionIcon() {
  return (
    <div className="w-5 h-5 bg-[#1a1a33] border border-[#333355] flex items-center justify-center shrink-0 shadow-sm z-10 -mx-1">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#8b8bcc" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12h14M12 5l7 7-7 7"/>
      </svg>
    </div>
  )
}

export function SetlistBar() {
  const loadSong = usePlayerStore(state => state.loadSong)
  const allerAEtape = usePlayerStore(state => state.allerAEtape)
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const programmes = usePlayerStore(state => state.programmes)
  const programmeActifId = usePlayerStore(state => state.programmeActifId)
  // Une seule source d'objets `Song` dans toute l'application : la bibliothèque
  // du store. Une copie locale se serait figée au premier affichage et aurait
  // rechargé les chants avec un mixage périmé.
  const bibliotheque = usePlayerStore(state => state.songs)
  const etapeCouranteId = usePlayerStore(state => state.etapeCouranteId)
  const verrouille = usePlayerStore(state => state.programmeVerrouille)

  const enScene = programmeActif(programmes, programmeActifId)
  const blocs = enScene ? blocsDuProgramme(enScene.steps, bibliotheque) : []

  const songs = blocs.length > 0
    ? blocs.map(bloc => bloc.song)
    : bibliotheque.filter(s => s.status === 'ready' || s.status === 'error')

  // Les mêmes étapes ouvertes que partout ailleurs : le store refuserait de
  // toute façon, mais une carte qu'on peut cliquer sans que rien ne se passe
  // se lit comme une panne.
  const ouvertes = new Set(
    enScene && verrouille
      ? etapesAtteignables(
          etapesJouables(enScene.steps, bibliotheque),
          etapeCouranteId,
        ).map(e => e.etape.id)
      : [],
  )
  // Le bloc qu'on est en train de jouer ne se ferme jamais : on y est déjà, et
  // le barrer serait annoncer une interdiction là où il n'y a rien à demander.
  // Le cliquer ne fait rien non plus — le début du chant peut être plusieurs
  // étapes en arrière, ce que le verrou refuse comme n'importe quel saut.
  const blocCourant = indexBloc(blocs, etapeCouranteId)
  const horsPortee = (rang: number): boolean =>
    blocs.length > 0 &&
    verrouille &&
    rang !== blocCourant &&
    !ouvertes.has(blocs[rang].etapes[0].etape.id)

  const handleSelect = async (song: Song, rang: number) => {
    if (song.status !== 'ready') return
    // Un chant repris forme un second bloc : c'est le bloc cliqué qu'on veut,
    // pas le premier passage du même chant.
    if (blocs.length > 0) {
      if (verrouille && rang === blocCourant) return
      allerAEtape(blocs[rang].etapes[0].etape.id)
      return
    }
    if (song.id === currentSongId) return
    await loadSong(song)
  }

  if (songs.length === 0) return null

  return (
    <div className="flex items-center px-4 py-2 bg-[#0e0e1c] border-b border-white/5 overflow-x-auto shrink-0 select-none">
      {songs.map((song, i) => {
        const isActive = song.id === currentSongId
        const isError = song.status === 'error'
        const ferme = horsPortee(i)
        const accent = isError ? 'from-red-900/40 to-red-950/60' : CARD_ACCENTS[i % CARD_ACCENTS.length]

        return (
          // La clé porte le rang : un chant repris forme deux cartes, et deux
          // cartes qui partagent une clé se confondraient au réordonnancement.
          <div key={`${song.id}-${i}`} className="flex items-center shrink-0">
            {/* Show transition icon between cards */}
            {i > 0 && <TransitionIcon />}

            <button
              onClick={() => handleSelect(song, i)}
              disabled={isError || ferme}
              title={
                ferme
                  ? `${song.title} — le déroulé est verrouillé, le culte suit son ordre`
                  : song.title
              }
              className={`group relative flex items-center gap-3 shrink-0 px-3 py-2 min-w-[180px] max-w-[240px] transition-all overflow-hidden ${FOCUS_RING} ${
                isActive
                  ? 'ring-1 ring-emerald-500/50 shadow-lg shadow-emerald-900/20'
                  : isError
                     ? 'opacity-50 cursor-not-allowed'
                     : ferme
                       ? 'opacity-30 cursor-not-allowed'
                       : 'hover:ring-1 hover:ring-white/10 opacity-80 hover:opacity-100'
              }`}
            >
              <div className={`absolute inset-0 bg-gradient-to-br ${accent} ${isActive ? 'opacity-100' : 'opacity-60 group-hover:opacity-80'} transition-opacity`} />

              <div className="relative z-10 flex items-center gap-2.5 w-full">
                <div className={`h-11 w-11 shrink-0 flex items-center justify-center shadow-inner ${isActive ? 'bg-black/40' : 'bg-black/20'}`}>
                  {isActive ? (
                    <span className="text-emerald-400 text-lg">▶</span>
                  ) : isError ? (
                    <AlertCircle className="h-5 w-5 text-red-400" />
                  ) : ferme ? (
                    // Le rang cède la place au cadenas : le numéro dit où l'on
                    // en serait, le cadenas dit pourquoi on n'y va pas.
                    <Lock className="h-4 w-4 text-white/40" />
                  ) : (
                    <span className="text-white/60 font-bold font-mono text-sm">{i+1}</span>
                  )}
                </div>

                <div className="flex flex-col items-start min-w-0 flex-1">
                  <span className={`text-[11px] font-bold leading-tight truncate w-full text-left ${isActive ? 'text-white' : 'text-white/90'}`}>
                    {song.title}
                  </span>
                  <div className="flex items-center justify-between w-full mt-1">
                     <span className={`text-[9px] font-mono leading-tight px-1 bg-black/20 ${isActive ? 'text-emerald-300' : 'text-white/50'}`}>
                        KEY: {song.key || '-'}
                     </span>
                     <span className={`text-[9px] font-mono leading-tight px-1 bg-black/20 ${isActive ? 'text-emerald-300' : 'text-white/50'}`}>
                        BPM: {song.bpm ? Math.round(song.bpm) : '-'}
                     </span>
                  </div>
                </div>
              </div>
            </button>
          </div>
        )
      })}
    </div>
  )
}
