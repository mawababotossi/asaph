import type { StateCreator } from 'zustand'
import type { PadFile } from '../types'
import * as Tone from 'tone'

export type PadPreset = 'warm' | 'bright' | 'strings'
export type PadChordType = 'major' | 'minor'

export interface PadSlice {
  // State
  padEnabled: boolean
  padVolume: number // 0-100
  padKey: string | null // null = auto
  padChordType: PadChordType
  padPreset: PadPreset
  padAutoTransition: boolean

  // Internal Nodes (synth mode)
  padSynth: Tone.PolySynth | null
  padFilter: Tone.Filter | null
  padChorus: Tone.Chorus | null
  padReverb: Tone.Reverb | null
  padDelay: Tone.FeedbackDelay | null
  padLFO: Tone.LFO | null
  padGainNode: Tone.Volume | null
  padCurrentNotes: string[]

  // File mode
  padFilePlayer: Tone.Player | null
  padActiveFileId: string | null

  // Actions
  togglePad: () => void
  setPadVolume: (val: number) => void
  setPadKey: (key: string | null) => void
  setPadChordType: (type: PadChordType) => void
  setPadPreset: (preset: PadPreset) => void
  setPadAutoTransition: (val: boolean) => void
  initPadFX: () => void
  applyPadPreset: (preset: PadPreset) => void
  setPadNotes: (newNotes: string[]) => void
  stopPadAudio: () => Promise<void>
  disposePadAudio: () => void
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const FLAT_MAP: Record<string, string> = {
  'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'
}

// Track all active pad players (including crossfading ones) to stop them during transitions
const activePadPlayers: Set<Tone.Player> = new Set()
const activeGainNodes: Set<Tone.Volume> = new Set()

export function normalizeKey(key: string | null): { root: string; type: 'major' | 'minor' | null } {
  if (!key) return { root: 'C', type: null }
  const clean = key.trim()
  let type: 'major' | 'minor' | null = null
  if (clean.toLowerCase().endsWith('m') || clean.toLowerCase().includes('min')) type = 'minor'
  else if (clean.toLowerCase().includes('maj')) type = 'major'

  const rootMatch = clean.match(/^[A-G][#b]?/)
  let root = rootMatch ? rootMatch[0] : 'C'
  if (FLAT_MAP[root]) root = FLAT_MAP[root]
  return { root, type }
}

export function getChordNotes(key: string, chordType: PadChordType): string[] {
  const { root: normalizedRoot } = normalizeKey(key)
  const rootIndex = NOTE_NAMES.indexOf(normalizedRoot)
  if (rootIndex === -1) return ['C1', 'G1', 'C2', 'E2', 'G2', 'C3'] // fallback
  const third = chordType === 'major' ? 4 : 3
  const fifth = 7

  // Wide voicing spread across 3 octaves: root1, 5th1, root2, 3rd2, 5th2, root3
  const voicing = [
    { interval: 0, baseOctave: 1 },    // root in octave 1 (sub-bass)
    { interval: fifth, baseOctave: 1 }, // 5th in octave 1 (foundation)
    { interval: 0, baseOctave: 2 },     // root in octave 2
    { interval: third, baseOctave: 2 }, // 3rd in octave 2
    { interval: fifth, baseOctave: 2 }, // 5th in octave 2
    { interval: 0, baseOctave: 3 },     // root in octave 3 (top)
  ]

  return voicing.map(({ interval, baseOctave }) => {
    const noteIndex = (rootIndex + interval) % 12
    const octaveOffset = Math.floor((rootIndex + interval) / 12)
    return `${NOTE_NAMES[noteIndex]}${baseOctave + octaveOffset}`
  })
}

/**
 * Find the file matching a target note, or the closest one by chromatic distance.
 */
export function findClosestNoteFile(files: PadFile[], targetNote: string): PadFile | null {
  if (files.length === 0) return null
  const targetIdx = NOTE_NAMES.indexOf(targetNote)
  if (targetIdx === -1) return files[0]

  // Exact match first
  const exact = files.find(f => f.note === targetNote)
  if (exact) return exact

  // Find closest by chromatic distance (min of clockwise/counter-clockwise)
  let best: PadFile | null = null
  let bestDist = Infinity
  for (const f of files) {
    if (!f.note) continue
    const idx = NOTE_NAMES.indexOf(f.note)
    if (idx === -1) continue
    const dist = Math.min(
      Math.abs(targetIdx - idx),
      12 - Math.abs(targetIdx - idx),
    )
    if (dist < bestDist) {
      bestDist = dist
      best = f
    }
  }
  return best ?? files[0]
}

export const createPadSlice: StateCreator<PadSlice> = (set, get) => ({
  padEnabled: false,
  padVolume: 60,
  padKey: null,
  padChordType: 'major',
  padPreset: 'warm',
  padAutoTransition: true,

  padSynth: null,
  padFilter: null,
  padChorus: null,
  padReverb: null,
  padDelay: null,
  padLFO: null,
  padGainNode: null,
  padCurrentNotes: [],
  padFilePlayer: null,
  padActiveFileId: null,

  initPadFX: () => {
    // Dispose everything first to avoid orphaned nodes
    const prev = get()
    if (prev.padSynth || prev.padFilter || prev.padChorus || prev.padReverb || prev.padDelay || prev.padLFO || prev.padGainNode || prev.padFilePlayer) {
      prev.padSynth?.dispose()
      prev.padFilter?.dispose()
      prev.padChorus?.dispose()
      prev.padReverb?.dispose()
      prev.padDelay?.dispose()
      prev.padLFO?.dispose()
      prev.padGainNode?.dispose()
      try { prev.padFilePlayer?.stop() } catch { /* noop */ }
      prev.padFilePlayer?.dispose()
      set({ padSynth: null, padFilter: null, padChorus: null, padReverb: null, padDelay: null, padLFO: null, padGainNode: null, padFilePlayer: null, padCurrentNotes: [], padActiveFileId: null })
    }

    const padFilter = new Tone.Filter(1200, 'lowpass')
    const padChorus = new Tone.Chorus(0.3, 3.5, 0.7).start()
    const padDelay = new Tone.FeedbackDelay('8n', 0.15)
    padDelay.wet.value = 0.12
    const padReverb = new Tone.Reverb(8)
    padReverb.wet.value = 0.6
    const padGainNode = new Tone.Volume(Tone.gainToDb(get().padVolume / 100)).toDestination()

    // Chain: Synth → Filter → Chorus → FeedbackDelay → Reverb → Volume → Destination
    padFilter.connect(padChorus)
    padChorus.connect(padDelay)
    padDelay.connect(padReverb)
    padReverb.connect(padGainNode)

    // LFO on filter frequency — slow organic movement (will be configured per preset)
    const padLFO = new Tone.LFO(0.08, 800, 1200)
    padLFO.connect(padFilter.frequency)
    padLFO.start()

    // If settings indicate a pad pack (or legacy file), create a Tone.Player.
    const state = get() as any
    const settings = state.settings
    const padSource: string = settings?.pad_source ?? 'synth'
    if (padSource !== 'synth') {
      // Pack mode: find the right file for the current key
      const padFiles: PadFile[] = state.padFiles ?? []
      const packFiles = padFiles.filter((f: PadFile) => f.pack_id === padSource)

      if (packFiles.length > 0) {
        // Determine target note from padKey or song key
        const songKey = state.currentSongKey
        const { root: targetNote } = normalizeKey(state.padKey ?? songKey ?? 'C')
        const bestFile = findClosestNoteFile(packFiles, targetNote)

        if (bestFile) {
          const audioUrl = `/api/settings/pad-files/${bestFile.id}/audio`
          const player = new Tone.Player({
            url: audioUrl,
            loop: true,
            autostart: false,
          }).connect(padGainNode)
          activePadPlayers.add(player)
          set({ padFilePlayer: player, padActiveFileId: bestFile.id })
        }
      } else {
        // Legacy: padSource is a single file id (backwards compat)
        const audioUrl = `/api/settings/pad-files/${padSource}/audio`
        const player = new Tone.Player({
          url: audioUrl,
          loop: true,
          autostart: false,
        }).connect(padGainNode)
        activePadPlayers.add(player)
        set({ padFilePlayer: player, padActiveFileId: padSource })
      }
    }

    set({ padFilter, padChorus, padDelay, padReverb, padLFO, padGainNode })
  },

  applyPadPreset: (preset: PadPreset) => {
    const { padFilter, padLFO, padCurrentNotes } = get()
    if (!padFilter) return

    // Always recreate the synth to ensure a clean oscillator state.
    // Tone.js PolySynth doesn't reliably switch oscillator types via .set()
    const oldSynth = get().padSynth
    if (oldSynth) {
      try { oldSynth.releaseAll() } catch { /* noop */ }
      oldSynth.dispose()
    }

    let oscType: string = 'fatsine'
    let oscCount = 3
    let oscSpread = 25
    let envelope = { attack: 3, decay: 1.5, sustain: 0.85, release: 5 }
    let filterFreq = 1200
    let lfoRate = 0.08
    let lfoMin = 800
    let lfoMax = 1200

    if (preset === 'warm') {
      oscType = 'fatsine'; oscCount = 3; oscSpread = 25
      envelope = { attack: 3, decay: 1.5, sustain: 0.85, release: 5 }
      filterFreq = 1200
      lfoRate = 0.08; lfoMin = 800; lfoMax = 1200
    } else if (preset === 'bright') {
      oscType = 'fatsawtooth'; oscCount = 3; oscSpread = 15
      envelope = { attack: 2, decay: 1, sustain: 0.75, release: 4 }
      filterFreq = 2500
      lfoRate = 0.12; lfoMin = 1800; lfoMax = 2500
    } else if (preset === 'strings') {
      oscType = 'fattriangle'; oscCount = 4; oscSpread = 30
      envelope = { attack: 3, decay: 1.5, sustain: 0.8, release: 4.5 }
      filterFreq = 3500
      lfoRate = 0.06; lfoMin = 2500; lfoMax = 3500
    }

    const padSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: oscType, count: oscCount, spread: oscSpread } as any,
      envelope,
    })
    // Compensate for wider voicings (6 notes vs 4)
    padSynth.volume.value = -6
    padSynth.connect(padFilter)

    // Update filter frequency
    padFilter.frequency.value = filterFreq

    // Update LFO range for this preset
    if (padLFO) {
      padLFO.frequency.value = lfoRate
      padLFO.min = lfoMin
      padLFO.max = lfoMax
    }

    set({ padSynth, padPreset: preset, padCurrentNotes: [] })

    // Re-trigger notes that were playing before the preset swap
    if (padCurrentNotes.length > 0) {
      padSynth.triggerAttack(padCurrentNotes)
      set({ padCurrentNotes })
    }
  },

  setPadNotes: (newNotes: string[]) => {
    const { padSynth, padCurrentNotes } = get()
    if (!padSynth) return

    const toRelease = padCurrentNotes.filter(n => !newNotes.includes(n))
    const toAttack = newNotes.filter(n => !padCurrentNotes.includes(n))

    if (toRelease.length > 0) padSynth.triggerRelease(toRelease)
    if (toAttack.length > 0) padSynth.triggerAttack(toAttack)

    set({ padCurrentNotes: newNotes })
  },

  stopPadAudio: async () => {
    const state = get()
    const { padGainNode, padFilePlayer, padSynth } = state

    // Stop ALL active pad players (including crossfading ones)
    activePadPlayers.forEach(player => {
      try {
        player.loop = false
        player.stop()
        player.disconnect()
        player.dispose()
      } catch { /* noop */ }
    })
    activePadPlayers.clear()

    // Stop ALL active gain nodes
    activeGainNodes.forEach(gain => {
      try {
        gain.disconnect()
        gain.dispose()
      } catch { /* noop */ }
    })
    activeGainNodes.clear()

    // Disconnect from destination to stop all audio immediately
    if (padGainNode) {
      try {
        padGainNode.disconnect()
      } catch { /* may not be connected */ }
    }

    // Stop player and synth
    if (padFilePlayer) {
      try {
        padFilePlayer.loop = false
        padFilePlayer.stop()
      } catch { /* may not have been started */ }
    }
    padSynth?.releaseAll?.()

    // Dispose everything
    get().disposePadAudio()
  },

  disposePadAudio: () => {
    const { padSynth, padFilter, padChorus, padReverb, padDelay, padLFO, padGainNode, padFilePlayer } = get()

    // Disconnect everything
    try { padGainNode?.disconnect() } catch { /* noop */ }
    try { padFilePlayer?.disconnect() } catch { /* noop */ }
    try { padSynth?.disconnect() } catch { /* noop */ }
    try { padFilter?.disconnect() } catch { /* noop */ }
    try { padChorus?.disconnect() } catch { /* noop */ }
    try { padDelay?.disconnect() } catch { /* noop */ }
    try { padReverb?.disconnect() } catch { /* noop */ }

    // Stop player
    if (padFilePlayer) {
      try {
        padFilePlayer.loop = false
        padFilePlayer.stop()
      } catch { /* noop */ }
    }

    // Dispose everything
    padSynth?.dispose()
    padFilter?.dispose()
    padChorus?.dispose()
    padDelay?.dispose()
    padLFO?.dispose()
    padReverb?.dispose()
    padGainNode?.dispose()
    padFilePlayer?.dispose()

    set({
      padSynth: null,
      padFilter: null,
      padChorus: null,
      padReverb: null,
      padDelay: null,
      padLFO: null,
      padGainNode: null,
      padCurrentNotes: [],
      padFilePlayer: null,
      padActiveFileId: null,
    })
  },

  togglePad: () => {
    set((state) => {
      const willEnable = !state.padEnabled

      if (willEnable) {
        Tone.start().then(async () => {
          get().initPadFX()
          const settings = (get() as any).settings
          const padSource: string = settings?.pad_source ?? 'synth'

          if (padSource === 'synth') {
            get().applyPadPreset(state.padPreset)
            const songKey = (state as any).currentSongKey
            const { root: autoRoot, type: autoType } = normalizeKey(state.padKey ?? songKey ?? 'C')
            const effectiveChordType = (state.padKey === null && autoType) ? autoType : state.padChordType
            const notes = getChordNotes(autoRoot, effectiveChordType)
            if (get().padGainNode) {
              get().padGainNode!.volume.value = Tone.gainToDb(state.padVolume / 100)
              get().setPadNotes(notes)
            }
          } else {
            // Pack/file mode: start as soon as this player's buffer is loaded
            const player = get().padFilePlayer
            const gainNode = get().padGainNode
            if (player && gainNode) {
              gainNode.volume.value = Tone.gainToDb(state.padVolume / 100)
              try {
                if (player.loaded) {
                  player.start(0, 3)
                } else {
                  const checkLoaded = setInterval(() => {
                    if (player.loaded) {
                      clearInterval(checkLoaded)
                      try { player.start(0, 3) } catch { /* disposed */ }
                    }
                  }, 50)
                  setTimeout(() => clearInterval(checkLoaded), 10000)
                }
              } catch (e) {
                console.error('Failed to start pad file player', e)
              }
            }
          }
        })
      } else {
        // Disabling
        const { padGainNode } = get()
        if (padGainNode) {
          const fadeOut = (get() as any).settings?.pad_fade_out_speed ?? 2
          padGainNode.volume.rampTo(-60, fadeOut)
          setTimeout(() => {
             get().disposePadAudio()
          }, fadeOut * 1000 + 500)
        }
      }

      return { padEnabled: willEnable }
    })
  },

  setPadVolume: (val: number) => {
    set({ padVolume: val })
    const { padGainNode } = get()
    if (padGainNode && get().padEnabled) {
      padGainNode.volume.value = Tone.gainToDb(val / 100)
    }
  },

  setPadKey: (key: string | null) => {
    set({ padKey: key })
    const state = get() as any
    if (!state.padEnabled) return

    const settings = state.settings
    const padSource: string = settings?.pad_source ?? 'synth'

    if (padSource === 'synth') {
      const { root: keyToPlay, type: autoType } = normalizeKey(key ?? state.currentSongKey ?? 'C')
      const effectiveChordType = (key === null && autoType) ? autoType : state.padChordType
      const notes = getChordNotes(keyToPlay, effectiveChordType)
      state.setPadNotes(notes)
    } else {
      // Pack mode: crossfade to the file matching the new key
      const padFiles: PadFile[] = state.padFiles ?? []
      const packFiles = padFiles.filter((f: PadFile) => f.pack_id === padSource)
      if (packFiles.length === 0) return

      const { root: targetNote } = normalizeKey(key ?? state.currentSongKey ?? 'C')
      const bestFile = findClosestNoteFile(packFiles, targetNote)
      if (!bestFile || bestFile.id === state.padActiveFileId) return

      // Crossfade: fade out old player, create new one, fade in
      const oldPlayer: Tone.Player | null = state.padFilePlayer
      const gainNode: Tone.Volume | null = state.padGainNode
      if (!gainNode) return

      const crossfadeDuration = settings?.crossfade_duration ?? 3
      const currentVolDb = Tone.gainToDb(state.padVolume / 100)

      // Fade out old player
      if (oldPlayer) {
        const oldGain = new Tone.Volume(currentVolDb).toDestination()
        oldPlayer.disconnect()
        oldPlayer.connect(oldGain)
        oldGain.volume.rampTo(-60, crossfadeDuration)

        // Track these so they can be stopped during song transitions
        activePadPlayers.add(oldPlayer)
        activeGainNodes.add(oldGain)

        setTimeout(() => {
          try { oldPlayer.stop() } catch { /* noop */ }
          oldPlayer.dispose()
          oldGain.dispose()
          activePadPlayers.delete(oldPlayer)
          activeGainNodes.delete(oldGain)
        }, crossfadeDuration * 1000 + 200)
      }

      // Create new player with fade in
      const audioUrl = `/api/settings/pad-files/${bestFile.id}/audio`
      const newPlayer = new Tone.Player({
        url: audioUrl,
        loop: true,
        autostart: false,
      }).connect(gainNode)

      // Track the new player
      activePadPlayers.add(newPlayer)

      gainNode.volume.value = -60
      set({ padFilePlayer: newPlayer, padActiveFileId: bestFile.id })

      Tone.loaded().then(() => {
        newPlayer.start(0, 3)  // Start at 3 seconds offset
        gainNode.volume.rampTo(currentVolDb, crossfadeDuration)
      }).catch(e => console.error('Failed to crossfade pad file', e))
    }
  },

  setPadChordType: (type: PadChordType) => {
    set({ padChordType: type })
    const state = get() as any
    if (state.padEnabled) {
       const keyToPlay = state.padKey ?? state.currentSongKey ?? 'C'
       const notes = getChordNotes(keyToPlay, type)
       state.setPadNotes(notes)
    }
  },

  setPadPreset: (preset: PadPreset) => {
    if (get().padEnabled && get().padFilter) {
      get().applyPadPreset(preset)
    } else {
      set({ padPreset: preset })
    }
  },

  setPadAutoTransition: (val: boolean) => {
    set({ padAutoTransition: val })
  }
})
