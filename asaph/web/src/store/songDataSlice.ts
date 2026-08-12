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
import { BeatGrid } from '../audio/BeatGrid'
import type { BandCue, BeatGridData, LyricBlock, SongSection } from '../types'
import type { RootStore } from './playerStore'

/**
 * Le bloc de paroles qui se chante sur une section donnée.
 *
 * Fonction libre plutôt que méthode du store : elle est pure, et les deux
 * écrans comme les tests l'appellent sans avoir à monter un store.
 */
export function blocDeSection(
  lyrics: LyricBlock[],
  sectionId: string | null,
): LyricBlock | null {
  if (!sectionId) return null
  return lyrics.find((bloc) => bloc.section_ids.includes(sectionId)) ?? null
}

/**
 * La section qui va se jouer après celle en cours.
 *
 * Un saut armé fait autorité : c'est justement lui qui rend Asaph non-linéaire,
 * et annoncer la section d'après dans le temps alors qu'on va sauter ailleurs
 * serait un mensonge — au pire moment, celui où on se prépare à chanter. Sans
 * saut armé, la suite est simplement la section suivante dans le temps ; la
 * dernière n'en a pas.
 */
export function sectionSuivante(
  sections: SongSection[],
  activeSectionId: string | null,
  queuedSectionId: string | null,
): SongSection | null {
  if (queuedSectionId) {
    return sections.find((s) => s.id === queuedSectionId) ?? null
  }
  const rang = sections.findIndex((s) => s.id === activeSectionId)
  if (rang < 0) return null
  return sections[rang + 1] ?? null
}

export interface SongDataSlice {
  currentSongSections: SongSection[]
  currentSongCues: BandCue[]
  currentSongLyrics: LyricBlock[]
  cuesEnabled: boolean

  /**
   * La grille rythmique du chant courant, **déjà mise à l'échelle du tempo**.
   *
   * C'est celle que lisent la quantification et l'affichage : ses instants sont
   * exprimés dans le temps du Transport, seul repère que le moteur sache viser.
   * `null` veut dire « pas de quantification possible », et tous les modes de
   * saut retombent alors sur l'immédiat.
   */
  beatGrid: BeatGrid | null
  /** La grille telle que détectée, à vitesse normale. Source de toute remise à l'échelle. */
  _baseBeatGrid: BeatGrid | null

  setBeatGrid: (data: BeatGridData | null) => void
  /** Recalcule `beatGrid` pour une vitesse de lecture donnée. Appelé par le tempo. */
  _rescaleBeatGrid: (rate: number) => void
  /** Enregistre une grille corrigée à la main. */
  saveBeatGrid: (grid: BeatGrid) => Promise<void>
  /** Relance la détection côté serveur. Écrase une correction manuelle. */
  redetectBeatGrid: () => Promise<void>

  /** Section contenant la tête de lecture. */
  activeSectionId: string | null
  /** Section annoncée par le compte à rebours. */
  upcomingSectionId: string | null
  /** Section choisie à l'écran, qui n'est pas forcément celle qui joue. */
  selectedSectionId: string | null
  /** Section qui prendra la main : à la fin de la courante, ou sur un temps armé. */
  queuedSectionId: string | null
  /**
   * Instant du Transport où le saut armé aura lieu. `null` : rien d'armé, ou
   * une mise en file qui n'a pas d'échéance (mode « finir la section »).
   */
  jumpAt: number | null
  /** Temps musicaux restant avant le saut armé, pour l'annonce « dans 3 temps ». */
  beatsUntilJump: number | null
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

  /** Pose des paroles sans les enregistrer — chargement d'un chant, ou aperçu d'import. */
  setLyrics: (lyrics: LyricBlock[]) => void
  /** Enregistre l'état complet. Optimiste, comme l'édition des sections. */
  saveLyrics: (lyrics: LyricBlock[]) => Promise<void>
  /**
   * Analyse un fichier et renvoie ce que le serveur propose, **sans enregistrer**.
   * C'est l'éditeur qui décide d'appeler `saveLyrics` ensuite.
   */
  importLyrics: (file: File) => Promise<LyricBlock[]>
}

export const createSongDataSlice: StateCreator<RootStore, [], [], SongDataSlice> = (set, get) => ({
  currentSongSections: [],
  currentSongCues: [],
  currentSongLyrics: [],
  cuesEnabled: true,

  beatGrid: null,
  _baseBeatGrid: null,

  activeSectionId: null,
  upcomingSectionId: null,
  selectedSectionId: null,
  queuedSectionId: null,
  jumpAt: null,
  beatsUntilJump: null,
  activeCueId: null,

  setSections: (sections) => set({ currentSongSections: sections }),
  setSelectedSection: (id) => set({ selectedSectionId: id }),

  setBeatGrid: (data) => {
    const base = BeatGrid.from(data)
    set({ _baseBeatGrid: base, beatGrid: base?.withRate(get().tempoAdjustment) ?? null })
  },

  _rescaleBeatGrid: (rate) => {
    const base = get()._baseBeatGrid
    set({ beatGrid: base?.withRate(rate) ?? null })
  },

  /**
   * Optimiste, comme l'édition des sections : la grille corrigée sert
   * immédiatement, la base rattrape. Un tap tempo ne peut pas attendre un
   * aller-retour réseau pour changer ce qu'on entend.
   */
  saveBeatGrid: async (grid) => {
    const { currentSongId } = get()
    if (!currentSongId) return

    get().setBeatGrid(grid.toData())
    try {
      const enregistree = await api.updateBeatgrid(currentSongId, grid.toData())
      get().patchSong(currentSongId, { beatgrid: enregistree })
    } catch (e) {
      console.error('Failed to save beatgrid', e)
    }
  },

  redetectBeatGrid: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return
    try {
      const detectee = await api.redetectBeatgrid(currentSongId)
      get().setBeatGrid(detectee)
      get().patchSong(currentSongId, { beatgrid: detectee })
    } catch (e) {
      console.error('Failed to redetect beatgrid', e)
    }
  },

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

  setLyrics: (lyrics) => set({ currentSongLyrics: lyrics }),

  /**
   * Optimiste : le texte affiché change tout de suite, la base rattrape.
   *
   * `api.updateLyrics` passe par la file hors ligne, donc une saisie faite
   * pendant que le backend est arrêté n'est pas perdue — elle repart au retour.
   */
  saveLyrics: async (lyrics) => {
    const { currentSongId } = get()
    if (!currentSongId) return

    set({ currentSongLyrics: lyrics })
    get().patchSong(currentSongId, { lyrics })
    try {
      await api.updateLyrics(currentSongId, lyrics)
    } catch (e) {
      console.error('Failed to save lyrics', e)
    }
  },

  importLyrics: async (file) => {
    const { currentSongId } = get()
    if (!currentSongId) return []
    return api.importLyrics(currentSongId, file)
  },

  /** Couper les repères éteint aussi ce qui est affiché à l'instant. */
  toggleCues: () =>
    set((state) => ({
      cuesEnabled: !state.cuesEnabled,
      activeCueId: state.cuesEnabled ? null : state.activeCueId,
      upcomingSectionId: state.cuesEnabled ? null : state.upcomingSectionId,
    })),
})
