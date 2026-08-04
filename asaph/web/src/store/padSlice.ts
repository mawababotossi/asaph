/**
 * État du pad. Aucune référence à Tone.js : les nœuds vivent dans `PadEngine`.
 *
 * Ce qui reste ici est de la théorie musicale (quelle note jouer pour quelle
 * tonalité) et de la politique applicative (quand démarrer, quand s'effacer
 * devant les stems). Le graphe audio, lui, est derrière une seule référence.
 */

import type { StateCreator } from 'zustand'

import { PadEngine } from '../audio/PadEngine'
import type { PadPreset } from '../audio/PadEngine'
import { SILENCE_DB } from '../audio/types'
import { volumeToDb } from '../audio/units'
import type { PadFile } from '../types'
import type { RootStore } from './playerStore'

export type { PadPreset }
export type PadChordType = 'major' | 'minor'

/** Fondu de sortie par défaut du pad, en secondes. */
const PAD_FADE_OUT_SECONDS = 2
/** Fondu d'entrée par défaut lors d'une transition automatique, en secondes. */
const PAD_FADE_IN_SECONDS = 2
/** Marge après un fondu avant de libérer le graphe. */
const DISPOSE_MARGIN_MS = 500

export interface PadSlice {
  padEnabled: boolean
  padVolume: number // 0-100
  padKey: string | null // null = auto, suit la tonalité du chant
  padChordType: PadChordType
  padPreset: PadPreset
  padAutoTransition: boolean
  padCurrentNotes: string[]
  padActiveFileId: string | null

  /** Moteur de pad de ce store. */
  padEngine: PadEngine

  togglePad: () => void
  startPad: (fadeInSeconds?: number) => Promise<void>
  stopPad: () => Promise<void>
  fadeOutPad: (seconds: number, stillValid?: () => boolean) => void
  setPadVolume: (val: number) => void
  setPadKey: (key: string | null) => void
  setPadChordType: (type: PadChordType) => void
  setPadPreset: (preset: PadPreset) => void
  setPadAutoTransition: (val: boolean) => void
  setPadNotes: (notes: string[]) => void
  syncPadToSongKey: (key: string | null) => void
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const FLAT_MAP: Record<string, string> = {
  Db: 'C#',
  Eb: 'D#',
  Gb: 'F#',
  Ab: 'G#',
  Bb: 'A#',
}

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
  if (rootIndex === -1) return ['C1', 'G1', 'C2', 'E2', 'G2', 'C3'] // repli
  const third = chordType === 'major' ? 4 : 3
  const fifth = 7

  // Voicing large sur trois octaves : fondamentale1, 5te1, fondamentale2,
  // 3ce2, 5te2, fondamentale3.
  const voicing = [
    { interval: 0, baseOctave: 1 },
    { interval: fifth, baseOctave: 1 },
    { interval: 0, baseOctave: 2 },
    { interval: third, baseOctave: 2 },
    { interval: fifth, baseOctave: 2 },
    { interval: 0, baseOctave: 3 },
  ]

  return voicing.map(({ interval, baseOctave }) => {
    const noteIndex = (rootIndex + interval) % 12
    const octaveOffset = Math.floor((rootIndex + interval) / 12)
    return `${NOTE_NAMES[noteIndex]}${baseOctave + octaveOffset}`
  })
}

/** Le fichier correspondant à la note visée, ou le plus proche chromatiquement. */
export function findClosestNoteFile(files: PadFile[], targetNote: string): PadFile | null {
  if (files.length === 0) return null
  const targetIdx = NOTE_NAMES.indexOf(targetNote)
  if (targetIdx === -1) return files[0]

  const exact = files.find((f) => f.note === targetNote)
  if (exact) return exact

  let best: PadFile | null = null
  let bestDist = Infinity
  for (const f of files) {
    if (!f.note) continue
    const idx = NOTE_NAMES.indexOf(f.note)
    if (idx === -1) continue
    const dist = Math.min(Math.abs(targetIdx - idx), 12 - Math.abs(targetIdx - idx))
    if (dist < bestDist) {
      bestDist = dist
      best = f
    }
  }
  return best ?? files[0]
}

const padFileUrl = (fileId: string): string => `/api/settings/pad-files/${fileId}/audio`

