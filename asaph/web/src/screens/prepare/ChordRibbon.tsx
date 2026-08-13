/**
 * Le ruban des accords détectés, sous la timeline des sections.
 *
 * En lecture seule, et volontairement. La détection vise 70-80 % de justesse
 * majeur/mineur (`docs/transcription.md`) : c'est assez pour lire la forme d'un
 * chant d'un coup d'œil, pas pour qu'on la corrige accord par accord sans un
 * éditeur fait pour ça. Montrer d'abord, corriger ensuite — l'inverse
 * demanderait de deviner ce qu'on veut corriger.
 *
 * Aligné sur `duration` comme la timeline au-dessus, dont il partage l'échelle :
 * les deux se lisent l'un sous l'autre, un accord se rapportant à la section
 * qui le surplombe. Le bouton de détection se superpose donc au bout du ruban
 * plutôt que de le raccourcir — quelques pixels du dernier accord valent moins
 * qu'un décalage entre les deux échelles.
 */

import { RefreshCw } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { useSectionsDuChant } from '../navigation'

/** En dessous de quoi un accord ne porte plus son nom, faute de place. */
const LARGEUR_MINIMALE_POUR_LE_NOM = 2.5

export function ChordRibbon() {
  const chords = usePlayerStore((s) => s.chords)
  const duration = usePlayerStore((s) => s.duration)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const seek = usePlayerStore((s) => s.seek)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const detectingChords = usePlayerStore((s) => s.detectingChords)
  const chordsError = usePlayerStore((s) => s.chordsError)
  const redetectChords = usePlayerStore((s) => s.redetectChords)
  const transcriptions = usePlayerStore((s) => s.transcriptions)
  // Un accord est une position dans le temps : y sauter est exactement le geste
  // que le déroulé verrouillé refuse ailleurs. Le ruban reste lisible, il cesse
  // seulement d'être une porte de sortie.
  const { fige } = useSectionsDuChant()

  // Le ruban s'efface avec le chant, pas avec sa grille : c'est précisément
  // quand il n'y a pas d'accords qu'il faut pouvoir les demander.
  if (!currentSongId) return null

  const corrigeeALaMain =
    transcriptions.find((t) => t.kind === 'chords')?.source === 'manual'

  const detecter = async () => {
    if (
      corrigeeALaMain &&
      !confirm('Les accords ont été corrigés à la main. La détection va les écraser. Continuer ?')
    ) {
      return
    }
    await redetectChords()
  }

  const accords = chords ?? []
  const lisible = accords.length > 0 && duration > 0

  return (
    <div
      className="relative flex h-5 shrink-0 items-center bg-[#1e1e1e] border-b border-[#404040]"
      aria-label="Accords détectés"
    >
      {lisible ? (
        accords.map(([debut, fin, label]) => {
          const gauche = (debut / duration) * 100
          const largeur = ((fin - debut) / duration) * 100
          if (largeur <= 0) return null

          const joue = currentTime >= debut && currentTime < fin

          return (
            <button
              key={`${debut}-${label}`}
              onClick={() => {
                if (fige) return
                seek(debut)
              }}
              aria-disabled={fige || undefined}
              title={
                fige
                  ? `${label} — ${debut.toFixed(1)}s (déroulé verrouillé)`
                  : `${label} — ${debut.toFixed(1)}s`
              }
              aria-label={`Accord ${label}`}
              className={`absolute top-0 h-full overflow-hidden whitespace-nowrap border-r border-[#1e1e1e] text-[9px] font-bold leading-5 transition-colors ${
                fige ? 'cursor-default' : ''
              } ${
                joue
                  ? 'bg-[#d946ef]/30 text-[#f0abfc]'
                  : fige
                    ? 'bg-[#2a2a2a] text-[#9ca3af]'
                    : 'bg-[#2a2a2a] text-[#9ca3af] hover:bg-[#3a3a3a] hover:text-[#d1d5db]'
              }`}
              style={{ left: `${gauche}%`, width: `${largeur}%` }}
            >
              {largeur >= LARGEUR_MINIMALE_POUR_LE_NOM ? label : ''}
            </button>
          )
        })
      ) : (
        <span className="pl-1 text-[9px] text-[#6b7280]">
          {chordsError ?? (detectingChords ? 'Détection des accords…' : 'Aucun accord détecté')}
        </span>
      )}

      <button
        onClick={() => void detecter()}
        disabled={detectingChords}
        aria-label="Détecter les accords"
        title={
          detectingChords
            ? 'Détection en cours…'
            : lisible
              ? 'Redétecter les accords de ce chant'
              : 'Détecter les accords — relit les stems déjà sur le disque, sans réimport'
        }
        className="absolute right-0 top-0 z-10 flex h-full w-6 items-center justify-center bg-[#2a2a2a] text-[#9ca3af] transition-colors hover:bg-[#3a3a3a] hover:text-[#d1d5db] disabled:cursor-not-allowed disabled:text-[#5a5a5a] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"
      >
        <RefreshCw className={`h-2.5 w-2.5 ${detectingChords ? 'animate-spin' : ''}`} />
      </button>
    </div>
  )
}
