import type { StateCreator } from 'zustand'
import type { AppSettings, PadFile, PadPack } from '../types'
import type { RootStore } from './playerStore'
import { api } from '../api/client'
import { enregistrerKitsLocaux } from '../audio/kits'

export const DEFAULT_SETTINGS: AppSettings = {
  // Pad & Fades
  default_fade_in: 0,
  default_fade_out: 0,
  pad_fade_in_speed: 2,
  pad_fade_out_speed: 4,
  pad_auto_transition: true,
  pad_continuous: false,
  default_pad_preset: 'warm',
  default_pad_volume: 60,
  crossfade_duration: 3,

  // Séparation IA
  default_model: 'bs_roformer',
  default_shifts: 1,
  default_overlap: 0.25,

  // UI & Display
  waveform_zoom: 1,
  stem_color_vocals: '#63b3ed',
  stem_color_drums:  '#ed8936',
  stem_color_bass:   '#48bb78',
  stem_color_guitar: '#ed64a6',
  stem_color_piano:  '#9f7aea',
  stem_color_other:  '#ecc94b',

  // Pad source
  pad_source: 'synth',

  // Kit de batterie rejouée. L'identifiant d'un kit embarqué de `audio/kits.ts`
  // ou d'un kit installé localement ; un nom inconnu retombe sur le kit par
  // défaut plutôt que de rendre la batterie muette — ce qui est aussi ce qui
  // arrive quand la base voyage vers une machine où le kit local n'est pas
  // installé.
  drum_kit: 'muldjord',

  // Basse échantillonnée. Même contrat que `drum_kit` : un nom inconnu retombe
  // sur l'instrument par défaut plutôt que de rendre le canal muet.
  bass_instrument: 'finger',

  // Méthode de transcription de la basse. `crepe_notes` est expérimental,
  // plus lourd à calculer, et exige un composant serveur optionnel — sans
  // lui, l'import se replie silencieusement sur `pyin`. Voir le docstring de
  // `transcrire_basse` (`asaph/services/transcription_service.py`).
  bass_transcriber: 'pyin',

  // Navigation
  section_nav_mode: 'finish_first',

  // Paroles. « amorces » par défaut : c'est le seul mode qui n'occupe aucune
  // place propre à l'écran — il enrichit les pastilles au lieu de s'y ajouter.
  lyrics_display: 'amorces',
  lyrics_on_waveform: false,

  // Chargement
  preload_mode: 'auto',
  keep_source_wav: false,

  // Télécommande — JSON `{ "note:1:36": "section_suivante" }`, vide par défaut.
  // Sérialisé en chaîne parce que les réglages sont un dictionnaire de chaînes,
  // et qu'un mapping n'a pas de forme fixe : il dépend du pédalier branché.
  midi_mappings: '',
}

export interface SettingsSlice {
  settings: AppSettings
  padFiles: PadFile[]
  padPacks: PadPack[]
  isSettingsLoaded: boolean

  fetchSettings: () => Promise<void>
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>

  fetchPadFiles: () => Promise<void>
  uploadPadFile: (file: File, packId?: string, note?: string) => Promise<void>
  deletePadFile: (fileId: string) => Promise<void>

  fetchPadPacks: () => Promise<void>
  createPadPack: (name: string) => Promise<PadPack>
  deletePadPack: (packId: string) => Promise<void>
  updatePadFile: (fileId: string, updates: { note?: string }) => Promise<void>
}

/** Convert server string dict into typed AppSettings, merging defaults. */
function parseSettings(raw: Record<string, string>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS }
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in DEFAULT_SETTINGS)) continue
    // La clé vient d'être vérifiée présente : c'est ce qui rend la conversion
    // sûre, et `Object.assign` évite d'exiger une signature d'index sur
    // `AppSettings` — dont les clés sont justement closes.
    const cle = key as keyof AppSettings
    const defaut = DEFAULT_SETTINGS[cle]
    if (typeof defaut === 'number') {
      const n = parseFloat(value)
      if (!isNaN(n)) Object.assign(merged, { [cle]: n })
    } else if (typeof defaut === 'boolean') {
      Object.assign(merged, { [cle]: value === 'true' || value === '1' })
    } else {
      Object.assign(merged, { [cle]: value })
    }
  }
  return merged
}

/** Serialize AppSettings partial into string dict for server. */
function serializeSettings(partial: Partial<AppSettings>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(partial)) {
    if (value === undefined || value === null) continue
    out[key] = String(value)
  }
  return out
}

