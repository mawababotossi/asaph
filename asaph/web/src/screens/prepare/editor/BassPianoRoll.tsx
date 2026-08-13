/**
 * Piano roll pour corriger la ligne de basse transcrite.
 *
 * Une ligne par demi-ton — un clavier, comme demandé — seize pas par mesure et
 * plusieurs mesures côte à côte, le même repère que `DrumStepGrid`. Une note a
 * une hauteur *et* un instant : contrairement à une frappe, la déplacer peut
 * donc changer les deux à la fois, ce qu'un simple glisser horizontal ne
 * permettrait pas.
 *
 * La largeur se partage comme sur la grille de batterie, si bien que rien ne
 * défile horizontalement. Verticalement, en revanche, le clavier garde sa
 * barre : une trentaine de demi-tons écrasés dans la hauteur d'un panneau
 * donnerait des lignes de huit pixels, où l'on ne cliquerait plus la bonne
 * note. Mieux vaut faire défiler un clavier lisible que viser au pixel.
 *
 * Les notes existantes ne sont jamais réécrites tant qu'on n'y touche pas —
 * même principe que `DrumStepGrid`, voir l'en-tête de `Transcription.ts`.
 */

import { useMemo, useState } from 'react'

import type { BassLine, BassNote } from '../../../audio/BassLine'
import { nearestStep, stepsInRange } from './bars'

const PAS_PAR_MESURE = 16
const VELOCITE_DEFAUT = 100
/** Mi grave d'une basse à quatre cordes — voir `BassNote.midi`. Repli sans étendue connue. */
const MIDI_PAR_DEFAUT = 28
/** Demi-tons de marge au-dessus et en dessous de l'étendue jouée, pour poser une note hors registre habituel. */
const MARGE_DEMI_TONS = 4

/** La colonne des noms de notes, de même largeur sur la bande des numéros et sur les lignes. */
const COLONNE_LIBELLE = 'w-14 shrink-0'

const NOMS_NOTES = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si']

function nomNote(midi: number): string {
  return `${NOMS_NOTES[midi % 12]}${Math.floor(midi / 12) - 1}`
}

interface BassPianoRollProps {
  ligne: BassLine
  /** Les mesures de la page, dans l'ordre. */
  bars: [number, number][]
  /** Numéro de la première mesure affichée, tel que la navigation le compte. */
  firstBarNumber: number
  currentTime: number
  onAdd: (note: BassNote) => void
  onRemove: (note: BassNote) => void
  onMove: (note: BassNote, newTime: number, newMidi?: number) => void
}

export function BassPianoRoll({
  ligne,
  bars,
  firstBarNumber,
  currentTime,
  onAdd,
  onRemove,
  onMove,
}: BassPianoRollProps) {
  const [dragging, setDragging] = useState<BassNote | null>(null)

  // L'étendue affichée couvre toujours ce qui est déjà joué, avec de la marge
  // pour poser une note au-dessus ou en dessous — jamais seulement la page
  // courante, sous peine de voir des lignes apparaître et disparaître en
  // changeant de mesure.
  const [bas, haut] = useMemo(() => {
    const etendue = ligne.range
    const b = (etendue?.low ?? MIDI_PAR_DEFAUT) - MARGE_DEMI_TONS
    const h = (etendue?.high ?? MIDI_PAR_DEFAUT + 12) + MARGE_DEMI_TONS
    return [Math.max(0, b), Math.min(127, h)]
  }, [ligne])
  const rangees = useMemo(
    () => Array.from({ length: haut - bas + 1 }, (_, i) => haut - i),
    [bas, haut],
  )

  // Une seule passe sur les notes pour toute la page, comme sur la batterie.
  const mesures = useMemo(() => {
    const pages = bars.map(([debut, fin]) => ({
      debut,
      fin,
      pasDuree: (fin - debut) / PAS_PAR_MESURE,
      steps: stepsInRange(debut, fin, PAS_PAR_MESURE),
      parCase: new Map<string, BassNote>(),
    }))
    for (const note of ligne.notes) {
      const mesure = pages.find((p) => note.time >= p.debut && note.time < p.fin)
      if (!mesure) continue
      mesure.parCase.set(
        `${note.midi}:${nearestStep(note.time, mesure.debut, mesure.fin, PAS_PAR_MESURE)}`,
        note,
      )
    }
    return pages
  }, [ligne, bars])

  /** Le pas sous la tête de lecture dans cette mesure, ou -1 si elle est ailleurs. */
  const pasLu = (debut: number, fin: number): number => {
    if (currentTime < debut || currentTime >= fin) return -1
    return Math.floor(((currentTime - debut) / (fin - debut)) * PAS_PAR_MESURE)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <div className="flex shrink-0 items-center gap-2">
        <div className={COLONNE_LIBELLE} />
        {mesures.map((mesure, i) => (
          <div
            key={i}
            className={`min-w-0 flex-1 text-center text-[10px] font-mono uppercase tracking-wider ${
              pasLu(mesure.debut, mesure.fin) >= 0 ? 'text-emerald-400' : 'text-[#55556e]'
            }`}
          >
            Mesure {firstBarNumber + i}
          </div>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-[2px]">
          {rangees.map((midi) => (
            <div key={midi} className="flex items-stretch gap-2">
              <div
                className={`${COLONNE_LIBELLE} flex items-center text-[11px] font-mono text-[#aaaacc]`}
              >
                {nomNote(midi)}
              </div>
              {mesures.map((mesure, iMesure) => {
                const indexLecture = pasLu(mesure.debut, mesure.fin)
                return (
                  <div
                    key={iMesure}
                    className="grid min-w-0 flex-1 gap-[2px]"
                    style={{ gridTemplateColumns: `repeat(${PAS_PAR_MESURE}, minmax(0, 1fr))` }}
                  >
                    {mesure.steps.map((stepTime, index) => {
                      const note = mesure.parCase.get(`${midi}:${index}`)
                      const survolable = dragging !== null && dragging !== note
                      return (
                        <button
                          key={index}
                          type="button"
                          draggable={note !== undefined}
                          onDragStart={() => note && setDragging(note)}
                          onDragEnd={() => setDragging(null)}
                          onDragOver={(e) => {
                            if (survolable) e.preventDefault()
                          }}
                          onDrop={() => {
                            if (survolable && dragging) onMove(dragging, stepTime, midi)
                            setDragging(null)
                          }}
                          onClick={() =>
                            note
                              ? onRemove(note)
                              : onAdd({
                                  time: stepTime,
                                  duration: mesure.pasDuree,
                                  midi,
                                  velocity: VELOCITE_DEFAUT,
                                })
                          }
                          aria-label={`${nomNote(midi)}, mesure ${firstBarNumber + iMesure}, pas ${index + 1}${note ? ', jouée — cliquer pour retirer' : ', vide — cliquer pour ajouter'}`}
                          aria-pressed={note !== undefined}
                          className={`h-5 w-full rounded-[3px] border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
                            note
                              ? 'bg-emerald-500 border-emerald-400 hover:bg-emerald-400'
                              : index % 4 === 0
                                ? 'bg-[#20202d] border-white/10 hover:bg-[#2a2a3a]'
                                : 'bg-[#18181f] border-white/5 hover:bg-[#242430]'
                          } ${survolable ? 'ring-1 ring-emerald-300' : ''} ${
                            indexLecture === index ? 'outline outline-1 outline-white/50' : ''
                          }`}
                        />
                      )
                    })}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
