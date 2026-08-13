/**
 * La bande des numéros, au-dessus des deux grilles de correction.
 *
 * Sans elle, quatre mesures identiques à l'œil ne se distinguent plus une fois
 * qu'on a quitté la barre de navigation. Partagée entre la batterie et le
 * piano roll parce qu'elle porte aussi le copier-coller, et qu'un geste qui
 * s'apprend d'un côté doit se retrouver de l'autre au même endroit.
 *
 * ## Pourquoi copier une mesure
 *
 * Un groove se répète. Corriger soigneusement la mesure 12, puis refaire les
 * mêmes vingt clics sur les mesures 13 à 40, c'est payer quarante fois un
 * travail qui ne s'entend qu'une. Le collage remplace tout le contenu de la
 * mesure visée — prévisible, et défait d'un Ctrl+Z.
 *
 * Le presse-papiers vit dans le panneau, pas ici : il doit survivre au
 * feuilletage des pages, sans quoi copier une mesure pour la coller quatre
 * pages plus loin serait impossible.
 */

interface BandeDesMesuresProps {
  /** Les mesures de la page, dans l'ordre. */
  bars: [number, number][]
  /** Numéro de la première mesure affichée, tel que la navigation le compte. */
  firstBarNumber: number
  currentTime: number
  /** Largeur de la colonne des libellés de la grille — la bande s'aligne dessus. */
  colonneLibelle: string
  /** Classe de couleur du numéro sous la tête de lecture. */
  classeActive: string
  /** La mesure au presse-papiers, en instants absolus, ou `null`. */
  copiedBar: [number, number] | null
  /** Met cette mesure au presse-papiers — ou l'en retire si elle y est déjà. */
  onCopyBar: (bar: [number, number]) => void
  /** Recopie le presse-papiers dans cette mesure. */
  onPasteBar: (cible: [number, number]) => void
}

const BOUTON =
  'h-4 w-4 shrink-0 rounded-sm text-[9px] font-bold leading-none transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-400'

export function BandeDesMesures({
  bars,
  firstBarNumber,
  currentTime,
  colonneLibelle,
  classeActive,
  copiedBar,
  onCopyBar,
  onPasteBar,
}: BandeDesMesuresProps) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className={colonneLibelle} />
      {bars.map(([debut, fin], i) => {
        const numero = firstBarNumber + i
        const enLecture = currentTime >= debut && currentTime < fin
        // Comparaison sur les bornes, et non sur la référence : `barsForRange`
        // refabrique ses paires à chaque rendu, et la mesure copiée ne serait
        // jamais reconnue comme étant celle qu'on regarde.
        const copiee = copiedBar !== null && copiedBar[0] === debut && copiedBar[1] === fin

        return (
          <div
            key={i}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1 text-[10px] font-mono uppercase tracking-wider ${
              enLecture ? classeActive : 'text-[#55556e]'
            }`}
          >
            <span className="truncate">Mesure {numero}</span>
            {copiedBar !== null && !copiee ? (
              <button
                type="button"
                onClick={() => onPasteBar([debut, fin])}
                aria-label={`Coller dans la mesure ${numero}`}
                title={`Remplacer la mesure ${numero} par la mesure copiée`}
                className={`${BOUTON} bg-[#20202d] text-[#8b8baa] hover:bg-orange-500 hover:text-black`}
              >
                V
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onCopyBar([debut, fin])}
                aria-pressed={copiee}
                aria-label={
                  copiee ? `Ne plus copier la mesure ${numero}` : `Copier la mesure ${numero}`
                }
                title={copiee ? 'Mesure copiée — cliquer pour annuler' : `Copier la mesure ${numero}`}
                className={`${BOUTON} ${
                  copiee
                    ? 'bg-orange-500 text-black'
                    : 'bg-[#20202d] text-[#55556e] hover:bg-[#28283a] hover:text-[#aaaacc]'
                }`}
              >
                C
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
