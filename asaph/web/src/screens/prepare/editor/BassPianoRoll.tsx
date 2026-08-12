/**
 * Piano roll pour corriger la ligne de basse transcrite d'une mesure.
 *
 * Une ligne par demi-ton — un clavier, comme demandé — seize pas par mesure,
 * le même repère que `DrumStepGrid`. Une note a une hauteur *et* un instant :
 * contrairement à une frappe, la déplacer peut donc changer les deux à la
 * fois, ce qu'un simple glisser horizontal ne permettrait pas.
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

const NOMS_NOTES = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si']

function nomNote(midi: number): string {
  return `${NOMS_NOTES[midi % 12]}${Math.floor(midi / 12) - 1}`
}

interface BassPianoRollProps {
  ligne: BassLine
  barStart: number
  barEnd: number
  currentTime: number
  onAdd: (note: BassNote) => void
  onRemove: (note: BassNote) => void
  onMove: (note: BassNote, newTime: number, newMidi?: number) => void
}

export function BassPianoRoll({
  ligne,
  barStart,
  barEnd,
  currentTime,
  onAdd,
  onRemove,
  onMove,
}: BassPianoRollProps) {
  const [dragging, setDragging] = useState<BassNote | null>(null)

  const steps = useMemo(() => stepsInRange(barStart, barEnd, PAS_PAR_MESURE), [barStart, barEnd])
  const pasDuree = (barEnd - barStart) / PAS_PAR_MESURE

  // L'étendue affichée couvre toujours ce qui est déjà joué, avec de la marge
  // pour poser une note au-dessus ou en dessous — jamais seulement la mesure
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

  const parCase = useMemo(() => {
    const carte = new Map<string, BassNote>()
    for (const note of ligne.notes) {
      if (note.time < barStart || note.time >= barEnd) continue
      const index = nearestStep(note.time, barStart, barEnd, PAS_PAR_MESURE)
      carte.set(`${note.midi}:${index}`, note)
    }
    return carte
  }, [ligne, barStart, barEnd])

  const indexLecture =
    pasDuree > 0 && currentTime >= barStart && currentTime < barEnd
      ? Math.floor((currentTime - barStart) / pasDuree)
      : -1

  return (
    <div className="overflow-auto max-h-[55vh]">
      <table className="border-separate border-spacing-1">
        <tbody>
          {rangees.map((midi) => (
            <tr key={midi}>
              <th
                scope="row"
                className="text-left text-xs font-mono text-[#aaaacc] pr-3 whitespace-nowrap sticky left-0 bg-[#111122]"
              >
                {nomNote(midi)}
              </th>
              {steps.map((stepTime, index) => {
                const note = parCase.get(`${midi}:${index}`)
                const survolable = dragging !== null && dragging !== note
                return (
                  <td key={index} className="p-0">
                    <button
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
                          : onAdd({ time: stepTime, duration: pasDuree, midi, velocity: VELOCITE_DEFAUT })
                      }
                      aria-label={`${nomNote(midi)}, pas ${index + 1}${note ? ', jouée — cliquer pour retirer' : ', vide — cliquer pour ajouter'}`}
                      aria-pressed={note !== undefined}
                      className={`h-6 w-8 rounded-sm border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
                        note
                          ? 'bg-emerald-500 border-emerald-400 hover:bg-emerald-400'
                          : index % 4 === 0
                            ? 'bg-[#20202d] border-white/10 hover:bg-[#2a2a3a]'
                            : 'bg-[#18181f] border-white/5 hover:bg-[#242430]'
                      } ${survolable ? 'ring-1 ring-emerald-300' : ''} ${
                        indexLecture === index ? 'outline outline-1 outline-white/50' : ''
                      }`}
                    />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
