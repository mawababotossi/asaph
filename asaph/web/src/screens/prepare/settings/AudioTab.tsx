/**
 * Onglet « Audio & pad » — les quatre autres réglages visibles.
 */

import type { AppSettings, PadFile, PadPack } from '../../../types'
import { Field, NumberInput, Select, SectionTitle, Toggle } from './fields'
import type { SettingsUpdater } from './GeneralTab'

export function AudioTab({
  settings,
  updateSetting,
  padPacks,
  padFiles,
}: {
  settings: AppSettings
  updateSetting: SettingsUpdater
  padPacks: PadPack[]
  padFiles: PadFile[]
}) {
  const sourcesPad = [
    { value: 'synth', label: 'Synthé intégré' },
    ...padPacks.map((p) => ({
      value: p.id,
      label: `${p.name} (${padFiles.filter((f) => f.pack_id === p.id).length}/12)`,
    })),
  ]

  return (
    <div className="flex flex-col">
      <SectionTitle>Pad</SectionTitle>
      <Field label="Volume du pad" hint="Pourcentage, au démarrage de la nappe">
        <NumberInput
          value={settings.default_pad_volume}
          onChange={(v) => updateSetting('default_pad_volume', v)}
          min={0}
          max={100}
          step={1}
        />
      </Field>
      <Field label="Source du pad" hint="Synthé, ou un pack de fichiers importés">
        <Select
          value={settings.pad_source}
          onChange={(v) => updateSetting('pad_source', v)}
          options={sourcesPad}
        />
      </Field>
      <Field
        label="Pad automatique entre les chants"
        hint="La nappe comble le silence pendant le chargement du chant suivant"
      >
        <Toggle
          value={settings.pad_auto_transition}
          onChange={(v) => updateSetting('pad_auto_transition', v)}
        />
      </Field>

      <SectionTitle>Transitions</SectionTitle>
      <Field label="Durée de fondu enchaîné" hint="Secondes — Doux/Plein, prière, enchaînements">
        <NumberInput
          value={settings.crossfade_duration}
          onChange={(v) => updateSetting('crossfade_duration', v)}
          min={0}
          max={15}
          step={0.5}
        />
      </Field>
    </div>
  )
}
