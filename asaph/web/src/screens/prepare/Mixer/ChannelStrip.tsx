import { Pencil } from "lucide-react"

import { usePlayerStore } from "../../../store/playerStore"
import type { StemName } from "../../../types"
import { Fader } from "./Fader"
import { PanKnob } from "./PanKnob"

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

const STEM_COLORS: Record<StemName, string> = {
  vocals:  '#d946ef',  // Magenta
  drums:   '#ff6b35',  // Orange
  bass:    '#10b981',  // Green
  guitar:  '#ef4444',  // Red
  piano:   '#3b82f6',  // Blue
  other:   '#fbbf24',  // Yellow
}

/** Les canaux qui savent jouer autre chose que leur stem, et le nom du bouton. */
const CANAUX_TRANSCRITS: Partial<Record<StemName, { bouton: string; quoi: string }>> = {
  drums: { bouton: 'KIT', quoi: 'Batterie rejouée' },
  bass: { bouton: 'BSS', quoi: 'Basse rejouée' },
}

/**
 * Ce que l'info-bulle dit de la confiance.
 *
 * Le score mesure la part des événements tombant sur une double-croche de la
 * grille. C'est un indicateur **indirect** — il dit autant la rigueur du
 * musicien que la nôtre — et le passer sous silence laisserait croire à une
 * mesure de justesse. Un enregistrement au clic sort haut, une captation libre
 * sort bas sans que la transcription soit mauvaise pour autant.
 */
function infoBulleConfiance(confidence: number | null): string {
  if (confidence === null) {
    return "Confiance non mesurable : ce chant n'a pas de grille rythmique à quoi comparer les événements."
  }
  const pourcent = Math.round(confidence * 100)
  return `Confiance ${pourcent} % — part des événements tombant sur la grille. Un enregistrement joué au clic sort haut, une captation libre sort bas : à écouter avant de s'en servir.`
}

/** Ce que la petite étiquette sous le fader annonce, du plus urgent au plus banal. */
function indicateur(etat: {
  enRoute: boolean
  enVeille: boolean
  surLeKit: boolean
  volume: number
}): string {
  if (etat.enRoute) return 'chargement'
  if (etat.enVeille) return 'en veille'
  if (etat.surLeKit) return 'kit'
  return `${etat.volume}%`
}

interface ChannelStripProps {
  stem: StemName;
}

