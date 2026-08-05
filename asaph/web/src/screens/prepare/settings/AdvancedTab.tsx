/**
 * Onglet « Avancé » — tout ce qui a été retiré de la surface visible.
 *
 * Replié par défaut : on ne l'ouvre que si on sait ce qu'on cherche.
 */

import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

import type { AppSettings } from '../../../types'
import { Field, NumberInput, Select, SectionTitle } from './fields'
import type { SettingsUpdater } from './GeneralTab'
import { PreloadSection } from './PreloadSection'

const COULEURS_STEMS: { key: keyof AppSettings; label: string }[] = [
  { key: 'stem_color_vocals', label: 'Voix' },
  { key: 'stem_color_drums', label: 'Batterie' },
  { key: 'stem_color_bass', label: 'Basse' },
  { key: 'stem_color_guitar', label: 'Guitare' },
  { key: 'stem_color_piano', label: 'Piano' },
  { key: 'stem_color_other', label: 'Autres' },
]

const RACCOURCIS: [string, string][] = [
  ['Espace', 'Lecture / pause'],
  ['← →', 'Section précédente / suivante'],
  ['1 – 6', 'Couper une piste'],
  ['L', 'Boucler la section'],
  ['P', 'Mode prière'],
  ['N', 'Chant suivant'],
  ['?', 'Afficher cette aide'],
]

function Repli({ titre, children }: { titre: string; children: React.ReactNode }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <div className="border-b border-white/5">
      <button
        onClick={() => setOuvert(!ouvert)}
        aria-expanded={ouvert}
        className="w-full flex items-center gap-2 py-3 text-left text-[#9999bb] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 focus-visible:ring-inset"
      >
        {ouvert ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <span className="text-xs uppercase tracking-wide font-bold">{titre}</span>
      </button>
      {ouvert && <div className="pb-3 pl-6">{children}</div>}
    </div>
  )
}

export function AdvancedTab({
  settings,
  updateSetting,
}: {
  settings: AppSettings
  updateSetting: SettingsUpdater
}) {
  return (
    <div className="flex flex-col">
      <p className="text-[#555577] text-[11px] mb-2">
        Ces réglages ont des valeurs raisonnables par défaut. Ne les changez que si vous
        savez ce que vous cherchez.
      </p>

      <Repli titre="Fondus du pad">
        <Field label="Montée du pad (s)">
          <NumberInput
            value={settings.pad_fade_in_speed}
            onChange={(v) => updateSetting('pad_fade_in_speed', v)}
            min={0}
            max={10}
            step={0.5}
          />
        </Field>
        <Field label="Descente du pad (s)">
          <NumberInput
            value={settings.pad_fade_out_speed}
            onChange={(v) => updateSetting('pad_fade_out_speed', v)}
            min={0}
            max={10}
            step={0.5}
          />
        </Field>
        <Field label="Timbre du synthé">
          <Select
            value={settings.default_pad_preset}
            onChange={(v) => updateSetting('default_pad_preset', v as AppSettings['default_pad_preset'])}
            options={[
              { value: 'warm', label: 'Chaud' },
              { value: 'bright', label: 'Clair' },
              { value: 'strings', label: 'Cordes' },
            ]}
          />
        </Field>
      </Repli>

      <Repli titre="Qualité de séparation">
        <Field label="Shifts (1–5)" hint="Plus haut = meilleur, mais plus lent">
          <NumberInput
            value={settings.default_shifts}
            onChange={(v) => updateSetting('default_shifts', v)}
            min={1}
            max={5}
            step={1}
          />
        </Field>
        <Field label="Overlap (0,1–0,9)">
          <NumberInput
            value={settings.default_overlap}
            onChange={(v) => updateSetting('default_overlap', v)}
            min={0.1}
            max={0.9}
            step={0.05}
          />
        </Field>
      </Repli>

      <Repli titre="Affichage">
        <Field label="Zoom de la forme d'onde">
          <NumberInput
            value={settings.waveform_zoom}
            onChange={(v) => updateSetting('waveform_zoom', v)}
            min={0.5}
            max={4}
            step={0.25}
          />
        </Field>
        {COULEURS_STEMS.map(({ key, label }) => (
          <Field key={key} label={label}>
            <input
              type="color"
              value={settings[key] as string}
              onChange={(e) => updateSetting(key, e.target.value as AppSettings[typeof key])}
              aria-label={`Couleur de la piste ${label}`}
              className="w-10 h-7 rounded cursor-pointer bg-transparent border border-white/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"
            />
          </Field>
        ))}
      </Repli>

      <PreloadSection settings={settings} updateSetting={updateSetting} />

      <SectionTitle>Raccourcis clavier de l'écran JOUER</SectionTitle>
      <div className="text-[11px] text-[#9999bb] font-mono space-y-1">
        {RACCOURCIS.map(([touche, effet]) => (
          <div key={touche}>
            <span className="text-white/80 inline-block w-20">{touche}</span> {effet}
          </div>
        ))}
      </div>
    </div>
  )
}
