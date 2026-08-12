/**
 * Onglet « Général » — quatre des huit réglages tenus visibles.
 *
 * Le critère du Lot 3 est une surface fermée : huit entrées au total entre cet
 * onglet et « Audio & pad ». Tout le reste vit sous « Avancé ».
 */

import type { AppSettings, LyricsDisplay, SectionNavMode } from '../../../types'
import { Field, NumberInput, Select, SectionTitle, Toggle } from './fields'

export type SettingsUpdater = <K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
) => Promise<void>

export function GeneralTab({
  settings,
  updateSetting,
}: {
  settings: AppSettings
  updateSetting: SettingsUpdater
}) {
  return (
    <div className="flex flex-col">
      <SectionTitle>Fondus</SectionTitle>
      <Field label="Fondu d'entrée par défaut" hint="Secondes, au lancement d'un chant">
        <NumberInput
          value={settings.default_fade_in}
          onChange={(v) => updateSetting('default_fade_in', v)}
          min={0}
          max={30}
          step={0.5}
        />
      </Field>
      <Field label="Fondu de sortie par défaut" hint="Secondes, à la fin d'un chant">
        <NumberInput
          value={settings.default_fade_out}
          onChange={(v) => updateSetting('default_fade_out', v)}
          min={0}
          max={30}
          step={0.5}
        />
      </Field>

      <SectionTitle>Navigation</SectionTitle>
      <Field
        label="Saut entre sections"
        hint="Ce qui se passe quand on touche une autre section pendant la lecture. Les deux modes rythmiques demandent une grille détectée ; sans elle, le saut est immédiat."
      >
        <Select
          value={settings.section_nav_mode ?? 'finish_first'}
          onChange={(v) => updateSetting('section_nav_mode', v as SectionNavMode)}
          options={[
            { value: 'finish_first', label: 'Finir la section en cours' },
            { value: 'next_bar', label: 'À la prochaine mesure' },
            { value: 'next_beat', label: 'Au prochain temps' },
            { value: 'immediate', label: 'Saut immédiat' },
          ]}
        />
      </Field>

      <SectionTitle>Paroles</SectionTitle>
      <Field
        label="Affichage en scène"
        hint="Le choix se fait ici, jamais sur l'écran de scène : celui-ci ne gagne aucune bascule. « Texte en grand » n'agit que sur les chants qui ont effectivement des paroles."
      >
        <Select
          value={settings.lyrics_display ?? 'amorces'}
          onChange={(v) => updateSetting('lyrics_display', v as LyricsDisplay)}
          options={[
            { value: 'amorces', label: 'Première ligne sur les pastilles' },
            { value: 'plein', label: 'Texte en grand' },
            { value: 'aucune', label: 'Ne rien afficher' },
          ]}
        />
      </Field>

      <Field
        label="Sur les formes d'onde"
        hint="Pose le texte de la section en cours et de la suivante par-dessus les pistes, dans PRÉPARER. La forme d'onde reste cliquable à travers."
      >
        <Toggle
          value={settings.lyrics_on_waveform ?? false}
          onChange={(v) => updateSetting('lyrics_on_waveform', v)}
        />
      </Field>

      <SectionTitle>Import</SectionTitle>
      <Field label="Modèle de séparation" hint="Utilisé par défaut à l'import d'un chant">
        <Select
          value={settings.default_model}
          onChange={(v) => updateSetting('default_model', v)}
          options={[
            { value: 'bs_roformer', label: 'BS-Roformer (recommandé)' },
            { value: 'htdemucs_6s', label: 'HTDemucs 6S' },
          ]}
        />
      </Field>
    </div>
  )
}
