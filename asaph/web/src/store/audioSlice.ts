/**
 * Couche mince entre l'interface et le moteur audio.
 *
 * Ce fichier n'importe plus Tone.js. Il détient l'état **sérialisable** de la
 * lecture — mixage, position, chant courant — et délègue tout ce qui produit du
 * son à `AudioEngine`. Le découpage du chant (sections, cues) vit dans
 * `songDataSlice`.
 *
 * Aucune variable de module mutable : ce qui doit durer entre deux appels vit
 * dans la fermeture de la fabrique, donc une instance par store, donc un test
 * ne peut plus polluer le suivant.
 */

import type { StateCreator } from 'zustand'

import { AudioEngine } from '../audio/AudioEngine'
import { LoadAbortedError } from '../audio/SongLoader'
import { api } from '../api/client'
import type { Song, StemName, StemState, TabView } from '../types'
import type { RootStore } from './playerStore'

/** Fondu appliqué au chant sortant quand on en charge un autre pendant la lecture. */
const SONG_SWITCH_FADE_SECONDS = 1

/** Délai avant l'écriture du mixage en base, pour ne pas tirer à chaque pixel du fader. */
const MIXER_SAVE_DEBOUNCE_MS = 500

/** Avance du compte à rebours annonçant la section suivante, en secondes. */
const SECTION_COUNTDOWN_SECONDS = 4

export interface AudioSlice {
  // Navigation / UI View
  activeTab: TabView
  setActiveTab: (tab: TabView) => void

  /** Moteur audio de ce store. Ni les composants ni la persistance n'y touchent. */
  audioEngine: AudioEngine

  // State
  isPlaying: boolean
  isReady: boolean
  isLoading: boolean
  loadingProgress: number // 0 to 1
  currentTime: number
  duration: number
  masterVolume: number // 0 to 100
  stems: Record<StemName, StemState>
  /** Stems effectivement câblés pour le chant courant — ce que l'affichage doit montrer. */
  loadedStems: StemName[]

  // Song metadata
  currentSongId: string | null
  currentSongTitle: string
  currentSongArtist: string
  currentSongBpm: number | null
  currentSongKey: string | null
  isLooping: boolean
  autoplay: boolean

  // Fade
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
  toggleLoop: () => void
  loadSong: (song: Song) => Promise<void>
  toggleAutoplay: () => void
  setFadeIn: (seconds: number) => void
  setFadeOut: (seconds: number) => void
  triggerFadeIn: () => void
  triggerFadeOut: () => void
  setPersistMixer: (val: boolean) => void
  _triggerMixerSave: () => void
  _updateTime: () => void
}

/** Vocals muté par défaut : le worship leader chante lui-même. */
const defaultStems = (): Record<StemName, StemState> => ({
  vocals: { volume: 100, muted: true, solo: false, pan: 0 },
  drums: { volume: 100, muted: false, solo: false, pan: 0 },
  bass: { volume: 100, muted: false, solo: false, pan: 0 },
  guitar: { volume: 100, muted: false, solo: false, pan: 0 },
  piano: { volume: 100, muted: false, solo: false, pan: 0 },
  other: { volume: 100, muted: false, solo: false, pan: 0 },
})

const serialisableMix = (stems: Record<StemName, StemState>): Record<string, StemState> =>
  Object.fromEntries(
    Object.entries(stems).map(([name, s]) => [
      name,
      { volume: s.volume, muted: s.muted, solo: s.solo, pan: s.pan },
    ]),
  )

