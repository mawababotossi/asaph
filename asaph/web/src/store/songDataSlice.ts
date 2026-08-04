/**
 * Sections et cues du chant courant : état et persistance.
 *
 * Extrait de `audioSlice` au Lot 2. Ce sont des données applicatives —
 * découpage du chant, repères pour les musiciens — qui n'ont aucun rapport avec
 * la production du son : le moteur audio ne connaît que des secondes. Les
 * garder ensemble faisait de `audioSlice` un fourre-tout de 818 lignes.
 *
 * La navigation *dans* ces sections (`seekToSection`, `queueSection`) reste
 * côté audio : elle commande le Transport.
 */

import type { StateCreator } from 'zustand'

import { api } from '../api/client'
import type { BandCue, SongSection } from '../types'
import type { RootStore } from './playerStore'

export interface SongDataSlice {
  currentSongSections: SongSection[]
  currentSongCues: BandCue[]
  cuesEnabled: boolean

  /** Section contenant la tête de lecture. */
  activeSectionId: string | null
  /** Section annoncée par le compte à rebours. */
  upcomingSectionId: string | null
  /** Section choisie à l'écran, qui n'est pas forcément celle qui joue. */
  selectedSectionId: string | null
  /** Section qui prendra la main à la fin de la section courante. */
  queuedSectionId: string | null
  activeCueId: string | null

  setSections: (sections: SongSection[]) => void
  addSection: (sectionParams: Partial<SongSection>) => Promise<void>
  updateSection: (sectionId: string, updates: Partial<SongSection>) => Promise<void>
  deleteSection: (sectionId: string) => Promise<void>
  redetectSections: () => Promise<void>
  setSelectedSection: (id: string | null) => void

  addCue: (cueParams: Partial<BandCue>) => Promise<void>
  updateCue: (cueId: string, updates: Partial<BandCue>) => Promise<void>
  deleteCue: (cueId: string) => Promise<void>
  toggleCues: () => void
}

export const createSongDataSlice: StateCreator<RootStore, [], [], SongDataSlice> = (set, get) => ({
  currentSongSections: [],
  currentSongCues: [],
  cuesEnabled: true,

  activeSectionId: null,
  upcomingSectionId: null,
  selectedSectionId: null,
  queuedSectionId: null,
  activeCueId: null,

  setSections: (sections) => set({ currentSongSections: sections }),
  setSelectedSection: (id) => set({ selectedSectionId: id }),

  addSection: async (sectionParams) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const nouvelle = await api.addSection(currentSongId, sectionParams)
      const sections = [...get().currentSongSections, nouvelle].sort((a, b) => a.start - b.start)
      set({ currentSongSections: sections })
    } catch (e) {
      console.error('Failed to add section', e)
    }
  },

  /** Optimiste : l'écran suit la souris, la base rattrape ensuite. */
  updateSection: async (sectionId, updates) => {
    const { currentSongId } = get()
    if (!currentSongId) return

    const sections = get()
      .currentSongSections.map((s) => (s.id === sectionId ? { ...s, ...updates } : s))
      .sort((a, b) => a.start - b.start)
    set({ currentSongSections: sections })

    // Étirer la section qu'on est en train de boucler doit déplacer la boucle
    // sans attendre la réponse du serveur.
    const state = get()
    if (state.isLooping && state.activeSectionId === sectionId) {
      const modifiee = sections.find((s) => s.id === sectionId)
      if (modifiee) state.audioEngine.setLoopPoints(modifiee.start, modifiee.end)
    }

    api.updateSectionById(currentSongId, sectionId, updates).catch((e) => {
      console.error('Failed to save section update', e)
    })
  },

  deleteSection: async (sectionId) => {
    const { currentSongId, currentSongSections, activeSectionId } = get()
    if (!currentSongId) return
    try {
      await api.deleteSectionById(currentSongId, sectionId)
      set({
        currentSongSections: currentSongSections.filter((s) => s.id !== sectionId),
        ...(activeSectionId === sectionId ? { activeSectionId: null } : {}),
      })
    } catch (e) {
      console.error('Failed to delete section', e)
    }
  },

  redetectSections: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      set({ currentSongSections: await api.redetectSections(currentSongId) })
    } catch (e) {
      console.error('Failed to redetect sections', e)
    }
  },

  addCue: async (cueParams) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const nouvelle = await api.addCue(currentSongId, cueParams)
      const cues = [...get().currentSongCues, nouvelle].sort((a, b) => a.timestamp - b.timestamp)
      set({ currentSongCues: cues })
    } catch (e) {
      console.error('Failed to add cue', e)
    }
  },

  updateCue: async (cueId, updates) => {
    const { currentSongId } = get()
    if (!currentSongId) return
    const cues = get()
      .currentSongCues.map((c) => (c.id === cueId ? { ...c, ...updates } : c))
      .sort((a, b) => a.timestamp - b.timestamp)
    set({ currentSongCues: cues })
    api.updateCueById(currentSongId, cueId, updates).catch((e) => {
      console.error('Failed to save cue update', e)
    })
  },

  deleteCue: async (cueId) => {
    const { currentSongId, currentSongCues } = get()
    if (!currentSongId) return
    try {
      await api.deleteCueById(currentSongId, cueId)
      set({ currentSongCues: currentSongCues.filter((c) => c.id !== cueId) })
    } catch (e) {
      console.error('Failed to delete cue', e)
    }
  },

  /** Couper les repères éteint aussi ce qui est affiché à l'instant. */
  toggleCues: () =>
    set((state) => ({
      cuesEnabled: !state.cuesEnabled,
      activeCueId: state.cuesEnabled ? null : state.activeCueId,
      upcomingSectionId: state.cuesEnabled ? null : state.upcomingSectionId,
    })),
})
