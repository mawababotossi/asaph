/**
 * Grille des sections — le cœur de l'écran JOUER.
 *
 * Pas de barre de progression linéaire : le worship spontané ne se déroule pas
 * dans l'ordre. Une section, une pastille ; on touche, on y va.
 *
 * Depuis le Lot 10, une pastille porte aussi la première ligne de ce qui s'y
 * chante. Ce n'est pas un ajout au budget fermé (P4) mais un enrichissement de
 * l'élément existant : on navigue par les mots qu'on va chanter plutôt que par
 * « COUPLET 2 », étiquette qu'il faut décoder pour se rappeler de quoi elle
 * parle. Le nombre de cibles tactiles ne bouge pas.
 */

import { Repeat } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { SECTION_COLORS } from './constants'
import { LyricsPanel } from './LyricsPanel'
import { useSectionNav } from '../navigation'
import { lignesUtiles, useLyrics } from './useLyrics'
import { blocDeSection } from '../../store/songDataSlice'

export function SectionGrid() {
  const { pastilles, courante, aller } = useSectionNav()
  const queuedSectionId = usePlayerStore((s) => s.queuedSectionId)
  const etapeEnFileId = usePlayerStore((s) => s.etapeEnFileId)
  const beatsUntilJump = usePlayerStore((s) => s.beatsUntilJump)
  const isLooping = usePlayerStore((s) => s.isLooping)
  const isReady = usePlayerStore((s) => s.isReady)
  const lyrics = usePlayerStore((s) => s.currentSongLyrics)

  const paroles = useLyrics(courante?.section.id ?? null)

  if (pastilles.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[#8a8a8a] text-lg">
        {isReady ? 'Ce chant n’a pas de sections.' : 'Chargement du chant…'}
      </div>
    )
  }

  // Le mode « plein » ne s'impose que si ce chant a effectivement des paroles.
  // Sinon il ne ferait qu'écraser la grille pour afficher un vide, et le
  // réglage étant global, un seul chant sans texte punirait tout le culte.
  const plein = paroles.mode === 'plein' && paroles.disponible
  const amorces = paroles.mode === 'amorces'

  const grille = (
    <div
      data-testid="section-grid"
      // En mode « plein », la grille prend sa hauteur naturelle et c'est le
      // texte qui cède la place. Une fraction fixe coupait la première rangée
      // en deux dès trois rangées de pastilles — une cible tactile à moitié
      // visible se touche mal, et se lit comme un défaut d'affichage. Le
      // plafond à 60 % reste comme soupape pour un chant à vingt sections :
      // au-delà, mieux vaut faire défiler la grille que perdre les paroles.
      className={`overflow-y-auto overflow-x-hidden grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 content-start ${
        plein ? 'shrink-0 max-h-[60%]' : 'flex-1'
      }`}
    >
      {pastilles.map((pastille) => {
        const { section } = pastille
        const active = courante?.id === pastille.id
        // Hors programme, la pastille *est* la section : la file se lit sur
        // `queuedSectionId`. Avec un programme, deux pastilles peuvent porter la
        // même section, et seule l'étape en file désigne la bonne.
        const enFile = pastille.etapeId
          ? etapeEnFileId === pastille.etapeId
          : queuedSectionId === section.id
        const style = enFile
          ? SECTION_COLORS.queued
          : active
            ? SECTION_COLORS.active
            : SECTION_COLORS.idle

        // Amorce : la première ligne chantée de la section, quand le mode la
        // demande. En « plein », le texte est déjà en grand au-dessus ; la
        // répéter sur la pastille ne ferait que rétrécir les cibles.
        const debut = amorces
          ? (lignesUtiles(blocDeSection(lyrics, section.id)?.lines ?? [])[0]?.text ?? '')
          : ''

        return (
          <button
            key={pastille.id}
            data-testid="play-target"
            aria-current={active ? 'true' : undefined}
            onClick={() => aller(pastille)}
            // Déroulé verrouillé, une pastille hors du voisinage immédiat
            // s'éteint : devant l'assemblée, un bouton qui ne répond pas se lit
            // comme une panne. Éteint, il se lit comme un ordre.
            disabled={!isReady || !pastille.atteignable}
            className={`${
              plein ? 'min-h-[64px]' : debut ? 'min-h-[104px]' : 'min-h-[88px]'
            } min-w-[64px] border-2 rounded-lg px-3 py-2 flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${style} ${
              enFile ? 'animate-pulse' : ''
            }`}
          >
            <span className="text-2xl font-bold uppercase tracking-wide leading-tight text-center flex items-center gap-2">
              {/* Une étape programmée pour boucler le dit avant de le faire :
                  c'est ce qui distingue « on va tourner ici » d'un chant qui
                  suit son cours, et cela se lit d'un coup d'œil, de loin. */}
              {pastille.loop && (
                <Repeat
                  aria-label="Étape bouclée"
                  className={`h-5 w-5 shrink-0 ${active && isLooping ? 'animate-pulse' : 'opacity-60'}`}
                />
              )}
              {section.label}
            </span>

            {debut && (
              <span className="text-sm font-medium leading-snug text-center opacity-70 line-clamp-2">
                {debut}
              </span>
            )}

            {/* Un saut armé se compte en temps, pas en secondes : c'est ce qu'un
                musicien peut suivre sans quitter son instrument des yeux. Le
                mode « finir la section » n'a pas d'échéance à annoncer, d'où
                le repli sur le libellé d'attente. */}
            {enFile && (
              <span className="text-xs font-bold uppercase tracking-widest">
                {beatsUntilJump !== null
                  ? beatsUntilJump > 0
                    ? `dans ${beatsUntilJump} temps`
                    : 'maintenant'
                  : 'en attente'}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )

  if (!plein) return grille

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <LyricsPanel
        lignes={paroles.lignes}
        ligneCourante={paroles.ligneCourante}
        rattachee={paroles.rattachee}
      />
      {grille}
    </div>
  )
}
