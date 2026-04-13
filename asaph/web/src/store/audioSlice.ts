import type { StateCreator } from 'zustand'
import * as Tone from 'tone'
import type { StemName, StemState, SongSection, BandCue, TabView } from '../types'
import { api } from '../api/client'
import { getChordNotes, normalizeKey } from './padSlice'

// To handle dependency injection of other slices in actions (especially PadSlice for auto-transitions)
// and LibrarySlice (for fetching songs), we type the full store.
import type { RootStore } from './playerStore'

export interface AudioSlice {
  // Navigation / UI View
  activeTab: TabView
  setActiveTab: (tab: TabView) => void

  // State
  isPlaying: boolean
  isReady: boolean
  isLoading: boolean
  loadingProgress: number // 0 to 1
  currentTime: number
  duration: number
  masterVolume: number // 0 to 100
  stems: Record<StemName, StemState & { player: Tone.Player | null; panVolNode: Tone.PanVol | null }>
  cuesEnabled: boolean

  // Song metadata
  currentSongId: string | null
  currentSongTitle: string
  currentSongArtist: string
  currentSongBpm: number | null
  currentSongKey: string | null
  currentSongSections: SongSection[]
  currentSongCues: BandCue[]
  activeCueId: string | null
  upcomingSectionId: string | null  // Section avec countdown actif
  activeSectionId: string | null
  selectedSectionId: string | null
  queuedSectionId: string | null
  isLooping: boolean
  autoplay: boolean

  // Fade
  masterFadeNode: Tone.Volume | null
  fadeInDuration: number
  fadeOutDuration: number

  // Transitions
  persistMixer: boolean

  // Actions
  togglePlay: () => Promise<void>
  setMasterVolume: (val: number) => void
  setStemVolume: (stem: StemName, val: number) => void
  setStemPan: (stem: StemName, val: number) => void
  toggleMute: (stem: StemName) => void
  toggleSolo: (stem: StemName) => void
  recalculateMutes: () => void
  seek: (time: number) => void
  seekToSection: (sectionId: string) => void
  queueSection: (sectionId: string) => void
  setSelectedSection: (id: string | null) => void
  toggleLoop: () => void
  loadSong: (songId: string, stems: string[]) => Promise<void>
  toggleAutoplay: () => void
  setFadeIn: (seconds: number) => void
  setFadeOut: (seconds: number) => void
  triggerFadeIn: () => void
  triggerFadeOut: () => void
  setPersistMixer: (val: boolean) => void
  _triggerMixerSave: () => void
  _updateTime: () => void

  // Section actions
  addSection: (sectionParams: Partial<SongSection>) => Promise<void>
  updateSection: (sectionId: string, updates: Partial<SongSection>) => Promise<void>
  deleteSection: (sectionId: string) => Promise<void>
  redetectSections: () => Promise<void>
  setSections: (sections: SongSection[]) => void

  // Cue actions
  addCue: (cueParams: Partial<BandCue>) => Promise<void>
  updateCue: (cueId: string, updates: Partial<BandCue>) => Promise<void>
  deleteCue: (cueId: string) => Promise<void>
  toggleCues: () => void
}

const defaultStems = (): Record<StemName, StemState & { player: Tone.Player | null; panVolNode: Tone.PanVol | null }> => ({
  vocals: { player: null, panVolNode: null, volume: 100, muted: true, solo: false, pan: 0 },
  drums: { player: null, panVolNode: null, volume: 100, muted: false, solo: false, pan: 0 },
  bass: { player: null, panVolNode: null, volume: 100, muted: false, solo: false, pan: 0 },
  guitar: { player: null, panVolNode: null, volume: 100, muted: false, solo: false, pan: 0 },
  piano: { player: null, panVolNode: null, volume: 100, muted: false, solo: false, pan: 0 },
  other: { player: null, panVolNode: null, volume: 100, muted: false, solo: false, pan: 0 },
})

let animationFrameId: number | null = null
let currentLoadId = 0
let pendingPhase2Players: Tone.Players | null = null
let pauseTimeoutId: ReturnType<typeof setTimeout> | null = null
let mixerSaveTimeout: ReturnType<typeof setTimeout> | null = null

