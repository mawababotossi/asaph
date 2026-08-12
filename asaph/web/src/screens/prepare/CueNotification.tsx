/**
 * Le décompte flottant : un repère manuel, ou l'arrivée d'une section.
 *
 * Depuis le Lot 10, le décompte de section porte aussi l'amorce de ce qui va
 * s'y chanter. C'est le moment exact où l'information sert : trois secondes
 * avant d'attaquer, savoir « COUPLET 2 » vaut moins que lire le premier vers.
 * L'amorce prend la place du libellé « Section » plutôt que de s'y ajouter —
 * le nom de la section est déjà en gras au-dessus, et la pastille ne doit pas
 * grandir sous l'œil de quelqu'un qui chante.
 */

import { usePlayerStore } from '../../store/playerStore'
import { lignesUtiles } from '../play/useLyrics'
import { blocDeSection } from '../../store/songDataSlice'

/** Ce qu'on peut lire d'un coup d'œil sans quitter son instrument des yeux. */
const LIGNES_AMORCE = 2

export function CueNotification() {
  const activeCueId = usePlayerStore(state => state.activeCueId)
  const upcomingSectionId = usePlayerStore(state => state.upcomingSectionId)
  const cues = usePlayerStore(state => state.currentSongCues)
  const sections = usePlayerStore(state => state.currentSongSections)
  const currentTime = usePlayerStore(state => state.currentTime)
  const cuesEnabled = usePlayerStore(state => state.cuesEnabled)
  const lyrics = usePlayerStore(state => state.currentSongLyrics)
  const modeParoles = usePlayerStore(state => state.settings.lyrics_display)

  // Don't show any countdown if cues are disabled
  if (!cuesEnabled) return null

  // Priority: manual cues first, then section transitions
  if (activeCueId) {
    const cue = cues.find(c => c.id === activeCueId)
    if (!cue) return null

    const remaining = Math.max(0, Math.ceil(cue.timestamp - currentTime))

    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-pulse">
        <div
          className="px-6 py-4 rounded-sm backdrop-blur-md border shadow-2xl text-center min-w-[200px]"
          style={{
            backgroundColor: `#2a2a2a`,
            borderColor: cue.visual_color,
            borderWidth: '2px',
            boxShadow: `0 0 30px ${cue.visual_color}60, inset 0 0 60px ${cue.visual_color}15`,
          }}
        >
          {cue.message && (
            <div className="text-[#d1d5db] font-bold text-lg mb-1">{cue.message}</div>
          )}
          <div
            className="text-5xl font-black tabular-nums"
            style={{ color: cue.visual_color }}
          >
            {remaining}
          </div>
          <div className="text-xs text-[#9ca3af] mt-1 uppercase tracking-wider font-mono">
            {cue.type.replace('_', ' ')}
          </div>
        </div>
      </div>
    )
  }

  // Section transition countdown
  if (upcomingSectionId) {
    const section = sections.find(s => s.id === upcomingSectionId)
    if (!section) return null

    const remaining = Math.max(0, Math.ceil(section.start - currentTime))
    const color = section.color || '#4ECDC4'

    // « Ne rien afficher » vaut ici aussi : le réglage porte sur les paroles,
    // pas sur un écran en particulier.
    const amorce =
      modeParoles === 'aucune'
        ? []
        : lignesUtiles(blocDeSection(lyrics, upcomingSectionId)?.lines ?? []).slice(
            0,
            LIGNES_AMORCE,
          )

    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-pulse">
        <div
          className="px-6 py-4 rounded-sm backdrop-blur-md border shadow-2xl text-center min-w-[200px] max-w-[min(90vw,22rem)]"
          style={{
            backgroundColor: `#2a2a2a`,
            borderColor: color,
            borderWidth: '2px',
            boxShadow: `0 0 30px ${color}60, inset 0 0 60px ${color}15`,
          }}
        >
          <div className="text-[#d1d5db] font-bold text-lg mb-1">{section.label}</div>
          <div
            className="text-5xl font-black tabular-nums"
            style={{ color }}
          >
            {remaining}
          </div>
          {amorce.length > 0 ? (
            <div data-testid="cue-lyrics" className="mt-1.5 space-y-0.5">
              {amorce.map((ligne, rang) => (
                <p key={rang} className="text-sm text-[#d1d5db] leading-snug break-words">
                  {ligne.text}
                </p>
              ))}
            </div>
          ) : (
            <div className="text-xs text-[#9ca3af] mt-1 uppercase tracking-wider font-mono">
              Section
            </div>
          )}
        </div>
      </div>
    )
  }

  return null
}
