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
 *
 * ## Deux gestes à la molette
 *
 * Sur une note posée, la molette dose la nuance ; la molette **Alt** enfoncé la
 * transpose d'une octave. La seconde répare le raté le plus courant de crepe :
 * la bonne note, douze demi-tons trop haut ou trop bas. Les deux se font au
 * survol, sans focus — une case occupée ne peut pas prendre le focus au clic,
 * puisque cliquer la retire. `PageUp`/`PageDown` restent le chemin au clavier.
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import type { BassLine, BassNote } from '../../../audio/BassLine'
import { CONFIANCE_DOUTEUSE, VELOCITE_MAX } from '../../../audio/Transcription'
import { BandeDesMesures } from './BandeDesMesures'
import { nearestStep, stepsInRange } from './bars'

const PAS_PAR_MESURE = 16
const VELOCITE_DEFAUT = 100
/** Ce qu'un cran de molette ajoute ou retire à une vélocité — voir `DrumStepGrid`. */
const PAS_DE_VELOCITE = 5
/** Une octave, en demi-tons. Le saut que crepe rate le plus souvent. */
const OCTAVE = 12

/** Opacité d'une case, de la nuance la plus faible à la plus forte. */
function opacitePour(velocity: number): number {
  return 0.35 + 0.65 * (velocity / VELOCITE_MAX)
}

/**
 * La détection doutait-elle de cette note ? Même liseré blanc en pointillés
 * que sur la grille de batterie, même seuil, même extinction au premier
 * geste — voir `douteuse` dans `DrumStepGrid`.
 */
function douteuse(note: BassNote | undefined): boolean {
  return note?.confidence !== undefined && note.confidence < CONFIANCE_DOUTEUSE
}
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
  /** Change la force d'une note déjà posée — la molette, sur une case occupée. */
  onSetVelocity: (note: BassNote, velocity: number) => void
  /** Joue la note sur l'instant, à la vélocité qu'on est en train de poser ou de retirer. */
  onAudition: (midi: number, velocity: number) => void
  /** La mesure au presse-papiers, ou `null` — voir `BandeDesMesures`. */
  copiedBar: [number, number] | null
  onCopyBar: (bar: [number, number]) => void
  onPasteBar: (cible: [number, number]) => void
}

export function BassPianoRoll({
  ligne,
  bars,
  firstBarNumber,
  currentTime,
  onAdd,
  onRemove,
  onMove,
  onSetVelocity,
  onAudition,
  copiedBar,
  onCopyBar,
  onPasteBar,
}: BassPianoRollProps) {
  const [dragging, setDragging] = useState<BassNote | null>(null)
  const defilement = useRef<HTMLDivElement>(null)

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

  /** Les mêmes notes, retrouvables depuis le DOM — voir l'écouteur de molette. */
  const parCle = useMemo(() => {
    const index = new Map<string, BassNote>()
    mesures.forEach((mesure, iMesure) => {
      for (const [cle, note] of mesure.parCase) index.set(`${iMesure}:${cle}`, note)
    })
    return index
  }, [mesures])

  /** La note transposée d'une octave, ou `null` si l'on sortirait de l'étendue MIDI. */
  const octave = (note: BassNote, sens: 1 | -1): number | null => {
    const vise = note.midi + sens * OCTAVE
    return vise >= 0 && vise <= 127 ? vise : null
  }

  const transposer = (note: BassNote, sens: 1 | -1): void => {
    const vise = octave(note, sens)
    if (vise === null) return
    onMove(note, note.time, vise)
    onAudition(vise, note.velocity)
  }

  // `onWheel` de React est **passif** : on ne peut pas y retenir le défilement
  // du clavier, qui emporterait la case sous le curseur dès le premier cran et
  // rendrait le geste inutilisable. D'où un écouteur natif, unique, posé sur le
  // conteneur qui défile — la case se retrouve ensuite par délégation.
  useEffect(() => {
    const conteneur = defilement.current
    if (!conteneur) return

    const surMolette = (e: WheelEvent) => {
      const cible = (e.target as HTMLElement | null)?.closest('[data-note]')
      const note = parCle.get(cible?.getAttribute('data-note') ?? '')
      if (!note) return
      e.preventDefault()

      if (e.altKey) {
        transposer(note, e.deltaY < 0 ? 1 : -1)
        return
      }
      const vise = note.velocity + (e.deltaY < 0 ? PAS_DE_VELOCITE : -PAS_DE_VELOCITE)
      const velocity = Math.min(VELOCITE_MAX, Math.max(1, vise))
      if (velocity === note.velocity) return
      onSetVelocity(note, velocity)
      onAudition(note.midi, velocity)
    }

    conteneur.addEventListener('wheel', surMolette, { passive: false })
    return () => conteneur.removeEventListener('wheel', surMolette)
    // `transposer` se referme sur `onMove` et `onAudition`, déjà dans les
    // dépendances ; le lister lui-même ferait repartir l'effet à chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parCle, onSetVelocity, onAudition, onMove])

  /** Le pas sous la tête de lecture dans cette mesure, ou -1 si elle est ailleurs. */
  const pasLu = (debut: number, fin: number): number => {
    if (currentTime < debut || currentTime >= fin) return -1
    return Math.floor(((currentTime - debut) / (fin - debut)) * PAS_PAR_MESURE)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <BandeDesMesures
        bars={bars}
        firstBarNumber={firstBarNumber}
        currentTime={currentTime}
        colonneLibelle={COLONNE_LIBELLE}
        classeActive="text-emerald-400"
        copiedBar={copiedBar}
        onCopyBar={onCopyBar}
        onPasteBar={onPasteBar}
      />

      <div ref={defilement} className="min-h-0 flex-1 overflow-y-auto">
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
                          onClick={() => {
                            onAudition(midi, note?.velocity ?? VELOCITE_DEFAUT)
                            if (note) {
                              onRemove(note)
                            } else {
                              onAdd({
                                time: stepTime,
                                duration: mesure.pasDuree,
                                midi,
                                velocity: VELOCITE_DEFAUT,
                              })
                            }
                          }}
                          onKeyDown={(e) => {
                            if (!note || (e.key !== 'PageUp' && e.key !== 'PageDown')) return
                            e.preventDefault()
                            transposer(note, e.key === 'PageUp' ? 1 : -1)
                          }}
                          data-note={note ? `${iMesure}:${midi}:${index}` : undefined}
                          aria-label={`${nomNote(midi)}, mesure ${firstBarNumber + iMesure}, pas ${index + 1}${note ? `, jouée à ${note.velocity}${douteuse(note) ? ', détection incertaine' : ''} — cliquer pour retirer, molette pour doser, Alt+molette pour l’octave` : ', vide — cliquer pour ajouter'}`}
                          aria-keyshortcuts={note ? 'PageUp PageDown' : undefined}
                          aria-pressed={note !== undefined}
                          style={note ? { opacity: opacitePour(note.velocity) } : undefined}
                          className={`h-5 w-full rounded-[3px] border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
                            note
                              ? douteuse(note)
                                ? 'bg-emerald-500 border-dashed border-white/80 hover:bg-emerald-400'
                                : 'bg-emerald-500 border-emerald-400 hover:bg-emerald-400'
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
