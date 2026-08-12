/**
 * Un bloc de paroles en cours d'édition : son étiquette, son texte, ses sections.
 *
 * Le rattachement se fait par pastilles à bascule plutôt que par liste
 * déroulante multiple : un bloc vise couramment deux sections — un refrain
 * chanté deux fois — et une liste multiple demande de savoir qu'il faut tenir
 * Ctrl enfoncé pour en cocher une seconde.
 */

import { Trash2, AlertTriangle } from 'lucide-react'

import type { LyricBlock, SongSection } from '../../../types'

/** Le texte du bloc tel qu'on l'édite : une ligne du modèle = une ligne saisie. */
function versTexte(bloc: LyricBlock): string {
  return bloc.lines.map((ligne) => ligne.text).join('\n')
}

/**
 * Réécrit les lignes en préservant accords et horodatages ligne à ligne.
 *
 * Corriger une faute de frappe dans un couplet importé d'un `.lrc` ne doit pas
 * effacer ses horodatages : tant que le nombre de lignes ne change pas, chaque
 * ligne garde ce qui l'accompagnait.
 */
function depuisTexte(bloc: LyricBlock, texte: string): LyricBlock['lines'] {
  return texte.split('\n').map((text, rang) => ({
    text,
    chords: bloc.lines[rang]?.chords ?? null,
    at: bloc.lines[rang]?.at ?? null,
  }))
}

export function BlocParoles({
  bloc,
  sections,
  onChange,
  onDelete,
}: {
  bloc: LyricBlock
  sections: SongSection[]
  onChange: (bloc: LyricBlock) => void
  onDelete: () => void
}) {
  const basculerSection = (sectionId: string) => {
    const attachee = bloc.section_ids.includes(sectionId)
    onChange({
      ...bloc,
      section_ids: attachee
        ? bloc.section_ids.filter((id) => id !== sectionId)
        : [...bloc.section_ids, sectionId],
      // Toucher au rattachement, c'est le confirmer : le doute de l'import
      // n'a plus lieu d'être une fois qu'un humain y a mis la main.
      suppose: false,
    })
  }

  return (
    <div data-testid="bloc-paroles" className="flex items-start gap-2 bg-white/[0.02] rounded-md p-2">
      <div className="flex-1 space-y-1.5 min-w-0">
        <div className="flex items-center gap-2">
          <input
            className="text-xs font-semibold bg-white/5 border border-white/10 rounded px-2 py-1 text-white/80 placeholder-white/20 w-32"
            placeholder="Couplet 1"
            aria-label="Étiquette du bloc"
            value={bloc.label}
            onChange={(e) => onChange({ ...bloc, label: e.target.value })}
          />

          <div className="flex flex-wrap items-center gap-1 flex-1">
            {sections.map((section) => {
              const attachee = bloc.section_ids.includes(section.id)
              return (
                <button
                  key={section.id}
                  onClick={() => basculerSection(section.id)}
                  aria-pressed={attachee}
                  className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border transition-colors ${
                    attachee
                      ? 'bg-primary/20 border-primary/60 text-white/90'
                      : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70'
                  }`}
                >
                  {section.label}
                </button>
              )
            })}
            {sections.length === 0 && (
              <span className="text-[10px] text-white/30">
                Ce chant n’a pas de sections — le texte est conservé, il ne
                s’affichera en scène qu’une fois les sections créées.
              </span>
            )}
          </div>
        </div>

        {bloc.suppose && (
          <p className="flex items-center gap-1.5 text-[10px] text-amber-300/80">
            <AlertTriangle size={11} />
            Rattachement deviné par ordre d’apparition — à vérifier.
          </p>
        )}

        <textarea
          className="w-full text-xs bg-white/5 border border-white/10 rounded px-2 py-1 text-white/80 placeholder-white/20 font-mono leading-relaxed resize-y"
          rows={Math.max(3, bloc.lines.length)}
          placeholder="Une ligne chantée par ligne saisie"
          aria-label={`Paroles de ${bloc.label || 'ce bloc'}`}
          value={versTexte(bloc)}
          onChange={(e) => onChange({ ...bloc, lines: depuisTexte(bloc, e.target.value) })}
        />
      </div>

      <button
        className="text-white/20 hover:text-red-400 p-1 transition-colors"
        aria-label={`Supprimer ${bloc.label || 'ce bloc'}`}
        onClick={onDelete}
      >
        <Trash2 size={14} />
      </button>
    </div>
  )
}
