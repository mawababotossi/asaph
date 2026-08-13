import type { StateCreator } from 'zustand'
import { SILENCE_DB } from '../audio/types'
import { volumeToDb } from '../audio/units'
import type { LoopMode, WorshipMode, DynamicPreset, StemName } from '../types'
import type { RootStore } from './playerStore'

export interface WorshipSlice {
  // Loop state
  loopCount: number
  loopMode: LoopMode
  customLoopStart: number | null
  customLoopEnd: number | null
  beatQuantize: boolean

  // Dynamic preset
  activePreset: DynamicPreset
  _savedStemVolumes: Partial<Record<StemName, number>>

  // Worship mode
  worshipMode: WorshipMode
  _prayerSavedVolumes: Partial<Record<StemName, number>>
  _prayerWasPadEnabled: boolean

  // Tempo
  tempoAdjustment: number        // 0.5 - 1.3, 1.0 = original
  originalBpm: number | null

  // Actions
  setLoopMode: (mode: LoopMode) => void
  setCustomLoop: (start: number | null, end: number | null) => void
  toggleBeatQuantize: () => void
  incrementLoopCount: () => void
  resetLoopCount: () => void

  applyDynamicPreset: (preset: DynamicPreset) => void
  togglePrayerMode: () => void

  setTempoAdjustment: (ratio: number) => void
  resetTempo: () => void

  extendSection: (sectionId: string, extraSeconds: number) => Promise<void>
}

const SOFT_STEMS: StemName[] = ['drums', 'bass', 'guitar']
const ALL_STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

function getCrossfade(get: () => RootStore): number {
  const s = get().settings
  return s?.crossfade_duration ?? 3
}

export const createWorshipSlice: StateCreator<RootStore, [], [], WorshipSlice> = (set, get) => ({
  loopCount: 0,
  loopMode: 'off',
  customLoopStart: null,
  customLoopEnd: null,
  // Actif par défaut depuis le Lot 5 : une boucle recalée sur la mesure est ce
  // qu'on attend d'une boucle musicale, et la grille rend le recalage fidèle.
  // Sans grille, on retombe sur l'arrondi au battement, qui était déjà là.
  beatQuantize: true,

  activePreset: null,
  _savedStemVolumes: {},

  worshipMode: 'normal',
  _prayerSavedVolumes: {},
  _prayerWasPadEnabled: false,

  tempoAdjustment: 1.0,
  originalBpm: null,

  setLoopMode: (mode) => set({ loopMode: mode }),

  setCustomLoop: (start, end) => {
    set({ customLoopStart: start, customLoopEnd: end })
    if (start !== null && end !== null) {
      get().audioEngine.setLoopPoints(start, end)
    }
  },

  toggleBeatQuantize: () => set(state => ({ beatQuantize: !state.beatQuantize })),

  incrementLoopCount: () => set(state => ({ loopCount: state.loopCount + 1 })),
  resetLoopCount: () => set({ loopCount: 0 }),

  applyDynamicPreset: (preset) => {
    const state = get()
    const duration = getCrossfade(get)
    const engine = state.audioEngine
    // Les rampes s'appliquent au player, jamais au canal du mixer : un preset
    // d'ambiance ne doit pas effacer les réglages de la table.
    const chargé = (name: StemName) => state.loadedStems.includes(name)

    if (preset === null) {
      const saved = state._savedStemVolumes
      for (const name of ALL_STEMS) {
        const stem = state.stems[name]
        if (!chargé(name) || stem.muted) continue
        engine.rampStem(name, volumeToDb(saved[name] ?? stem.volume), duration)
      }
      set({ activePreset: null })
      return
    }

    if (state.activePreset === null) {
      const savedVolumes: Partial<Record<StemName, number>> = {}
      for (const name of ALL_STEMS) {
        savedVolumes[name] = state.stems[name].volume
      }
      set({ _savedStemVolumes: savedVolumes })
    }

    for (const name of ALL_STEMS) {
      const stem = state.stems[name]
      if (!chargé(name) || stem.muted) continue
      if (preset === 'soft' && SOFT_STEMS.includes(name)) {
        engine.rampStem(name, SILENCE_DB, duration)
      } else {
        engine.rampStem(name, volumeToDb(state._savedStemVolumes[name] ?? stem.volume), duration)
      }
    }

    set({ activePreset: preset })
  },

  togglePrayerMode: () => {
    const state = get()
    const duration = 3

    if (state.worshipMode === 'normal') {
      // Enter prayer mode
      const saved: Partial<Record<StemName, number>> = {}
      for (const name of ALL_STEMS) {
        saved[name] = state.stems[name].volume
        if (state.loadedStems.includes(name) && !state.stems[name].muted) {
          state.audioEngine.rampStem(name, SILENCE_DB, duration)
        }
      }
      const wasPadEnabled = state.padEnabled

      // Enable pad if off
      if (!state.padEnabled) {
        state.togglePad()
      }

      // Activate loop on current section
      if (!state.isLooping && state.activeSectionId) {
        state.toggleLoop()
      }

      set({
        worshipMode: 'prayer',
        _prayerSavedVolumes: saved,
        _prayerWasPadEnabled: wasPadEnabled,
      })
    } else {
      // Exit prayer mode — restore stem volumes
      const saved = state._prayerSavedVolumes
      for (const name of ALL_STEMS) {
        const stem = state.stems[name]
        if (!state.loadedStems.includes(name) || stem.muted) continue
        state.audioEngine.rampStem(name, volumeToDb(saved[name] ?? stem.volume), duration)
      }

      // If pad was off originally, turn it off
      if (!state._prayerWasPadEnabled && state.padEnabled) {
        state.togglePad()
      }

      set({ worshipMode: 'normal' })
    }
  },

  setTempoAdjustment: (ratio) => {
    // Le plancher descend à 50 % — et non 70 % comme pour l'ajustement fin du
    // culte — parce que corriger une transcription à l'oreille veut souvent
    // entendre une double-croche de charleston qu'aucun tempo « presque
    // normal » ne détache assez du coup suivant.
    const clamped = Math.max(0.5, Math.min(1.3, ratio))
    const state = get()
    const origBpm = state.originalBpm ?? state.currentSongBpm
    if (origBpm && state.originalBpm === null) {
      set({ originalBpm: origBpm })
    }
    state.audioEngine.setPlaybackRate(clamped)
    if (origBpm) {
      state.audioEngine.setBpm(origBpm * clamped)
    }
    set({ tempoAdjustment: clamped })
    // La grille suit par simple homothétie : à 110 %, ce qui était à 2 s dans
    // le contenu s'entend à 1,82 s sur l'horloge du Transport, et c'est cette
    // horloge que vise le saut armé.
    state._rescaleBeatGrid(clamped)
  },

  resetTempo: () => {
    const state = get()
    state.audioEngine.setPlaybackRate(1.0)
    const origBpm = state.originalBpm ?? state.currentSongBpm
    if (origBpm) {
      state.audioEngine.setBpm(origBpm)
    }
    set({ tempoAdjustment: 1.0 })
    state._rescaleBeatGrid(1.0)
  },

  extendSection: async (sectionId, extraSeconds) => {
    const state = get()
    const section = state.currentSongSections.find(s => s.id === sectionId)
    if (!section) return
    await state.updateSection(sectionId, { end: section.end + extraSeconds })
  },
})
