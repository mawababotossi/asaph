/**
 * Onglet « Audio & pad » — les quatre autres réglages visibles.
 */

import { BASSES, basseParId } from '../../../audio/basses'
import { kitParId, tousLesKits } from '../../../audio/kits'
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
    // Le compte n'est plus rapporté à douze : les tonalités manquantes sont
    // transposées, donc un pack incomplet est jouable.
    ...padPacks.map((p) => {
      const nombre = padFiles.filter((f) => f.pack_id === p.id).length
      return {
        value: p.id,
        label: `${p.name} (${nombre} fichier${nombre > 1 ? 's' : ''})`,
      }
    }),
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
      <Field
        label="Pad continu"
        hint="La nappe tient sous les chants et ne s'arrête qu'au bouton PAD"
      >
        <Toggle
          value={settings.pad_continuous}
          onChange={(v) => updateSetting('pad_continuous', v)}
        />
      </Field>

      <SectionTitle>Batterie rejouée</SectionTitle>
      <Field
        label="Kit"
        hint="Les échantillons joués quand la tranche batterie est sur KIT"
      >
        <Select
          value={settings.drum_kit}
          onChange={(v) => updateSetting('drum_kit', v)}
          options={tousLesKits().map((kit) => ({
            value: kit.id,
            // Un kit installé localement le dit : il n'existe que sur cette
            // machine, et le savoir évite de chercher pourquoi il a disparu
            // ailleurs.
            label: kit.local ? `${kit.name} — installé ici` : kit.name,
          }))}
        />
      </Field>
      {/*
        Le crédit n'est pas un ornement : la licence du kit acoustique
        (Creative Commons Attribution) n'impose qu'une chose, nommer l'auteur,
        et un crédit que personne ne voit n'en est pas un. Il s'affiche donc
        pour le kit choisi, sans repli sur une chaîne vide — un kit sans crédit
        n'existe pas, `Kit.credit` est obligatoire.
      */}
      <p className="text-[#555577] text-[10px] py-2 leading-relaxed">
        {kitParId(settings.drum_kit).credit}
      </p>

      <SectionTitle>Basse rejouée</SectionTitle>
      <Field
        label="Instrument"
        hint="Les échantillons joués quand la tranche basse est sur BSS"
      >
        <Select
          value={settings.bass_instrument}
          onChange={(v) => updateSetting('bass_instrument', v)}
          options={BASSES.map((basse) => ({ value: basse.id, label: basse.name }))}
        />
      </Field>
      <p className="text-[#555577] text-[10px] py-2 leading-relaxed">
        {basseParId(settings.bass_instrument).credit}
      </p>
      <Field
        label="Transcription"
        hint="Méthode de détection des notes jouées par la basse, à l'import"
      >
        <Select
          value={settings.bass_transcriber}
          onChange={(v) => updateSetting('bass_transcriber', v as 'pyin' | 'crepe_notes')}
          options={[
            { value: 'pyin', label: 'pyin (par défaut)' },
            { value: 'crepe_notes', label: 'crepe_notes (expérimental, plus lent)' },
          ]}
        />
      </Field>
      <p className="text-[#555577] text-[10px] py-2 leading-relaxed">
        crepe_notes exige un composant serveur optionnel, plus lourd à
        installer et à calculer. S'il n'est pas installé, l'import se replie
        automatiquement sur pyin — rien ne casse.
      </p>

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
