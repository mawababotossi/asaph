import type { StateCreator } from 'zustand'
import * as Tone from 'tone'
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
  tempoAdjustment: number        // 0.7 - 1.3, 1.0 = original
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

function getCrossfade(get: () => any): number {
  const s = get().settings
  return s?.crossfade_duration ?? 3
}

export const createWorshipSlice: StateCreator<RootStore, [], [], WorshipSlice> = (set, get) => ({
  loopCount: 0,
  loopMode: 'off',
  customLoopStart: null,
  customLoopEnd: null,
  beatQuantize: false,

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
      Tone.Transport.setLoopPoints(start, end)
    }
  },

  toggleBeatQuantize: () => set(state => ({ beatQuantize: !state.beatQuantize })),

  incrementLoopCount: () => set(state => ({ loopCount: state.loopCount + 1 })),
  resetLoopCount: () => set({ loopCount: 0 }),

  applyDynamicPreset: (preset) => {
    const state = get()
    const duration = getCrossfade(get)

    if (preset === null) {
      // Restore to saved volumes
      const saved = state._savedStemVolumes
      for (const name of ALL_STEMS) {
        const stem = state.stems[name]
        if (!stem?.player) continue
        const target = saved[name] ?? stem.volume
        if (!stem.muted) {
          stem.player.volume.rampTo(Tone.gainToDb(target / 100), duration)
        }
      }
      set({ activePreset: null })
      return
    }

    // Save current volumes if not already saved
    if (state.activePreset === null) {
      const savedVolumes: Partial<Record<StemName, number>> = {}
      for (const name of ALL_STEMS) {
        savedVolumes[name] = state.stems[name].volume
      }
      set({ _savedStemVolumes: savedVolumes })
    }

    if (preset === 'soft') {
      // Fade SOFT_STEMS to -60dB, keep the rest as-is
      for (const name of ALL_STEMS) {
        const stem = state.stems[name]
        if (!stem?.player || stem.muted) continue
        if (SOFT_STEMS.includes(name)) {
          stem.player.volume.rampTo(-60, duration)
        } else {
          // bring back to saved volume
          const savedVol = (state._savedStemVolumes[name] ?? stem.volume)
          stem.player.volume.rampTo(Tone.gainToDb(savedVol / 100), duration)
        }
      }
    } else if (preset === 'full') {
      // Bring all stems back to their saved volume
      for (const name of ALL_STEMS) {
        const stem = state.stems[name]
        if (!stem?.player || stem.muted) continue
        const savedVol = (state._savedStemVolumes[name] ?? stem.volume)
        stem.player.volume.rampTo(Tone.gainToDb(savedVol / 100), duration)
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
        const stem = state.stems[name]
        if (stem?.player && !stem.muted) {
          stem.player.volume.rampTo(-60, duration)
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
        if (!stem?.player || stem.muted) continue
        const target = saved[name] ?? stem.volume
        stem.player.volume.rampTo(Tone.gainToDb(target / 100), duration)
      }

      // If pad was off originally, turn it off
      if (!state._prayerWasPadEnabled && state.padEnabled) {
        state.togglePad()
      }

      set({ worshipMode: 'normal' })
    }
  },

  setTempoAdjustment: (ratio) => {
    const clamped = Math.max(0.7, Math.min(1.3, ratio))
    const state = get()
    const origBpm = state.originalBpm ?? state.currentSongBpm
    if (origBpm && state.originalBpm === null) {
      set({ originalBpm: origBpm })
    }
    for (const name of ALL_STEMS) {
      const player = state.stems[name]?.player
      if (player) {
        player.playbackRate = clamped
      }
    }
    if (origBpm) {
      Tone.Transport.bpm.value = origBpm * clamped
    }
    set({ tempoAdjustment: clamped })
  },

  resetTempo: () => {
    const state = get()
    for (const name of ALL_STEMS) {
      const player = state.stems[name]?.player
      if (player) {
        player.playbackRate = 1.0
      }
    }
    const origBpm = state.originalBpm ?? state.currentSongBpm
    if (origBpm) {
      Tone.Transport.bpm.value = origBpm
    }
    set({ tempoAdjustment: 1.0 })
  },

  extendSection: async (sectionId, extraSeconds) => {
    const state = get()
    const section = state.currentSongSections.find(s => s.id === sectionId)
    if (!section) return
    await state.updateSection(sectionId, { end: section.end + extraSeconds })
  },
})
