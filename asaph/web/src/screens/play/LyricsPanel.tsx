/**
 * Le texte de la section courante, en grand.
 *
 * **Cette zone n'est pas interactive.** Pas un bouton, pas un geste, pas une
 * cible tactile : le budget fermé de JOUER (P4) compte des gestes, et celui-ci
 * n'en ajoute aucun. Les pastilles de sections restent les seules choses qu'on
 * touche sur cet écran.
 *
 * Le surlignage de la ligne courante n'apparaît que si le chant portait des
 * horodatages. Sans eux, tout le bloc reste également lisible — ce qui est le
 * comportement voulu, pas une dégradation : c'est la section qui dit où l'on
 * en est, pas la seconde écoulée.
 */

import type { LyricLine } from '../../types'

export function LyricsPanel({
  lignes,
  ligneCourante,
  rattachee,
}: {
  lignes: LyricLine[]
  ligneCourante: number
  rattachee: boolean
}) {
  if (lignes.length === 0) {
    return (
      <div
        data-testid="lyrics-panel"
        className="flex-1 min-h-0 flex items-center justify-center text-[#5a5a5a] text-xl"
      >
        {rattachee ? 'Section sans paroles.' : 'Pas de paroles pour cette section.'}
      </div>
    )
  }

  return (
    <div
      data-testid="lyrics-panel"
      aria-live="polite"
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col justify-center gap-2 px-4"
    >
      {lignes.map((ligne, rang) => (
        <p
          key={`${rang}-${ligne.text}`}
          className={`text-3xl md:text-4xl font-semibold leading-snug text-center transition-colors ${
            rang === ligneCourante ? 'text-[#10b981]' : 'text-[#f5f5f5]'
          }`}
        >
          {ligne.text}
        </p>
      ))}
    </div>
  )
}
