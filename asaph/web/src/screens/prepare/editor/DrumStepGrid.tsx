/**
 * Grille pas-à-pas pour corriger la batterie transcrite d'une mesure.
 *
 * Une ligne par pièce du kit, seize pas par mesure — le même repère qu'une
 * boîte à rythmes classique. Chaque case porte au plus une frappe : c'est la
 * réduction que 16 pas impliquent, et deux frappes très rapprochées de la même
 * pièce tombent sur la même case plutôt que de s'empiler.
 *
 * Les frappes existantes ne sont **jamais** réécrites tant qu'on n'y touche
 * pas — `Transcription` refuse la quantification par principe (voir son
 * en-tête). Cliquer une case vide en ajoute une pile sur le pas ; cliquer une
 * case occupée retire la frappe qui s'y trouve, à son instant d'origine,
 * inchangé jusque-là.
 */

import { useMemo, useState } from 'react'

import type { DrumHit, Transcription } from '../../../audio/Transcription'
import { nearestStep, stepsInRange } from './bars'

const PAS_PAR_MESURE = 16
const VELOCITE_DEFAUT = 100

const LABELS: Record<string, string> = {
  kick: 'Grosse caisse',
  snare: 'Caisse claire',
  hihat: 'Charleston',
  ohat: 'Charley ouvert',
  crash: 'Crash',
  ride: 'Ride',
  tom: 'Tom',
  tom_low: 'Tom grave',
  tom_high: 'Tom aigu',
  rim: 'Rimshot',
  cowbell: 'Cloche',
  clap: 'Clap',
}

interface DrumStepGridProps {
  transcription: Transcription
  /** Pièces à afficher, dans l'ordre — celles du kit courant, plus celles déjà frappées. */
  pieces: string[]
  barStart: number
  barEnd: number
  currentTime: number
  onAdd: (hit: DrumHit) => void
  onRemove: (hit: DrumHit) => void
  onMove: (hit: DrumHit, newTime: number) => void
}

export function DrumStepGrid({
  transcription,
  pieces,
  barStart,
  barEnd,
  currentTime,
  onAdd,
  onRemove,
  onMove,
}: DrumStepGridProps) {
  const [dragging, setDragging] = useState<DrumHit | null>(null)

  const steps = useMemo(
    () => stepsInRange(barStart, barEnd, PAS_PAR_MESURE),
    [barStart, barEnd],
  )
  const pasDuree = (barEnd - barStart) / PAS_PAR_MESURE

  const parCase = useMemo(() => {
    const carte = new Map<string, DrumHit>()
    for (const hit of transcription.hits) {
      if (hit.time < barStart || hit.time >= barEnd) continue
      const index = nearestStep(hit.time, barStart, barEnd, PAS_PAR_MESURE)
      carte.set(`${hit.piece}:${index}`, hit)
    }
    return carte
  }, [transcription, barStart, barEnd])

  const indexLecture =
    pasDuree > 0 && currentTime >= barStart && currentTime < barEnd
      ? Math.floor((currentTime - barStart) / pasDuree)
      : -1

  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-1">
        <tbody>
          {pieces.map((piece) => (
            <tr key={piece}>
              <th
                scope="row"
                className="text-left text-xs font-bold uppercase tracking-wide text-[#aaaacc] pr-3 whitespace-nowrap"
              >
                {LABELS[piece] ?? piece}
              </th>
              {steps.map((stepTime, index) => {
                const hit = parCase.get(`${piece}:${index}`)
                const survolable = dragging !== null && dragging.piece === piece && dragging !== hit
                return (
                  <td key={index} className="p-0">
                    <button
                      type="button"
                      draggable={hit !== undefined}
                      onDragStart={() => hit && setDragging(hit)}
                      onDragEnd={() => setDragging(null)}
                      onDragOver={(e) => {
                        if (survolable) e.preventDefault()
                      }}
                      onDrop={() => {
                        if (survolable && dragging) onMove(dragging, stepTime)
                        setDragging(null)
                      }}
                      onClick={() =>
                        hit ? onRemove(hit) : onAdd({ time: stepTime, piece, velocity: VELOCITE_DEFAUT })
                      }
                      aria-label={`${LABELS[piece] ?? piece}, pas ${index + 1}${hit ? ', frappé — cliquer pour retirer' : ', vide — cliquer pour ajouter'}`}
                      aria-pressed={hit !== undefined}
                      className={`h-8 w-8 rounded-sm border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-400 ${
                        hit
                          ? 'bg-orange-500 border-orange-400 hover:bg-orange-400'
                          : index % 4 === 0
                            ? 'bg-[#20202d] border-white/10 hover:bg-[#2a2a3a]'
                            : 'bg-[#18181f] border-white/5 hover:bg-[#242430]'
                      } ${survolable ? 'ring-1 ring-orange-300' : ''} ${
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
