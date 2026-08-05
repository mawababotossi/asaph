/**
 * Grille des sections — le cœur de l'écran JOUER.
 *
 * Pas de barre de progression linéaire : le worship spontané ne se déroule pas
 * dans l'ordre. Une section, une pastille ; on touche, on y va.
 */

import { usePlayerStore } from '../../store/playerStore'
import { SECTION_COLORS } from './constants'
import { useSectionNav } from './navigation'

export function SectionGrid() {
  const { sections, courante } = useSectionNav()
  const queuedSectionId = usePlayerStore((s) => s.queuedSectionId)
  const beatsUntilJump = usePlayerStore((s) => s.beatsUntilJump)
  const queueSection = usePlayerStore((s) => s.queueSection)
  const isReady = usePlayerStore((s) => s.isReady)

  if (sections.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[#8a8a8a] text-lg">
        {isReady ? 'Ce chant n’a pas de sections.' : 'Chargement du chant…'}
      </div>
    )
  }

  return (
    <div
      data-testid="section-grid"
      className="flex-1 overflow-y-auto overflow-x-hidden grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 content-start"
    >
      {sections.map((section) => {
        const active = courante?.id === section.id
        const enFile = queuedSectionId === section.id
        const style = enFile
          ? SECTION_COLORS.queued
          : active
            ? SECTION_COLORS.active
            : SECTION_COLORS.idle

        return (
          <button
            key={section.id}
            data-testid="play-target"
            aria-current={active ? 'true' : undefined}
            onClick={() => queueSection(section.id)}
            disabled={!isReady}
            className={`min-h-[88px] min-w-[64px] border-2 rounded-lg px-3 py-2 flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${style} ${
              enFile ? 'animate-pulse' : ''
            }`}
          >
            <span className="text-2xl font-bold uppercase tracking-wide leading-tight text-center">
              {section.label}
            </span>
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
}