export const createPadSlice: StateCreator<RootStore, [], [], PadSlice> = (set, get) => {
  const engine = new PadEngine()

  /** Décibels correspondant au volume de pad courant. */
  const niveau = (): number => volumeToDb(get().padVolume)

  /** Les fichiers du pack actif, vide en mode synthé. */
  const fichiersDuPack = (): PadFile[] => {
    const state = get()
    const source = state.settings?.pad_source ?? 'synth'
    if (source === 'synth') return []
    const duPack = state.padFiles.filter((f) => f.pack_id === source)
    // Rétro-compatibilité : `pad_source` a longtemps désigné un fichier unique.
    if (duPack.length > 0) return duPack
    const isole = state.padFiles.find((f) => f.id === source)
    return isole ? [isole] : []
  }

  /** La note visée, en tenant compte du mode auto (padKey === null). */
  const noteVisee = (): string => {
    const state = get()
    return normalizeKey(state.padKey ?? state.currentSongKey ?? 'C').root
  }

  return {
    padEnabled: false,
    padVolume: 60,
    padKey: null,
    padChordType: 'major',
    padPreset: 'warm',
    padAutoTransition: true,
    padCurrentNotes: [],
    padActiveFileId: null,

    padEngine: engine,

    startPad: async (fadeInSeconds) => {
      const state = get()
      const fondu = fadeInSeconds ?? state.settings?.pad_fade_in_speed ?? PAD_FADE_IN_SECONDS
      const cible = niveau()

      await engine.resume()
      engine.build(fondu > 0 ? SILENCE_DB : cible)

      const source = state.settings?.pad_source ?? 'synth'
      if (source === 'synth') {
        engine.applyPreset(state.padPreset)
        set({ padCurrentNotes: [], padActiveFileId: null })

        const { root, type } = normalizeKey(state.padKey ?? state.currentSongKey ?? 'C')
        // En mode auto, la tonalité du chant impose aussi le mode majeur/mineur.
        const accord = state.padKey === null && type ? type : state.padChordType
        get().setPadNotes(getChordNotes(root, accord))
      } else {
        const fichier = findClosestNoteFile(fichiersDuPack(), noteVisee())
        if (!fichier) {
          set({ padEnabled: true })
          return
        }
        engine.attachFile(padFileUrl(fichier.id))
        set({ padActiveFileId: fichier.id, padCurrentNotes: [] })
        void engine.startFile()
      }

      if (fondu > 0) engine.rampVolume(cible, fondu)
      set({ padEnabled: true })
    },

    stopPad: async () => {
      engine.stopAll()
      set({ padEnabled: false, padCurrentNotes: [], padActiveFileId: null })
    },

    /**
     * Efface le pad en douceur. `stillValid` est réévalué à l'échéance : si les
     * stems ont été remis en pause entre-temps, le pad doit rester.
     */
    fadeOutPad: (seconds, stillValid) => {
      if (!engine.hasGraph) return
      engine.rampVolume(SILENCE_DB, seconds)
      setTimeout(
        () => {
          if (stillValid && !stillValid()) return
          engine.dispose()
          set({ padEnabled: false, padCurrentNotes: [], padActiveFileId: null })
        },
        seconds * 1000 + DISPOSE_MARGIN_MS,
      )
    },

    togglePad: () => {
      const state = get()
      if (state.padEnabled) {
        state.fadeOutPad(state.settings?.pad_fade_out_speed ?? PAD_FADE_OUT_SECONDS)
        set({ padEnabled: false })
        return
      }
      void get().startPad(0)
    },

    setPadNotes: (notes) => {
      if (!engine.setNotes(get().padCurrentNotes, notes)) return
      set({ padCurrentNotes: notes })
    },

    setPadVolume: (val) => {
      set({ padVolume: val })
      if (get().padEnabled) engine.setVolume(niveau())
    },

    setPadKey: (key) => {
      set({ padKey: key })
      const state = get()
      if (!state.padEnabled) return

      const source = state.settings?.pad_source ?? 'synth'
      if (source === 'synth') {
        const { root, type } = normalizeKey(key ?? state.currentSongKey ?? 'C')
        const accord = key === null && type ? type : state.padChordType
        state.setPadNotes(getChordNotes(root, accord))
        return
      }

      const fichier = findClosestNoteFile(fichiersDuPack(), noteVisee())
      if (!fichier || fichier.id === state.padActiveFileId) return

      engine.crossfadeTo(
        padFileUrl(fichier.id),
        niveau(),
        state.settings?.crossfade_duration ?? 3,
      )
      set({ padActiveFileId: fichier.id })
    },

    setPadChordType: (type) => {
      set({ padChordType: type })
      const state = get()
      if (!state.padEnabled) return
      state.setPadNotes(getChordNotes(state.padKey ?? state.currentSongKey ?? 'C', type))
    },

    setPadPreset: (preset) => {
      if (get().padEnabled && engine.hasGraph) {
        engine.applyPreset(preset, get().padCurrentNotes)
      }
      set({ padPreset: preset })
    },

    setPadAutoTransition: (val) => set({ padAutoTransition: val }),

    /** Recale la nappe sur la tonalité du nouveau chant, en mode auto seulement. */
    syncPadToSongKey: (key) => {
      const state = get()
      if (!state.padEnabled || state.padKey !== null || !key) return
      const { root, type } = normalizeKey(key)
      state.setPadNotes(getChordNotes(root, type ?? state.padChordType))
    },
  }
}