export const createSettingsSlice: StateCreator<RootStore, [], [], SettingsSlice> = (
  set,
  get,
) => ({
  settings: { ...DEFAULT_SETTINGS },
  padFiles: [],
  padPacks: [],
  isSettingsLoaded: false,

  fetchSettings: async () => {
    try {
      const raw = await api.getSettings()
      const parsed = parseSettings(raw)
      // Apply settings defaults to other slices
      set({
        settings: parsed,
        isSettingsLoaded: true,
        // Pad defaults
        padVolume: parsed.default_pad_volume,
        padPreset: parsed.default_pad_preset,
        padAutoTransition: parsed.pad_auto_transition,
      })
    } catch (e) {
      console.error('Failed to load settings', e)
      set({ isSettingsLoaded: true })
    }
    // Les kits installés localement, en même temps que les réglages : c'est
    // `drum_kit` qui décidera lequel jouer, et il vient d'être lu. L'échec est
    // silencieux par construction — sans kit local, les kits embarqués
    // suffisent, et la batterie n'a aucune raison de manquer.
    try {
      const nombre = enregistrerKitsLocaux(await api.getKits())
      if (nombre > 0) console.info(`${nombre} kit(s) de batterie installé(s)`)
    } catch (e) {
      console.warn('Inventaire des kits locaux indisponible', e)
      enregistrerKitsLocaux([])
    }

    // Also load pad files (needed for pad source to work correctly)
    const { fetchPadFiles } = get()
    await fetchPadFiles()

    // Le premier décodage d'un pad coûte cinq secondes de calcul. Le payer ici,
    // pendant que l'écran finit de s'afficher, c'est le seul moment où il ne
    // s'entend pas : après, il tomberait toujours sur un clic.
    get().warmPadFiles([get().currentSongKey])
  },

  updateSetting: async (key, value) => {
    set(state => ({ settings: { ...state.settings, [key]: value } }))
    try {
      await api.updateSettings(serializeSettings({ [key]: value } as Partial<AppSettings>))
    } catch (e) {
      console.error('Failed to save setting', key, e)
    }
    // Changer la source du pad en cours de route reconstruit son graphe.
    // Le `setTimeout` de 100 ms d'autrefois n'était qu'un contournement de
    // l'ancien `disposePadAudio`, qui ne rendait pas la main proprement.
    if (key === 'pad_source') {
      const state = get()
      // Le pack qu'on vient de choisir est décodé tout de suite, avant même
      // qu'on ait touché au bouton du pad : c'est le seul moment de calme
      // garanti avant le culte.
      state.warmPadFiles([state.padKey ?? state.currentSongKey])
      if (state.padEnabled) {
        await state.stopPad()
        await state.startPad(0)
      }
    }
  },

  updateSettings: async (partial) => {
    set(state => ({ settings: { ...state.settings, ...partial } }))
    try {
      await api.updateSettings(serializeSettings(partial))
    } catch (e) {
      console.error('Failed to save settings', e)
    }
  },

  fetchPadFiles: async () => {
    try {
      const files = await api.getPadFiles()
      set({ padFiles: files })
    } catch (e) {
      console.error('Failed to load pad files', e)
    }
  },

  uploadPadFile: async (file, packId?, note?) => {
    try {
      const newFile = await api.uploadPadFile(file, packId, note)
      set(state => ({ padFiles: [newFile, ...state.padFiles] }))
    } catch (e) {
      console.error('Failed to upload pad file', e)
      throw e  // Re-throw so UI can display the error
    }
  },

  deletePadFile: async (fileId) => {
    try {
      await api.deletePadFile(fileId)
      set(state => ({ padFiles: state.padFiles.filter(f => f.id !== fileId) }))
      // If the deleted file was the active pad source, fallback to synth
      const current = get().settings.pad_source
      if (current === fileId) {
        get().updateSetting('pad_source', 'synth')
      }
    } catch (e) {
      console.error('Failed to delete pad file', e)
    }
  },

  fetchPadPacks: async () => {
    try {
      const packs = await api.getPadPacks()
      set({ padPacks: packs })
    } catch (e) {
      console.error('Failed to load pad packs', e)
    }
  },

  createPadPack: async (name) => {
    const pack = await api.createPadPack(name)
    set(state => ({ padPacks: [pack, ...state.padPacks] }))
    return pack
  },

  deletePadPack: async (packId) => {
    try {
      await api.deletePadPack(packId)
      set(state => ({
        padPacks: state.padPacks.filter(p => p.id !== packId),
        padFiles: state.padFiles.filter(f => f.pack_id !== packId),
      }))
      // If the deleted pack was the active pad source, fallback to synth
      const current = get().settings.pad_source
      if (current === packId) {
        get().updateSetting('pad_source', 'synth')
      }
    } catch (e) {
      console.error('Failed to delete pad pack', e)
    }
  },

  updatePadFile: async (fileId, updates) => {
    try {
      const updated = await api.updatePadFile(fileId, updates)
      set(state => ({
        padFiles: state.padFiles.map(f => f.id === fileId ? updated : f),
      }))
    } catch (e) {
      console.error('Failed to update pad file', e)
    }
  },
})
