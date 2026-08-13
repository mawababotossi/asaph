/**
 * Panneau de correction manuelle de la batterie ou de la basse transcrite.
 *
 * Calqué sur `SettingsPanel` : overlay plein écran, monté sans condition dans
 * l'écran de préparation et qui s'efface lui-même tant que rien n'est ouvert
 * — c'est `editingKind`, dans `kitSlice`, qui pilote sa présence, pas un état
 * local. Le point d'entrée est le bouton crayon de `ChannelStrip`.
 *
 * Le panneau ne connaît que la navigation (page de mesures, écoute, boucle) ;
 * la grille elle-même — pas-à-pas pour la batterie, piano roll pour la basse —
 * vit dans son propre composant.
 *
 * ## Corriger, c'est écouter
 *
 * Trois choix découlent de là, et tous les trois coûtent de la place à
 * l'écran :
 *
 * - On affiche **une page de plusieurs mesures**, quatre par défaut. Une
 *   frappe déplacée ne se juge pas seule : elle se juge contre le motif qui
 *   l'entoure, et une phrase de batterie en fait rarement moins de quatre.
 * - **Écouter** et **Boucler** portent sur la page entière, pas sur une
 *   mesure. Boucler quatre mesures laisse le temps d'entendre ce qui cloche ;
 *   boucler une mesure de deux secondes donne un bégaiement.
 * - La bascule **Original / Correction** est ici, et pas seulement sur la
 *   tranche de mixage. Éditer sans avoir basculé sur le kit est muet — c'est
 *   voulu, `kitSlice` ne monte pas le moteur de force — mais il fallait alors
 *   fermer l'éditeur pour s'entendre corriger.
 */

import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'

import { kitParId } from '../../../audio/kits'
import { usePlayerStore } from '../../../store/playerStore'
import { barWindow, barsForRange } from './bars'
import { BassPianoRoll } from './BassPianoRoll'
import { DrumStepGrid } from './DrumStepGrid'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-400'

