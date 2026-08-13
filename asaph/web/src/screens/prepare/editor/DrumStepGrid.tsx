/**
 * Grille pas-à-pas pour corriger la batterie transcrite.
 *
 * Une ligne par pièce du kit, seize pas par mesure — le même repère qu'une
 * boîte à rythmes classique — et plusieurs mesures côte à côte, parce qu'un
 * motif de batterie ne se juge pas mesure par mesure : une caisse claire
 * déplacée s'entend contre celles qui l'entourent. Chaque case porte au plus
 * une frappe : c'est la réduction que 16 pas impliquent, et deux frappes très
 * rapprochées de la même pièce tombent sur la même case plutôt que de
 * s'empiler.
 *
 * ## Rien ne défile
 *
 * Les cases n'ont pas de taille propre : elles se partagent la largeur et la
 * hauteur qu'on leur donne. Une grille qui déborde obligerait à faire défiler
 * pour voir la fin de ce qu'on écoute — soit à corriger à l'aveugle la moitié
 * du temps. Elles rétrécissent donc plutôt que de sortir du cadre, y compris
 * quand la transcription a frappé des pièces absentes du kit et que les lignes
 * se multiplient.
 *
 * ## Sans tableau
 *
 * Des `div` en flex, et non un `<table>` : les cellules d'un tableau se
 * dimensionnent sur leur contenu, ce qui est exactement ce qu'il ne faut pas
 * ici. Rien n'est perdu pour autant — chaque case est un bouton dont le nom
 * accessible dit la pièce, la mesure et le pas, ce qu'un en-tête de ligne ne
 * disait qu'à moitié.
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

/** La colonne des noms de pièces, de même largeur sur la bande des numéros et sur les lignes. */
const COLONNE_LIBELLE = 'w-24 shrink-0'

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
  /** Les mesures de la page, dans l'ordre. */
  bars: [number, number][]
  /** Numéro de la première mesure affichée, tel que la navigation le compte. */
  firstBarNumber: number
  currentTime: number
  onAdd: (hit: DrumHit) => void
  onRemove: (hit: DrumHit) => void
  onMove: (hit: DrumHit, newTime: number) => void
}

export function DrumStepGrid({
  transcription,
  pieces,
  bars,
  firstBarNumber,
  currentTime,
  onAdd,
  onRemove,
  onMove,
}: DrumStepGridProps) {
  const [dragging, setDragging] = useState<DrumHit | null>(null)

  // Une seule passe sur les frappes pour toute la page : la transcription en
  // compte quelques milliers, et les relire pour chacune des quatre mesures
  // serait quatre fois le même travail à chaque frappe posée.
  const mesures = useMemo(() => {
    const pages = bars.map(([debut, fin]) => ({
      debut,
      fin,
      steps: stepsInRange(debut, fin, PAS_PAR_MESURE),
      parCase: new Map<string, DrumHit>(),
    }))
    for (const hit of transcription.hits) {
      const mesure = pages.find((p) => hit.time >= p.debut && hit.time < p.fin)
      if (!mesure) continue
      mesure.parCase.set(
        `${hit.piece}:${nearestStep(hit.time, mesure.debut, mesure.fin, PAS_PAR_MESURE)}`,
        hit,
      )
    }
    return pages
  }, [transcription, bars])

  /** Le pas sous la tête de lecture dans cette mesure, ou -1 si elle est ailleurs. */
  const pasLu = (debut: number, fin: number): number => {
    if (currentTime < debut || currentTime >= fin) return -1
    return Math.floor(((currentTime - debut) / (fin - debut)) * PAS_PAR_MESURE)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      {/* La bande des numéros : sans elle, quatre mesures identiques à l'œil ne
          se distinguent plus une fois qu'on a quitté la barre de navigation. */}
      <div className="flex shrink-0 items-center gap-2">
        <div className={COLONNE_LIBELLE} />
        {mesures.map((mesure, i) => (
          <div
            key={i}
            className={`min-w-0 flex-1 text-center text-[10px] font-mono uppercase tracking-wider ${
              pasLu(mesure.debut, mesure.fin) >= 0 ? 'text-orange-400' : 'text-[#55556e]'
            }`}
          >
            Mesure {firstBarNumber + i}
          </div>
        ))}
      </div>

      {pieces.map((piece) => (
        <div key={piece} className="flex min-h-0 flex-1 items-stretch gap-2">
          <div
            className={`${COLONNE_LIBELLE} flex items-center truncate text-[11px] font-bold uppercase tracking-wide text-[#aaaacc]`}
            title={LABELS[piece] ?? piece}
          >
            {LABELS[piece] ?? piece}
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
                  const hit = mesure.parCase.get(`${piece}:${index}`)
                  const survolable = dragging !== null && dragging.piece === piece && dragging !== hit
                  return (
                    <button
                      key={index}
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
                      aria-label={`${LABELS[piece] ?? piece}, mesure ${firstBarNumber + iMesure}, pas ${index + 1}${hit ? ', frappé — cliquer pour retirer' : ', vide — cliquer pour ajouter'}`}
                      aria-pressed={hit !== undefined}
                      className={`h-full min-h-[12px] w-full rounded-[3px] border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-400 ${
                        hit
                          ? 'bg-orange-500 border-orange-400 hover:bg-orange-400'
                          : index % 4 === 0
                            ? 'bg-[#20202d] border-white/10 hover:bg-[#2a2a3a]'
                            : 'bg-[#18181f] border-white/5 hover:bg-[#242430]'
                      } ${survolable ? 'ring-1 ring-orange-300' : ''} ${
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
  )
}
