/**
 * Panneau de correction manuelle de la batterie ou de la basse transcrite.
 *
 * Calqué sur `SettingsPanel` : overlay plein écran, monté sans condition dans
 * l'écran de préparation et qui s'efface lui-même tant que rien n'est ouvert
 * — c'est `editingKind`, dans `kitSlice`, qui pilote sa présence, pas un état
 * local. Le point d'entrée est le bouton crayon de `ChannelStrip`.
 *
 * Le panneau ne connaît que la navigation (section, mesure, transport) ; la
 * grille elle-même — pas-à-pas pour la batterie, piano roll pour la basse —
 * vit dans son propre composant.
 */

import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'

import { kitParId } from '../../../audio/kits'
import { usePlayerStore } from '../../../store/playerStore'
import { barsForRange } from './bars'
import { BassPianoRoll } from './BassPianoRoll'
import { DrumStepGrid } from './DrumStepGrid'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-400'

export function TranscriptionEditorPanel() {
  const editingKind = usePlayerStore((s) => s.editingKind)
  const drumsWorking = usePlayerStore((s) => s.drumsWorking)
  const bassWorking = usePlayerStore((s) => s.bassWorking)
  const editingDirty = usePlayerStore((s) => s.editingDirty)
  const savingEdit = usePlayerStore((s) => s.savingEdit)
  const closeTranscriptionEditor = usePlayerStore((s) => s.closeTranscriptionEditor)
  const saveTranscriptionEdit = usePlayerStore((s) => s.saveTranscriptionEdit)
  const forcingChordFallback = usePlayerStore((s) => s.forcingChordFallback)
  const chordFallbackError = usePlayerStore((s) => s.chordFallbackError)
  const forceBassChordFallback = usePlayerStore((s) => s.forceBassChordFallback)
  const addDrumHit = usePlayerStore((s) => s.addDrumHit)
  const removeDrumHit = usePlayerStore((s) => s.removeDrumHit)
  const moveDrumHit = usePlayerStore((s) => s.moveDrumHit)
  const addBassNote = usePlayerStore((s) => s.addBassNote)
  const removeBassNote = usePlayerStore((s) => s.removeBassNote)
  const moveBassNote = usePlayerStore((s) => s.moveBassNote)

  const sections = usePlayerStore((s) => s.currentSongSections)
  const beatGrid = usePlayerStore((s) => s.beatGrid)
  const duration = usePlayerStore((s) => s.duration)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const seek = usePlayerStore((s) => s.seek)
  const loopMode = usePlayerStore((s) => s.loopMode)
  const setLoopMode = usePlayerStore((s) => s.setLoopMode)
  const setCustomLoop = usePlayerStore((s) => s.setCustomLoop)
  const drumKitId = usePlayerStore((s) => s.settings.drum_kit)

  const [sectionId, setSectionId] = useState<string | null>(null)
  const [barIndex, setBarIndex] = useState(0)
  // Revient à la première mesure d'une nouvelle section pendant le rendu,
  // plutôt que dans un effet : rester sur l'index précédent risquerait de
  // pointer au-delà de ce que la nouvelle section contient.
  const [sectionDeLaMesure, setSectionDeLaMesure] = useState(sectionId)
  if (sectionId !== sectionDeLaMesure) {
    setSectionDeLaMesure(sectionId)
    setBarIndex(0)
  }

  const section = sections.find((s) => s.id === sectionId) ?? null
  const fenetreDebut = section ? section.start : 0
  const fenetreFin = section ? section.end : duration

  const mesures = useMemo(
    () => barsForRange(beatGrid, fenetreDebut, fenetreFin),
    [beatGrid, fenetreDebut, fenetreFin],
  )
  const mesure = mesures[Math.min(barIndex, mesures.length - 1)] ?? null

  const pieces = useMemo(() => {
    const kit = kitParId(drumKitId)
    const dejaFrappees = drumsWorking?.pieces ?? []
    return [...new Set([...Object.keys(kit.pieces), ...dejaFrappees])]
  }, [drumKitId, drumsWorking])

  // Échap ferme le panneau, comme SettingsPanel.
  useEffect(() => {
    const fermerSurEchap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeTranscriptionEditor()
    }
    window.addEventListener('keydown', fermerSurEchap)
    return () => window.removeEventListener('keydown', fermerSurEchap)
  }, [closeTranscriptionEditor])

  // Boucler sur la mesure affichée pendant qu'on la corrige : la déplacer
  // avec la navigation évite de chercher la bonne mesure à l'oreille à chaque
  // essai. Dépend des bornes, pas de la référence `mesure` — sinon l'effet
  // repartirait à chaque rendu, `mesures` étant recalculé à chaque fois.
  const mesureDebut = mesure?.[0]
  const mesureFin = mesure?.[1]
  useEffect(() => {
    if (loopMode === 'custom' && mesureDebut !== undefined && mesureFin !== undefined) {
      setCustomLoop(mesureDebut, mesureFin)
    }
  }, [loopMode, mesureDebut, mesureFin, setCustomLoop])

  if (!editingKind) return null

  const titre = editingKind === 'drums' ? 'Batterie' : 'Basse'

  const fermer = () => {
    setLoopMode('off')
    closeTranscriptionEditor()
  }

  const ecouterLaMesure = () => {
    if (isPlaying) {
      void togglePlay()
      return
    }
    if (mesure) seek(mesure[0])
    void togglePlay()
  }

  const forcerLeFiletDAccords = () => {
    if (
      !confirm(
        'Remplace toute la basse transcrite par la fondamentale de chaque accord ' +
        'détecté — pas une vraie ligne jouée. Écrase aussi les corrections en cours ' +
        'sur ce chant. Continuer ?',
      )
    ) {
      return
    }
    void forceBassChordFallback()
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6">
      <div className="bg-[#111122] border border-white/10 rounded-lg shadow-2xl w-full max-w-5xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-white/5 bg-[#1a1a2e] rounded-t-lg">
          <h2 className="text-white font-bold tracking-wider uppercase text-sm">
            Correction — {titre}
          </h2>
          <button
            onClick={fermer}
            aria-label="Fermer"
            className={`text-[#8b8baa] hover:text-white transition-colors rounded ${FOCUS_RING}`}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-white/5 bg-[#151522] text-xs">
          <select
            value={sectionId ?? ''}
            onChange={(e) => setSectionId(e.target.value || null)}
            className={`bg-[#20202d] border border-white/10 rounded px-2 py-1 text-white ${FOCUS_RING}`}
          >
            <option value="">Chant entier</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setBarIndex((i) => Math.max(0, i - 1))}
              disabled={barIndex === 0}
              aria-label="Mesure précédente"
              className={`px-2 py-1 rounded bg-[#20202d] text-white disabled:opacity-30 ${FOCUS_RING}`}
            >
              ◀
            </button>
            <span className="text-[#aaaacc] w-24 text-center">
              Mesure {mesures.length > 0 ? barIndex + 1 : 0} / {mesures.length}
            </span>
            <button
              type="button"
              onClick={() => setBarIndex((i) => Math.min(mesures.length - 1, i + 1))}
              disabled={barIndex >= mesures.length - 1}
              aria-label="Mesure suivante"
              className={`px-2 py-1 rounded bg-[#20202d] text-white disabled:opacity-30 ${FOCUS_RING}`}
            >
              ▶
            </button>
          </div>

          <button
            type="button"
            onClick={ecouterLaMesure}
            className={`px-3 py-1 rounded bg-[#20202d] text-white ${FOCUS_RING}`}
          >
            {isPlaying ? 'Pause' : 'Écouter la mesure'}
          </button>

          <button
            type="button"
            onClick={() => setLoopMode(loopMode === 'custom' ? 'off' : 'custom')}
            aria-pressed={loopMode === 'custom'}
            className={`px-3 py-1 rounded ${
              loopMode === 'custom' ? 'bg-orange-500 text-black' : 'bg-[#20202d] text-white'
            } ${FOCUS_RING}`}
          >
            Boucler
          </button>

          {!beatGrid && (
            <span className="text-amber-400">
              Pas de grille rythmique : les pas ne sont pas alignés sur le tempo.
            </span>
          )}
        </div>

        <div className="flex-1 overflow-auto p-5">
          {!mesure ? (
            <p className="text-sm text-[#8b8baa]">Rien à corriger sur cette étendue.</p>
          ) : editingKind === 'drums' ? (
            !drumsWorking ? (
              <p className="text-sm text-[#8b8baa]">Transcription indisponible.</p>
            ) : (
              <DrumStepGrid
                transcription={drumsWorking}
                pieces={pieces}
                barStart={mesure[0]}
                barEnd={mesure[1]}
                currentTime={currentTime}
                onAdd={addDrumHit}
                onRemove={removeDrumHit}
                onMove={moveDrumHit}
              />
            )
          ) : !bassWorking ? (
            <p className="text-sm text-[#8b8baa]">Transcription indisponible.</p>
          ) : (
            <BassPianoRoll
              ligne={bassWorking}
              barStart={mesure[0]}
              barEnd={mesure[1]}
              currentTime={currentTime}
              onAdd={addBassNote}
              onRemove={removeBassNote}
              onMove={moveBassNote}
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-2 p-4 border-t border-white/5 bg-[#151522] rounded-b-lg">
          <div className="flex items-center gap-3 min-w-0">
            {editingKind === 'bass' && (
              <button
                type="button"
                onClick={forcerLeFiletDAccords}
                disabled={forcingChordFallback}
                title="Remplace la basse par la fondamentale de chaque accord détecté — un dernier recours à juger à l'oreille, pas une redétection"
                className={`px-3 py-2 rounded text-xs font-bold text-[#aaaacc] border border-white/10 hover:text-white hover:border-white/20 disabled:opacity-40 ${FOCUS_RING}`}
              >
                {forcingChordFallback ? 'Filet d’accords…' : 'Forcer le filet d’accords'}
              </button>
            )}
            {chordFallbackError && (
              <span className="text-xs text-amber-400 truncate" title={chordFallbackError}>
                {chordFallbackError}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fermer}
              className={`px-4 py-2 rounded text-sm text-[#aaaacc] hover:text-white ${FOCUS_RING}`}
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={() => void saveTranscriptionEdit()}
              disabled={!editingDirty || savingEdit}
              className={`px-4 py-2 rounded text-sm font-bold bg-orange-500 text-black disabled:opacity-40 ${FOCUS_RING}`}
            >
              {savingEdit ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