export const createAudioSlice: StateCreator<RootStore, [], [], AudioSlice> = (set, get) => ({
  activeTab: 'player',
  setActiveTab: (tab) => set({ activeTab: tab }),

  isPlaying: false,
  isReady: false,
  isLoading: false,
  loadingProgress: 0,
  currentTime: 0,
  duration: 0,
  masterVolume: 80,
  stems: defaultStems(),
  cuesEnabled: true,

  currentSongId: null,
  currentSongTitle: '',
  currentSongArtist: '',
  currentSongBpm: null,
  currentSongKey: null,
  currentSongSections: [],
  currentSongCues: [],
  activeCueId: null,
  upcomingSectionId: null,
  activeSectionId: null,
  selectedSectionId: null,
  queuedSectionId: null,
  isLooping: false,
  autoplay: true,

  masterFadeNode: null,
  fadeInDuration: 0,
  fadeOutDuration: 0,
  persistMixer: false,

  _triggerMixerSave: () => {
    const state = get()
    if (state.persistMixer || !state.currentSongId) return
    if (mixerSaveTimeout) clearTimeout(mixerSaveTimeout)
    
    const savedState = Object.fromEntries(
      Object.entries(state.stems).map(([name, s]) => [name, { volume: s.volume, muted: s.muted, pan: s.pan }])
    )
    const songId = state.currentSongId
    
    mixerSaveTimeout = setTimeout(() => {
      api.updateMixerState(songId, { stems: savedState as any, masterVolume: state.masterVolume })
         .catch(e => console.error('Failed to save mixer state', e))
    }, 500)
  },

  _updateTime: () => {
    const seconds = Tone.Transport.seconds
    const state = get()

    // Loop count detection: if we jumped backwards, a loop just completed
    if (state.isLooping && seconds < state.currentTime - 0.1) {
      set({ loopCount: state.loopCount + 1 })
    }

    if (seconds >= state.duration) {
        Tone.Transport.stop()
        Tone.Transport.seconds = 0
        set({ isPlaying: false, currentTime: 0, activeSectionId: null, upcomingSectionId: null, activeCueId: null })
        if (animationFrameId) cancelAnimationFrame(animationFrameId)
        
        // Pad Auto-Transition In
        if (state.padAutoTransition && !state.padEnabled) {
          Tone.start().then(() => {
            state.initPadFX()
            const freshState = get()
            freshState.applyPadPreset(freshState.padPreset)
            const key = freshState.currentSongKey ?? 'C'
            const notes = getChordNotes(key, freshState.padChordType)
            if (freshState.padGainNode) {
              freshState.padGainNode.volume.value = -60
              freshState.setPadNotes(notes)
              freshState.setPadVolume(freshState.padVolume)
              const padFadeIn = freshState.settings?.pad_fade_in_speed ?? 2
              freshState.padGainNode.volume.rampTo(Tone.gainToDb(freshState.padVolume / 100), padFadeIn)
              set({ padEnabled: true })
            }
          })
        }
        return
    }
    
    let newActiveSectionId = null
    for (const s of state.currentSongSections) {
       if (seconds >= s.start && seconds < s.end) {
          newActiveSectionId = s.id
          break
       }
    }

    if (newActiveSectionId !== state.activeSectionId) {
      // Section changed naturally — check for queued section
      if (state.queuedSectionId) {
        const queuedId = state.queuedSectionId
        set({ currentTime: seconds, activeSectionId: newActiveSectionId })
        get().seekToSection(queuedId)
        animationFrameId = requestAnimationFrame(get()._updateTime)
        return
      }
    }

    // Check for upcoming section transitions (countdown: 4s before) - only if cues enabled
    const SECTION_COUNTDOWN = 4
    let newUpcomingSectionId: string | null = null
    if (state.cuesEnabled) {
      for (const s of state.currentSongSections) {
        const timeUntilStart = s.start - seconds
        if (timeUntilStart > 0 && timeUntilStart <= SECTION_COUNTDOWN) {
          newUpcomingSectionId = s.id
          break
        }
      }
    }

    // Check band cues for countdown activation (only if enabled)
    let newActiveCueId: string | null = null
    if (state.cuesEnabled) {
      for (const cue of state.currentSongCues) {
        const cueStart = cue.timestamp - cue.countdown_seconds
        if (seconds >= cueStart && seconds < cue.timestamp) {
          newActiveCueId = cue.id
          break
        }
      }
    }

    set({
        currentTime: seconds,
        ...(newActiveSectionId !== state.activeSectionId ? { activeSectionId: newActiveSectionId } : {}),
        ...(newActiveCueId !== state.activeCueId ? { activeCueId: newActiveCueId } : {}),
        ...(newUpcomingSectionId !== state.upcomingSectionId ? { upcomingSectionId: newUpcomingSectionId } : {}),
    })
    animationFrameId = requestAnimationFrame(get()._updateTime)
  },

  togglePlay: async () => {
    const state = get()
    if (!state.isReady) return

    await Tone.start()

    if (state.isPlaying) {
      set({ isPlaying: false })
      if (state.masterFadeNode) {
        state.masterFadeNode.volume.rampTo(-60, 1)
      }
      pauseTimeoutId = setTimeout(() => {
        Tone.Transport.pause()
        if (animationFrameId) cancelAnimationFrame(animationFrameId)
        pauseTimeoutId = null
      }, 1000)
    } else {
      if (pauseTimeoutId) {
        clearTimeout(pauseTimeoutId)
        pauseTimeoutId = null
      }
      
      if (state.masterFadeNode) {
        if (state.fadeInDuration > 0) {
          state.masterFadeNode.volume.value = -60
          state.masterFadeNode.volume.rampTo(0, state.fadeInDuration)
        } else {
          state.masterFadeNode.volume.rampTo(0, 1)
        }
      }

      // Pad Auto-Transition Out
      if (state.padAutoTransition && state.padEnabled && state.padGainNode) {
        const padFadeOut = state.settings?.pad_fade_out_speed ?? 4
        state.padGainNode.volume.rampTo(-60, padFadeOut)
        setTimeout(() => {
          if (get().isPlaying) {
            set({ padEnabled: false })
            get().disposePadAudio()
          }
        }, padFadeOut * 1000 + 500)
      }

      if (state.fadeOutDuration > 0 && state.masterFadeNode && state.duration > state.fadeOutDuration) {
        const fadeOutTime = state.duration - state.fadeOutDuration
        Tone.Transport.schedule(() => {
          get().triggerFadeOut()
        }, fadeOutTime)
      }

      Tone.Transport.start()
      set({ isPlaying: true })
      get()._updateTime()
    }
  },

  setMasterVolume: (val) => {
    Tone.Destination.volume.value = Tone.gainToDb(val / 100)
    set({ masterVolume: val })
  },

  setStemVolume: (stemName, val) => {
    set((state) => {
      const stem = state.stems[stemName]
      if (stem.panVolNode && !stem.muted) {
         stem.panVolNode.volume.value = Tone.gainToDb(val / 100)
      }
      return { stems: { ...state.stems, [stemName]: { ...stem, volume: val } } }
    })
    get().recalculateMutes()
    get()._triggerMixerSave()
  },

  setStemPan: (stemName, val) => {
    const clamped = Math.max(-1, Math.min(1, val))
    set((state) => {
      const stem = state.stems[stemName]
      if (stem.panVolNode) {
        stem.panVolNode.pan.value = clamped
      }
      return { stems: { ...state.stems, [stemName]: { ...stem, pan: clamped } } }
    })
    get()._triggerMixerSave()
  },

  toggleMute: (stemName) => {
    set((state) => {
      const stem = state.stems[stemName]
      return { stems: { ...state.stems, [stemName]: { ...stem, muted: !stem.muted } } }
    })
    get().recalculateMutes()
    get()._triggerMixerSave()
  },

  toggleSolo: (stemName) => {
    set((state) => {
      const stem = state.stems[stemName]
      return { stems: { ...state.stems, [stemName]: { ...stem, solo: !stem.solo } } }
    })
    get().recalculateMutes()
    get()._triggerMixerSave()
  },

  recalculateMutes: () => {
    const state = get()
    const anySolo = Object.values(state.stems).some(s => s.solo)

    for (const stem of Object.values(state.stems)) {
       if (!stem.panVolNode) continue
       let shouldBeMuted = stem.muted
       if (anySolo && !stem.solo) shouldBeMuted = true

       stem.panVolNode.mute = shouldBeMuted
       if (!shouldBeMuted) {
           stem.panVolNode.volume.value = Tone.gainToDb(stem.volume / 100)
       }
    }
  },

  seek: (time) => {
    Tone.Transport.seconds = time
    set({ currentTime: time })
  },

  seekToSection: (sectionId) => {
    const section = get().currentSongSections.find(s => s.id === sectionId)
    if (section) {
        Tone.Transport.seconds = section.start
        set({ currentTime: section.start, activeSectionId: section.id, selectedSectionId: section.id, queuedSectionId: null })
    }
  },

  queueSection: (sectionId) => {
    const state = get()
    const navMode = state.settings?.section_nav_mode ?? 'finish_first'
    if (navMode === 'immediate' || !state.isPlaying) {
      state.seekToSection(sectionId)
    } else {
      set({ queuedSectionId: sectionId, selectedSectionId: sectionId })
    }
  },

  setSelectedSection: (id) => set({ selectedSectionId: id }),

  toggleLoop: () => {
    const state = get()
    if (state.isLooping) {
        Tone.Transport.loop = false
        set({ isLooping: false, loopCount: 0 })
    } else {
        // Support custom loop region first
        if (state.loopMode === 'custom' && state.customLoopStart !== null && state.customLoopEnd !== null) {
          let loopStart = state.customLoopStart
          let loopEnd = state.customLoopEnd
          if (state.beatQuantize && state.currentSongBpm) {
            const beatDur = 60 / state.currentSongBpm
            loopStart = Math.round(loopStart / beatDur) * beatDur
            loopEnd = Math.round(loopEnd / beatDur) * beatDur
          }
          Tone.Transport.setLoopPoints(loopStart, loopEnd)
          Tone.Transport.loop = true
          set({ isLooping: true, loopCount: 0 })
          return
        }

        const section = state.currentSongSections.find(s => s.id === state.activeSectionId)
        if (section) {
            let loopStart = section.start
            let loopEnd = section.end
            if (state.beatQuantize && state.currentSongBpm) {
              const beatDur = 60 / state.currentSongBpm
              loopStart = Math.round(loopStart / beatDur) * beatDur
              loopEnd = Math.round(loopEnd / beatDur) * beatDur
            }
            Tone.Transport.setLoopPoints(loopStart, loopEnd)
            Tone.Transport.loop = true
            set({ isLooping: true, loopCount: 0 })
        }
    }
  },

  triggerFadeIn: () => {
    const state = get()
    if (state.masterFadeNode && state.fadeInDuration > 0) {
      state.masterFadeNode.volume.rampTo(0, state.fadeInDuration)
    }
  },

  triggerFadeOut: () => {
    const state = get()
    if (state.masterFadeNode && state.fadeOutDuration > 0) {
      state.masterFadeNode.volume.rampTo(-60, state.fadeOutDuration)
    }
  },

  setFadeIn: (seconds) => {
    set({ fadeInDuration: seconds })
    const { currentSongId } = get()
    if (currentSongId) {
      api.updateFade(currentSongId, { fade_in: seconds, fade_out: get().fadeOutDuration }).catch(console.error)
    }
  },

  setFadeOut: (seconds) => {
    set({ fadeOutDuration: seconds })
    const { currentSongId } = get()
    if (currentSongId) {
      api.updateFade(currentSongId, { fade_in: get().fadeInDuration, fade_out: seconds }).catch(console.error)
    }
  },

  setPersistMixer: (val) => set({ persistMixer: val }),

  toggleAutoplay: () => set(state => ({ autoplay: !state.autoplay })),

  // Section actions
  setSections: (sections) => set({ currentSongSections: sections }),

  addSection: async (sectionParams) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const newSection = await api.addSection(currentSongId, sectionParams)
      const sections = [...get().currentSongSections, newSection].sort((a, b) => a.start - b.start)
      set({ currentSongSections: sections })
    } catch (e) {
      console.error("Failed to add section", e)
    }
  },

  updateSection: async (sectionId, updates) => {
    const { currentSongId } = get()
    if (!currentSongId) return

    // Optimistic update: apply to state immediately
    const sections = get().currentSongSections.map(s => s.id === sectionId ? { ...s, ...updates } : s)
    sections.sort((a, b) => a.start - b.start)
    set({ currentSongSections: sections })

    // If looping on this section, update Transport loop points live
    const state = get()
    if (state.isLooping && state.activeSectionId === sectionId) {
      const updated = sections.find(s => s.id === sectionId)
      if (updated) {
        Tone.Transport.setLoopPoints(updated.start, updated.end)
      }
    }

    // Persist to backend (fire-and-forget, state already updated)
    api.updateSectionById(currentSongId, sectionId, updates).catch(e => {
      console.error("Failed to save section update", e)
    })
  },

  deleteSection: async (sectionId) => {
    const { currentSongId, currentSongSections, activeSectionId } = get()
    if (!currentSongId) return
    try {
      await api.deleteSectionById(currentSongId, sectionId)
      const sections = currentSongSections.filter(s => s.id !== sectionId)
      set({ 
        currentSongSections: sections,
        ...(activeSectionId === sectionId ? { activeSectionId: null } : {})
      })
    } catch (e) {
      console.error("Failed to delete section", e)
    }
  },

  redetectSections: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const sections = await api.redetectSections(currentSongId)
      set({ currentSongSections: sections })
    } catch (e) {
      console.error("Failed to redetect sections", e)
    }
  },

  loadSong: async (songId, stemList) => {
    const state = get()

    // Stop the current pad immediately (no await - don't block)
    if (state.padEnabled) {
      state.stopPadAudio()
      set({ padEnabled: false })
    }

    // Start the new pad IMMEDIATELY (before stopping stems) to bridge the gap
    if (state.padAutoTransition && state.isReady) {
      Tone.start().then(() => {
        const settings = (get() as any).settings
        const padSource: string = settings?.pad_source ?? 'synth'
        const padVolume = get().padVolume
        const padFadeIn = settings?.pad_fade_in_speed ?? 2

        if (padSource === 'synth') {
          state.initPadFX()
          const freshState = get()
          freshState.applyPadPreset(freshState.padPreset)
          const key = freshState.currentSongKey ?? freshState.padKey ?? 'C'
          const notes = getChordNotes(key, freshState.padChordType)
          if (freshState.padGainNode) {
            freshState.padGainNode.volume.value = -60
            freshState.setPadNotes(notes)
            freshState.padGainNode.volume.rampTo(Tone.gainToDb(padVolume / 100), padFadeIn)
            set({ padEnabled: true })
          }
        } else {
          // File mode: build FX chain and create player with onload callback
          // so it starts as soon as THIS file is loaded, not waiting for stems
          state.initPadFX()
          const freshState = get()
          const player = freshState.padFilePlayer
          if (player && freshState.padGainNode) {
            const gainNode = freshState.padGainNode
            gainNode.volume.value = -60
            // Use the player's own buffer load event
            if (player.loaded) {
              player.start(0, 3)
              gainNode.volume.rampTo(Tone.gainToDb(padVolume / 100), padFadeIn)
              set({ padEnabled: true })
            } else {
              const checkLoaded = setInterval(() => {
                if (player.loaded) {
                  clearInterval(checkLoaded)
                  try {
                    player.start(0, 3)
                    gainNode.volume.rampTo(Tone.gainToDb(padVolume / 100), padFadeIn)
                    set({ padEnabled: true })
                  } catch { /* player may have been disposed */ }
                }
              }, 50)
              // Safety timeout: stop checking after 10s
              setTimeout(() => clearInterval(checkLoaded), 10000)
            }
          }
        }
      }).catch(console.error)
    }

    // Now fade out the old song stems
    if (state.isPlaying && state.masterFadeNode) {
      set({ isPlaying: false })
      state.masterFadeNode.volume.rampTo(-60, 1)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }

    const loadId = ++currentLoadId
    if (pendingPhase2Players) {
      pendingPhase2Players.dispose()
      pendingPhase2Players = null
    }

    // Stop Tone transport
    Tone.Transport.stop()
    Tone.Transport.cancel()

    const savedSettings = state.persistMixer ?
      Object.fromEntries(Object.entries(state.stems).map(([name, s]) => [name, { volume: s.volume, muted: s.muted, pan: s.pan }])) :
      {}

    if (animationFrameId) {
      cancelAnimationFrame(animationFrameId)
      animationFrameId = null
    }
    Object.values(get().stems).forEach(s => {
      s.player?.dispose()
      s.panVolNode?.dispose()
    })
    get().masterFadeNode?.dispose()
    
    // Initial stems with persistence applied
    const newDefaultStems = defaultStems()
    if (state.persistMixer) {
      Object.keys(newDefaultStems).forEach(name => {
        const sName = name as StemName
        if (savedSettings[sName]) {
          newDefaultStems[sName].volume = savedSettings[sName].volume
          newDefaultStems[sName].muted = savedSettings[sName].muted
          newDefaultStems[sName].pan = savedSettings[sName].pan ?? 0
        }
      })
    }

    set({ 
      isReady: false, 
      isLoading: true, 
      loadingProgress: 0, 
      isPlaying: false, 
      currentTime: 0, 
      duration: 0, 
      stems: newDefaultStems, 
      masterFadeNode: null 
    })

    try {
      // Load metadata AND all stems in parallel
      const songInfoPromise = api.getSong(songId)
      const masterFadeNode = new Tone.Volume(0).toDestination()

      // Load ALL stems at once (browser parallelizes 6+ connections)
      const allUrls = Object.fromEntries(stemList.map(s => [s, `/api/songs/${songId}/stems/${s}.ogg`]))
      const allPlayers = new Tone.Players({
        urls: allUrls,
        onload: () => {
          if (currentLoadId !== loadId) return
          set({ loadingProgress: 1 })
        },
      })

      // Wait for both metadata and stems in parallel
      const [songInfo] = await Promise.all([
        songInfoPromise,
        new Promise<void>((resolve) => {
          const check = () => {
            if (currentLoadId !== loadId) { resolve(); return }
            if (allPlayers.loaded) { resolve(); return }
            setTimeout(check, 30)
          }
          check()
        }),
      ])

      if (currentLoadId !== loadId) {
        allPlayers.dispose()
        masterFadeNode.dispose()
        return
      }

      let longestDuration = 0
      const updatedStems = { ...newDefaultStems }

      for (const name of stemList) {
        const player = allPlayers.player(name)
        if (player.buffer.duration > longestDuration) longestDuration = player.buffer.duration

        const sName = name as StemName
        const stemPan = updatedStems[sName].pan ?? 0
        const stemVol = updatedStems[sName].muted ? -Infinity : Tone.gainToDb(updatedStems[sName].volume / 100)
        const panVolNode = new Tone.PanVol(stemPan, stemVol)
        panVolNode.mute = updatedStems[sName].muted

        player.connect(panVolNode)
        panVolNode.connect(masterFadeNode)
        player.sync().start(0)

        updatedStems[sName].player = player
        updatedStems[sName].panVolNode = panVolNode
      }

      const songDuration = songInfo.duration || longestDuration

      // Auto-load saved mixer state if available and not 'keep' mode
      if (!get().persistMixer && songInfo.mixer_state && songInfo.mixer_state.stems) {
         Object.keys(updatedStems).forEach(name => {
            const sName = name as StemName
            const saved = songInfo.mixer_state!.stems[sName]
            if (saved) {
               updatedStems[sName].volume = saved.volume
               updatedStems[sName].muted = saved.muted
               updatedStems[sName].pan = (saved as any).pan ?? 0
               if (updatedStems[sName].panVolNode) {
                  updatedStems[sName].panVolNode!.volume.value = Tone.gainToDb(saved.volume / 100)
                  updatedStems[sName].panVolNode!.mute = saved.muted
                  updatedStems[sName].panVolNode!.pan.value = (saved as any).pan ?? 0
               }
            }
         })
         Tone.Destination.volume.value = Tone.gainToDb(songInfo.mixer_state.masterVolume / 100)
         set({ masterVolume: songInfo.mixer_state.masterVolume })
      }

      set({
        isReady: true,
        isLoading: false,
        loadingProgress: 1,
        duration: songDuration,
        stems: updatedStems,
        masterFadeNode,
        currentSongId: songId,
        currentSongTitle: songInfo.title || 'Inconnu',
        currentSongArtist: songInfo.artist || 'Inconnu',
        currentSongBpm: songInfo.bpm,
        currentSongKey: songInfo.key,
        currentSongSections: songInfo.sections || [],
        currentSongCues: songInfo.cues || [],
        activeCueId: null,
        upcomingSectionId: null,
        fadeInDuration: songInfo.fade_in || get().settings?.default_fade_in || 0,
        fadeOutDuration: songInfo.fade_out || get().settings?.default_fade_out || 0,
      })

      // Update playing pad to new song tonality if Auto
      if (get().padEnabled && get().padKey === null && songInfo.key) {
          const { root, type } = normalizeKey(songInfo.key)
          const targetChordType = type ?? get().padChordType
          const notes = getChordNotes(root, targetChordType)
          get().setPadNotes(notes)
      }

      get().recalculateMutes()

      // Auto-play when ready
      if (get().autoplay && !get().isPlaying) {
        get().togglePlay()
      }

      // Prefetch next song in the library
      try {
        const songs = (get() as any).songs ?? []
        const currentIndex = songs.findIndex((s: any) => s.id === songId)
        if (currentIndex >= 0 && currentIndex < songs.length - 1) {
          const nextSong = songs[currentIndex + 1]
          if (nextSong?.stems?.length > 0) {
            // Prefetch by creating hidden <link rel="prefetch"> tags
            for (const stem of nextSong.stems) {
              const link = document.createElement('link')
              link.rel = 'prefetch'
              link.href = `/api/songs/${nextSong.id}/stems/${stem}.ogg`
              link.as = 'fetch'
              document.head.appendChild(link)
            }
          }
        }
      } catch { /* prefetch is best-effort */ }
    } catch (e) {
      console.error('Failed to load song', e)
      set({ isLoading: false, isReady: false })
    }
  },

  // Cue actions
  addCue: async (cueParams) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const newCue = await api.addCue(currentSongId, cueParams)
      const cues = [...get().currentSongCues, newCue].sort((a, b) => a.timestamp - b.timestamp)
      set({ currentSongCues: cues })
    } catch (e) {
      console.error("Failed to add cue", e)
    }
  },

  updateCue: async (cueId, updates) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    const cues = get().currentSongCues.map(c => c.id === cueId ? { ...c, ...updates } : c)
    cues.sort((a, b) => a.timestamp - b.timestamp)
    set({ currentSongCues: cues })
    api.updateCueById(currentSongId, cueId, updates).catch(e => {
      console.error("Failed to save cue update", e)
    })
  },

  deleteCue: async (cueId) => {
    const { currentSongId, currentSongCues } = get()
    if (!currentSongId) return
    try {
      await api.deleteCueById(currentSongId, cueId)
      set({ currentSongCues: currentSongCues.filter(c => c.id !== cueId) })
    } catch (e) {
      console.error("Failed to delete cue", e)
    }
  },

  toggleCues: () => set(state => ({
    cuesEnabled: !state.cuesEnabled,
    activeCueId: state.cuesEnabled ? null : state.activeCueId,
    upcomingSectionId: state.cuesEnabled ? null : state.upcomingSectionId
  })),
})
