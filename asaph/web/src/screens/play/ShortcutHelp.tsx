/**
 * Aide aux raccourcis, affichée dans le flux et non par-dessus.
 *
 * Une fenêtre modale par-dessus l'écran de scène est précisément ce que le
 * budget fermé de JOUER interdit : elle masque les commandes et demande un
 * geste de plus pour revenir. Ce bandeau pousse simplement le reste vers le haut.
 */

import { STEMS, TOUCH } from './constants'

const RACCOURCIS: [string, string][] = [
  ['Espace', 'Lecture / pause'],
  ['← →', 'Section précédente / suivante'],
  [`1 – ${STEMS.length}`, 'Couper une piste'],
  ['L', 'Boucler la section'],
  ['P', 'Prière'],
  ['N', 'Chant suivant'],
  ['?', 'Masquer cette aide'],
]

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <section
      data-testid="shortcut-help"
      aria-label="Raccourcis clavier"
      className="border-2 border-[#3a3a3a] bg-[#141414] rounded-lg px-4 py-3 flex items-center gap-4"
    >
      <div className="flex-1 grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-1">
        {RACCOURCIS.map(([touche, effet]) => (
          <div key={touche} className="flex items-baseline gap-2 text-[#f5f5f5]">
            <kbd className="font-mono text-sm bg-[#2a2a2a] px-2 py-0.5 rounded shrink-0">{touche}</kbd>
            <span className="text-sm text-[#c8c8c8] truncate">{effet}</span>
          </div>
        ))}
      </div>
      <button
        data-testid="play-target"
        aria-label="Masquer les raccourcis"
        onClick={onClose}
        className={`${TOUCH} rounded-lg border-2 border-[#3a3a3a] text-[#f5f5f5] text-2xl font-bold shrink-0`}
      >
        ×
      </button>
    </section>
  )
}