/** Les tailles de page proposées, et celle qu'on prend sans rien demander. */
const TAILLES_DE_PAGE = [1, 2, 4] as const
const TAILLE_PAR_DEFAUT = 4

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

  const drumSource = usePlayerStore((s) => s.drumSource)
  const bassSource = usePlayerStore((s) => s.bassSource)
  const setDrumSource = usePlayerStore((s) => s.setDrumSource)
  const setBassSource = usePlayerStore((s) => s.setBassSource)
  const kitLoading = usePlayerStore((s) => s.kitLoading)
  const bassLoading = usePlayerStore((s) => s.bassLoading)
  const comparing = usePlayerStore((s) => s.comparing)
  const setComparing = usePlayerStore((s) => s.setComparing)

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
  const [tailleDePage, setTailleDePage] = useState<number>(TAILLE_PAR_DEFAUT)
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
  const page = useMemo(
    () => barWindow(mesures, barIndex, tailleDePage),
    [mesures, barIndex, tailleDePage],
  )

  // La page tourne quand la lecture entre dans la suivante : sans cela, on
  // regarde quatre mesures en en écoutant quatre autres. Seulement vers
  // l'avant, et seulement sur la page immédiatement suivante — feuilleter à la
  // main pendant que ça joue reste possible, la lecture ne rappelle pas à elle.
  //
  // Pendant le rendu, comme le retour à la première mesure ci-dessus : c'est un
  // état dérivé de la position de lecture, et un effet ferait afficher une
  // première fois la page qu'on quitte.
  const premiereDeLaPage = page?.first ?? 0
  const pageSuivante = mesures[premiereDeLaPage + tailleDePage]
  if (
    isPlaying &&
    pageSuivante &&
    currentTime >= pageSuivante[0] &&
    currentTime < pageSuivante[1]
  ) {
    setBarIndex(premiereDeLaPage + tailleDePage)
  }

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

  // Boucler sur la page affichée pendant qu'on la corrige : la déplacer avec
  // la navigation évite de chercher le bon passage à l'oreille à chaque essai.
  // Dépend des bornes, pas de la référence `page` — sinon l'effet repartirait à
  // chaque rendu, `mesures` étant recalculé à chaque fois.
  const pageDebut = page?.start
  const pageFin = page?.end
  useEffect(() => {
    if (loopMode === 'custom' && pageDebut !== undefined && pageFin !== undefined) {
      setCustomLoop(pageDebut, pageFin)
    }
  }, [loopMode, pageDebut, pageFin, setCustomLoop])

  if (!editingKind) return null

  const titre = editingKind === 'drums' ? 'Batterie' : 'Basse'
  const surLaCorrection = editingKind === 'drums' ? drumSource === 'kit' : bassSource === 'kit'
  const chargement = editingKind === 'drums' ? kitLoading : bassLoading
  const changerSource = editingKind === 'drums' ? setDrumSource : setBassSource

  const fermer = () => {
    setLoopMode('off')
    closeTranscriptionEditor()
  }

  const ecouterLaPage = () => {
    if (isPlaying) {
      void togglePlay()
      return
    }
    if (page) seek(page.start)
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

  const derniere = premiereDeLaPage + tailleDePage >= mesures.length
  const libellePage =
    mesures.length === 0
      ? 'Aucune mesure'
      : !page || page.bars.length === 1
        ? `Mesure ${premiereDeLaPage + 1} / ${mesures.length}`
        : `Mesures ${premiereDeLaPage + 1}–${premiereDeLaPage + page.bars.length} / ${mesures.length}`

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6">
      {/* Hauteur *fixée*, et non plafonnée : c'est elle que la grille partage
          entre ses lignes pour tenir sans barre de défilement. */}
      <div className="bg-[#111122] border border-white/10 rounded-lg shadow-2xl w-full max-w-7xl h-[85vh] flex flex-col">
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
            aria-label="Étendue à corriger"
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
              onClick={() => setBarIndex(Math.max(0, premiereDeLaPage - tailleDePage))}
              disabled={premiereDeLaPage === 0}
              aria-label="Page précédente"
              className={`px-2 py-1 rounded bg-[#20202d] text-white disabled:opacity-30 ${FOCUS_RING}`}
            >
              ◀
            </button>
            <span className="text-[#aaaacc] w-36 text-center">{libellePage}</span>
            <button
              type="button"
              onClick={() => setBarIndex(premiereDeLaPage + tailleDePage)}
              disabled={derniere}
              aria-label="Page suivante"
              className={`px-2 py-1 rounded bg-[#20202d] text-white disabled:opacity-30 ${FOCUS_RING}`}
            >
              ▶
            </button>
          </div>

          <div className="flex items-center gap-1" role="group" aria-label="Mesures affichées">
            <span className="text-[#8b8baa]">Mesures</span>
            {TAILLES_DE_PAGE.map((taille) => (
              <button
                key={taille}
                type="button"
                onClick={() => setTailleDePage(taille)}
                aria-label={`${taille} mesure${taille > 1 ? 's' : ''} à l’écran`}
                aria-pressed={tailleDePage === taille}
                className={`w-7 py-1 rounded ${
                  tailleDePage === taille ? 'bg-orange-500 text-black' : 'bg-[#20202d] text-white'
                } ${FOCUS_RING}`}
              >
                {taille}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={ecouterLaPage}
            className={`px-3 py-1 rounded bg-[#20202d] text-white ${FOCUS_RING}`}
          >
            {isPlaying ? 'Pause' : 'Écouter'}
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

          <div className="flex items-center gap-1" role="group" aria-label="Ce qu’on entend">
            <span className="text-[#8b8baa]">Entendre</span>
            <button
              type="button"
              onClick={() => {
                void setComparing(false)
                void changerSource('audio')
              }}
              disabled={chargement}
              aria-pressed={!surLaCorrection && !comparing}
              className={`px-2 py-1 rounded disabled:opacity-40 ${
                !surLaCorrection && !comparing
                  ? 'bg-orange-500 text-black'
                  : 'bg-[#20202d] text-white'
              } ${FOCUS_RING}`}
            >
              Original
            </button>
            <button
              type="button"
              onClick={() => {
                void setComparing(false)
                void changerSource('kit')
              }}
              disabled={chargement}
              title="Rejoue la correction en cours à la place du stem enregistré"
              aria-pressed={surLaCorrection && !comparing}
              className={`px-2 py-1 rounded disabled:opacity-40 ${
                surLaCorrection && !comparing
                  ? 'bg-orange-500 text-black'
                  : 'bg-[#20202d] text-white'
              } ${FOCUS_RING}`}
            >
              {chargement ? 'Chargement…' : 'Correction'}
            </button>
            <button
              type="button"
              onClick={() => void setComparing(true)}
              disabled={chargement}
              aria-label="Écoute comparée"
              title="Original à gauche, correction à droite : une frappe manquée est un trou à droite, une frappe en trop un doublon, un retard un flam"
              aria-pressed={comparing}
              className={`px-2 py-1 rounded disabled:opacity-40 ${
                comparing ? 'bg-orange-500 text-black' : 'bg-[#20202d] text-white'
              } ${FOCUS_RING}`}
            >
              G|D
            </button>
          </div>

          {!beatGrid && (
            <span className="text-amber-400">
              Pas de grille rythmique : les pas ne sont pas alignés sur le tempo.
            </span>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-hidden p-5">
          {!page ? (
            <p className="text-sm text-[#8b8baa]">Rien à corriger sur cette étendue.</p>
          ) : editingKind === 'drums' ? (
            !drumsWorking ? (
              <p className="text-sm text-[#8b8baa]">Transcription indisponible.</p>
            ) : (
              <DrumStepGrid
                transcription={drumsWorking}
                pieces={pieces}
                bars={page.bars}
                firstBarNumber={page.first + 1}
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
              bars={page.bars}
              firstBarNumber={page.first + 1}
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