export const createAudioSlice: StateCreator<RootStore, [], [], AudioSlice> = (set, get) => {
  const engine = new AudioEngine()

  /** Minuteries propres à ce store, hors de l'état : rien à rendre à React. */
  const differe: { mixerSave: ReturnType<typeof setTimeout> | null } = { mixerSave: null }

  engine.on('loadprogress', (ratio) => set({ loadingProgress: ratio }))
  engine.on('time', () => get()._updateTime())

  /** Applique l'état de mixage courant au graphe, et le mémorise. */
  const refléterMixage = (): void => {
    engine.applyMix(get().stems)
    get()._triggerMixerSave()
  }

  return {
    activeTab: 'player',
    setActiveTab: (tab) => set({ activeTab: tab }),

    audioEngine: engine,

    isPlaying: false,
    isReady: false,
    isLoading: false,
    loadingProgress: 0,
    currentTime: 0,
    duration: 0,
    masterVolume: 80,
    stems: defaultStems(),
    loadedStems: [],

    currentSongId: null,
    currentSongTitle: '',
    currentSongArtist: '',
    currentSongBpm: null,
    currentSongKey: null,
    isLooping: false,
    autoplay: true,

    fadeInDuration: 0,
    fadeOutDuration: 0,
    persistMixer: false,

    _triggerMixerSave: () => {
      const state = get()
      // En mode « conserver le mixage », le réglage suit l'utilisateur d'un
      // chant à l'autre : l'attacher à un chant n'aurait pas de sens.
      if (state.persistMixer || !state.currentSongId) return

      if (differe.mixerSave) clearTimeout(differe.mixerSave)
      const songId = state.currentSongId
      const mixage = serialisableMix(state.stems)
      const masterVolume = state.masterVolume

      differe.mixerSave = setTimeout(() => {
        differe.mixerSave = null
        const enregistre = { stems: mixage as Record<StemName, StemState>, masterVolume }
        api
          .updateMixerState(songId, enregistre)
          // La bibliothèque détient l'objet `Song` que rechargera le prochain
          // retour sur ce chant : sans cette mise à jour, elle servirait un
          // mixage périmé alors que la base, elle, est à jour.
          .then(() => get().patchSong(songId, { mixer_state: enregistre }))
          .catch((e) => console.error('Failed to save mixer state', e))
      }, MIXER_SAVE_DEBOUNCE_MS)
    },

    _updateTime: () => {
      const seconds = engine.position
      const state = get()

      if (state.isLooping && seconds < state.currentTime - 0.1) {
        set({ loopCount: state.loopCount + 1 })
      }

      if (seconds >= state.duration) {
        engine.stop()
        set({
          isPlaying: false,
          currentTime: 0,
          activeSectionId: null,
          upcomingSectionId: null,
          activeCueId: null,
        })
        if (state.padAutoTransition && !state.padEnabled) void state.startPad()
        return
      }

      let sectionActive: string | null = null
      for (const section of state.currentSongSections) {
        if (seconds >= section.start && seconds < section.end) {
          sectionActive = section.id
          break
        }
      }

      // Une section mise en file prend la main dès que la précédente se termine.
      if (sectionActive !== state.activeSectionId && state.queuedSectionId) {
        const enFile = state.queuedSectionId
        set({ currentTime: seconds, activeSectionId: sectionActive })
        get().seekToSection(enFile)
        return
      }

      let sectionAVenir: string | null = null
      let cueActive: string | null = null
      if (state.cuesEnabled) {
        for (const section of state.currentSongSections) {
          const restant = section.start - seconds
          if (restant > 0 && restant <= SECTION_COUNTDOWN_SECONDS) {
            sectionAVenir = section.id
            break
          }
        }
        for (const cue of state.currentSongCues) {
          if (seconds >= cue.timestamp - cue.countdown_seconds && seconds < cue.timestamp) {
            cueActive = cue.id
            break
          }
        }
      }

      set({
        currentTime: seconds,
        ...(sectionActive !== state.activeSectionId ? { activeSectionId: sectionActive } : {}),
        ...(cueActive !== state.activeCueId ? { activeCueId: cueActive } : {}),
        ...(sectionAVenir !== state.upcomingSectionId ? { upcomingSectionId: sectionAVenir } : {}),
      })
    },

    togglePlay: async () => {
      const state = get()
      if (!state.isReady) return

      if (state.isPlaying) {
        set({ isPlaying: false })
        engine.pause()
        return
      }

      if (state.padAutoTransition && state.padEnabled) {
        state.fadeOutPad(state.settings?.pad_fade_out_speed ?? 4, () => get().isPlaying)
      }

      if (state.fadeOutDuration > 0 && state.duration > state.fadeOutDuration) {
        engine.scheduleAt(state.duration - state.fadeOutDuration, () => get().triggerFadeOut())
      }

      await engine.start(state.fadeInDuration)
      set({ isPlaying: true })
    },

    setMasterVolume: (val) => {
      engine.setMasterVolume(val)
      set({ masterVolume: val })
      get()._triggerMixerSave()
    },

    setStemVolume: (stemName, val) => {
      set((state) => ({
        stems: { ...state.stems, [stemName]: { ...state.stems[stemName], volume: val } },
      }))
      refléterMixage()
    },

    setStemPan: (stemName, val) => {
      const borne = Math.max(-1, Math.min(1, val))
      set((state) => ({
        stems: { ...state.stems, [stemName]: { ...state.stems[stemName], pan: borne } },
      }))
      refléterMixage()
    },

    toggleMute: (stemName) => {
      set((state) => ({
        stems: {
          ...state.stems,
          [stemName]: { ...state.stems[stemName], muted: !state.stems[stemName].muted },
        },
      }))
      refléterMixage()
    },

    toggleSolo: (stemName) => {
      set((state) => ({
        stems: {
          ...state.stems,
          [stemName]: { ...state.stems[stemName], solo: !state.stems[stemName].solo },
        },
      }))
      refléterMixage()
    },

    recalculateMutes: () => engine.applyMix(get().stems),

    seek: (time) => {
      engine.seek(time)
      set({ currentTime: time })
    },

    seekToSection: (sectionId) => {
      const section = get().currentSongSections.find((s) => s.id === sectionId)
      if (!section) return
      engine.seek(section.start)
      set({
        currentTime: section.start,
        activeSectionId: section.id,
        selectedSectionId: section.id,
        queuedSectionId: null,
      })
    },

    queueSection: (sectionId) => {
      const state = get()
      const mode = state.settings?.section_nav_mode ?? 'finish_first'
      if (mode === 'immediate' || !state.isPlaying) {
        state.seekToSection(sectionId)
      } else {
        set({ queuedSectionId: sectionId, selectedSectionId: sectionId })
      }
    },

    toggleLoop: () => {
      const state = get()
      if (state.isLooping) {
        engine.setLooping(false)
        set({ isLooping: false, loopCount: 0 })
        return
      }

      const quantifier = (valeur: number): number => {
        if (!state.beatQuantize || !state.currentSongBpm) return valeur
        const battement = 60 / state.currentSongBpm
        return Math.round(valeur / battement) * battement
      }

      const region =
        state.loopMode === 'custom' && state.customLoopStart !== null && state.customLoopEnd !== null
          ? { start: state.customLoopStart, end: state.customLoopEnd }
          : state.currentSongSections.find((s) => s.id === state.activeSectionId)

      if (!region) return
      engine.setLoopPoints(quantifier(region.start), quantifier(region.end))
      engine.setLooping(true)
      set({ isLooping: true, loopCount: 0 })
    },

    triggerFadeIn: () => engine.fadeIn(get().fadeInDuration),
    triggerFadeOut: () => engine.fadeOut(get().fadeOutDuration),

    setFadeIn: (seconds) => {
      set({ fadeInDuration: seconds })
      const { currentSongId, fadeOutDuration } = get()
      if (currentSongId) {
        api
          .updateFade(currentSongId, { fade_in: seconds, fade_out: fadeOutDuration })
          .then(() => get().patchSong(currentSongId, { fade_in: seconds }))
          .catch(console.error)
      }
    },

    setFadeOut: (seconds) => {
      set({ fadeOutDuration: seconds })
      const { currentSongId, fadeInDuration } = get()
      if (currentSongId) {
        api
          .updateFade(currentSongId, { fade_in: fadeInDuration, fade_out: seconds })
          .then(() => get().patchSong(currentSongId, { fade_out: seconds }))
          .catch(console.error)
      }
    },

    setPersistMixer: (val) => set({ persistMixer: val }),

    toggleAutoplay: () => set((state) => ({ autoplay: !state.autoplay })),

    loadSong: async (song) => {
      const state = get()
      const songId = song.id

      if (state.padEnabled) {
        void state.stopPad()
      }

      // Métadonnées publiées tout de suite : le pad doit pouvoir démarrer dans
      // la bonne tonalité sans attendre le décodage des stems.
      set({
        currentSongId: songId,
        currentSongKey: song.key,
        currentSongBpm: song.bpm,
        currentSongTitle: song.title || 'Inconnu',
        currentSongArtist: song.artist || 'Inconnu',
        currentSongSections: song.sections || [],
        currentSongCues: song.cues || [],
        fadeInDuration: song.fade_in || state.settings?.default_fade_in || 0,
        fadeOutDuration: song.fade_out || state.settings?.default_fade_out || 0,
      })

      // Le pad démarre avant l'arrêt des stems : c'est lui qui comble le trou.
      if (state.padAutoTransition && state.isReady) {
        void get().startPad()
      }

      if (state.isPlaying) {
        set({ isPlaying: false })
        engine.fadeOut(SONG_SWITCH_FADE_SECONDS)
        await new Promise((resolve) => setTimeout(resolve, SONG_SWITCH_FADE_SECONDS * 1000))
      }

      // Trois sources possibles pour le mixage de départ, par ordre de priorité.
      const mixage = defaultStems()
      let masterVolume = get().masterVolume
      if (state.persistMixer) {
        for (const name of Object.keys(mixage) as StemName[]) {
          mixage[name] = { ...state.stems[name] }
        }
      } else if (song.mixer_state?.stems) {
        for (const name of Object.keys(mixage) as StemName[]) {
          const enregistre = song.mixer_state.stems[name]
          if (!enregistre) continue
          mixage[name] = {
            ...mixage[name],
            volume: enregistre.volume,
            muted: enregistre.muted,
            pan: enregistre.pan ?? 0,
          }
        }
        masterVolume = song.mixer_state.masterVolume
      }

      set({
        isReady: false,
        isLoading: true,
        loadingProgress: 0,
        isPlaying: false,
        currentTime: 0,
        duration: 0,
        stems: mixage,
        loadedStems: [],
        masterVolume,
      })

      try {
        const { duration, stems } = await engine.load(
          { id: songId, stems: song.stems as StemName[], duration: song.duration },
          { stems: mixage, masterVolume },
        )

        set({
          isReady: true,
          isLoading: false,
          loadingProgress: 1,
          duration,
          loadedStems: stems,
          activeCueId: null,
          upcomingSectionId: null,
        })

        get().syncPadToSongKey(song.key)
        engine.applyMix(get().stems)

        if (get().autoplay && !get().isPlaying) {
          void get().togglePlay()
        }
        get().prefetchNextSong(songId)
      } catch (erreur) {
        // Un chargement annulé l'a été par un autre, déjà en cours : il est
        // seul légitime à écrire dans l'état.
        if (erreur instanceof LoadAbortedError) return
        console.error('Failed to load song', erreur)
        set({ isLoading: false, isReady: false })
      }
    },
  }
}