export function ChannelStrip({ stem }: ChannelStripProps) {
  const storeStem = usePlayerStore(state => state.stems[stem])
  const setVolume = usePlayerStore(state => state.setStemVolume)
  const setPan = usePlayerStore(state => state.setStemPan)
  const toggleMute = usePlayerStore(state => state.toggleMute)
  const toggleSolo = usePlayerStore(state => state.toggleSolo)

  // Un stem coupé au chargement n'est pas encore câblé : le démuter est permis,
  // il devient simplement audible à son arrivée. Le dire vaut mieux que de
  // laisser croire à une piste vide.
  const isPending = usePlayerStore(state => state.pendingStems.includes(stem))

  const color = STEM_COLORS[stem]
  const label = stem.charAt(0).toUpperCase() + stem.slice(1)
  const isMuted = storeStem.muted

  // Deux façons très différentes de n'être pas câblé, qu'il serait mensonger de
  // montrer pareil : sur une machine à l'étroit, un stem coupé n'est pas
  // décodé du tout tant qu'on ne le réclame pas. Un point qui clignote « ça
  // arrive » indéfiniment sous une piste qui n'arrive pas serait pire que rien.
  const enRoute = isPending && !isMuted
  const enVeille = isPending && isMuted

  // La bascule n'existe que là où il y a quelque chose vers quoi basculer. Pas
  // de commande grisée sur les cinq autres tranches : une commande qu'on ne
  // peut jamais actionner est un bruit permanent pour un cas rare.
  const batterie = usePlayerStore(state => state.drumsSummary())
  const basse = usePlayerStore(state => state.bassSummary())
  const drumSource = usePlayerStore(state => state.drumSource)
  const bassSource = usePlayerStore(state => state.bassSource)
  const kitLoading = usePlayerStore(state => state.kitLoading)
  const bassLoading = usePlayerStore(state => state.bassLoading)
  const setDrumSource = usePlayerStore(state => state.setDrumSource)
  const setBassSource = usePlayerStore(state => state.setBassSource)
  const openDrumEditor = usePlayerStore(state => state.openDrumEditor)
  const openBassEditor = usePlayerStore(state => state.openBassEditor)

  // Les deux canaux transcriptibles sont lus dans tous les cas — un hook ne se
  // conditionne pas — puis on ne garde que celui de cette tranche. Les cinq
  // autres n'ont donc rien à afficher, ce qui est le but : une commande qu'on
  // ne peut jamais actionner est un bruit permanent pour un cas rare.
  const bascule = CANAUX_TRANSCRITS[stem]
  const resume = stem === 'drums' ? batterie : stem === 'bass' ? basse : null
  const transcrit = bascule !== undefined && resume !== null
  const source = stem === 'drums' ? drumSource : bassSource
  const chargement = stem === 'drums' ? kitLoading : bassLoading
  const changerSource = stem === 'drums' ? setDrumSource : setBassSource
  const surLeKit = transcrit && source === 'kit'

  return (
    // `group` : l'indicateur de volume (group-hover) s'affiche au survol de la tranche.
    <div className="group flex flex-col items-center gap-2 flex-1 min-w-[90px] px-2 py-2">
      {/* S / M buttons */}
      <div className="flex gap-1.5">
        <button
          onClick={() => toggleSolo(stem)}
          aria-label={`Solo ${label}`}
          aria-pressed={storeStem.solo}
          className={`w-7 h-6 rounded-sm flex items-center justify-center text-[10px] font-bold transition-colors ${FOCUS_RING} ${
            storeStem.solo 
              ? 'bg-amber-500 text-black' 
              : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc]'
          }`}
        >
          S
        </button>
        <button
          onClick={() => toggleMute(stem)}
          aria-label={`Mute ${label}`}
          aria-pressed={storeStem.muted}
          className={`w-7 h-6 rounded-sm flex items-center justify-center text-[10px] font-bold transition-colors ${FOCUS_RING} ${
            storeStem.muted 
              ? 'bg-red-500 text-black' 
              : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc]'
          }`}
        >
          M
        </button>
        {transcrit && (
          <button
            onClick={() => void changerSource(surLeKit ? 'audio' : 'kit')}
            disabled={chargement}
            aria-label={bascule.quoi}
            aria-pressed={surLeKit}
            title={infoBulleConfiance(resume.confidence)}
            className={`w-7 h-6 rounded-sm flex items-center justify-center text-[9px] font-bold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
              surLeKit
                ? 'bg-[#ff6b35] text-black'
                : 'bg-[#20202d] text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc]'
            }`}
          >
            {bascule.bouton}
          </button>
        )}
        {transcrit && (
          <button
            onClick={() => void (stem === 'drums' ? openDrumEditor() : openBassEditor())}
            aria-label={`Corriger : ${bascule.quoi}`}
            title="Repositionner, supprimer ou ajouter des notes"
            className={`w-6 h-6 rounded-sm flex items-center justify-center text-[#666688] hover:bg-[#28283a] hover:text-[#aaaacc] transition-colors ${FOCUS_RING}`}
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </div>

      <PanKnob
        value={storeStem.pan}
        onChange={(val) => setPan(stem, val)}
        color={color}
        ariaLabel={`Panoramique ${label}`}
      />

      <Fader
        value={storeStem.volume}
        onChange={(val) => setVolume(stem, val)}
        color={color}
        isMuted={isMuted}
        ariaLabel={`Volume ${label}`}
      />

      {/* Label and Value */}
      <div className="flex flex-col items-center mt-1">
         <span
           className={`text-[10px] font-bold uppercase tracking-widest ${isMuted ? 'text-[#555577] line-through' : 'text-[#aaaabb]'}`}
           title={
             enRoute
               ? `${label} arrive`
               : enVeille
                 ? `${label} sera chargé au démutage`
                 : undefined
           }
         >
           {label}
           {enRoute && (
             <span className="ml-1 inline-block h-1 w-1 rounded-full bg-[#d946ef] animate-pulse align-middle" />
           )}
           {enVeille && (
             <span className="ml-1 inline-block h-1 w-1 rounded-full border border-[#555577] align-middle" />
           )}
         </span>
         {/* Small volume indicator text */}
         <span className="text-[9px] font-mono text-[#555577] mt-0.5 bg-black/30 px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
            {indicateur({ enRoute, enVeille, surLeKit, volume: storeStem.volume })}
         </span>
      </div>
    </div>
  )
}
