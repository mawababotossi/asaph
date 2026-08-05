/**
 * Réglages de chargement : préchargement, cache disque, WAV d'origine.
 *
 * À part dans son propre fichier parce qu'elle est la seule section des
 * réglages à interroger le moteur — l'occupation du cache ne se lit pas dans
 * l'état, elle se mesure sur le disque à chaque ouverture.
 */

import { useCallback, useEffect, useState } from 'react'

import { usePlayerStore } from '../../../store/playerStore'
import type { AppSettings } from '../../../types'
import { Field, Select, SectionTitle, Toggle } from './fields'
import type { SettingsUpdater } from './GeneralTab'

const MODES: { value: AppSettings['preload_mode']; label: string }[] = [
  { value: 'auto', label: 'Automatique' },
  { value: 'complet', label: 'Tout le culte' },
  { value: 'suivant', label: 'Le chant suivant' },
  { value: 'desactive', label: 'Désactivé' },
]

function enGo(octets: number): string {
  return `${(octets / 1024 ** 3).toFixed(2)} Go`
}

export function PreloadSection({
  settings,
  updateSetting,
}: {
  settings: AppSettings
  updateSetting: SettingsUpdater
}) {
  const engine = usePlayerStore((s) => s.audioEngine)
  const [occupation, setOccupation] = useState<{ used: number; budget: number; songs: number } | null>(
    null,
  )
  const [vidage, setVidage] = useState(false)

  const mesurer = useCallback(async () => {
    const { used, budget, songs } = await engine.cacheUsage()
    setOccupation({ used, budget, songs: songs.length })
  }, [engine])

  useEffect(() => {
    void mesurer()
  }, [mesurer])

  const vider = async () => {
    setVidage(true)
    try {
      await engine.clearCache()
      await mesurer()
    } finally {
      setVidage(false)
    }
  }

  return (
    <>
      <SectionTitle>Chargement</SectionTitle>

      <Field
        label="Préchargement"
        hint="Ce qu'Asaph télécharge d'avance pour ne plus dépendre du réseau"
      >
        <Select
          value={settings.preload_mode}
          onChange={(v) => updateSetting('preload_mode', v as AppSettings['preload_mode'])}
          options={MODES}
        />
      </Field>

      <Field
        label="Conserver les WAV originaux"
        hint="Environ 350 Mo par chant au lieu de 20. À n'activer que pour retravailler les pistes ailleurs."
      >
        <Toggle
          value={settings.keep_source_wav}
          onChange={(v) => updateSetting('keep_source_wav', v)}
        />
      </Field>

      <Field
        label="Cache disque"
        hint={
          occupation
            ? `${enGo(occupation.used)} sur ${enGo(occupation.budget)} — ${occupation.songs} chant${occupation.songs > 1 ? 's' : ''}`
            : 'Indisponible sur ce navigateur'
        }
      >
        <button
          onClick={vider}
          disabled={vidage || !occupation || occupation.used === 0}
          className="text-xs px-3 py-1 rounded bg-[#2a2a4a] text-[#9999bb] hover:bg-[#33335a] hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#2a2a4a] disabled:hover:text-[#9999bb] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"
        >
          {vidage ? 'Vidage…' : 'Vider'}
        </button>
      </Field>
    </>
  )
}
