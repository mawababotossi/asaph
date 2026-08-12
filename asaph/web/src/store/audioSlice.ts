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
import { SPLICE_FADE_SECONDS } from '../audio/types'
import { api } from '../api/client'
import type { PreloadMode, Song, StemName, StemState, TabView } from '../types'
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
  /**
   * Stems annoncés par le chant mais pas encore câblés.
   *
   * Le chant est déclaré prêt dès que les stems audibles le sont ; ceux qui
   * étaient coupés arrivent après. Démuter l'un d'eux avant son arrivée est
   * légitime et sans danger — il faut seulement pouvoir le signaler, plutôt que
   * de laisser croire à une piste muette.
   */
  pendingStems: StemName[]

  /**
   * Avancement du préchargement du culte, de 0 à 1. `null` : rien en cours.
   *
   * Discret par nature : c'est du travail de fond, et il ne doit jamais donner
   * l'impression qu'il faut l'attendre pour commencer à jouer.
   */
  preloadProgress: number | null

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
  /** Met en cache disque tout le culte. Appelé à l'entrée dans JOUER. */
  prefetchSetlist: () => Promise<void>
  /** Met en cache le chant suivant pendant qu'on joue le courant. */
  prefetchNextSong: (currentSongId: string) => void
  _triggerMixerSave: () => void
  _updateTime: () => void
}

/**
 * Traduit le réglage `auto` en mode concret.
 *
 * `deviceMemory` n'est pas universel — Firefox et Safari ne l'exposent pas.
 * Son absence est traitée comme une machine modeste : précharger toute une
 * bibliothèque sur un vieil iPad coûte plus cher que le peu qu'on y gagne.
 */
function modeEffectif(mode: PreloadMode): Exclude<PreloadMode, 'auto'> {
  if (mode !== 'auto') return mode
  return grosseMachine() ? 'complet' : 'suivant'
}

/** Assez de mémoire pour se permettre un décodage d'avance. Voir ci-dessus. */
function grosseMachine(): boolean {
  const memoire = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return (memoire ?? 0) >= 8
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

  // Les stems tardifs arrivent longtemps après `loadSong` : c'est le moteur qui
  // annonce leur câblage, le store se contente de le refléter.
  engine.on('stemsattached', (arrives) =>
    set((state) => ({
      loadedStems: [...state.loadedStems, ...arrives],
      pendingStems: state.pendingStems.filter((name) => !arrives.includes(name)),
    })),
  )

  /** Applique l'état de mixage courant au graphe, et le mémorise. */
  const refléterMixage = (): void => {
    engine.applyMix(get().stems)
    get()._triggerMixerSave()
  }

  /**
   * Réclame les stems qu'on vient de rendre audibles.
   *
   * Sur une machine modeste, un stem coupé n'est pas décodé au chargement : ses
   * deux cents mégaoctets n'auraient servi à personne. Le démuter — ou mettre
   * une autre tranche en solo, ce qui revient à couper celle-ci — est le moment
   * où il faut aller le chercher. Sans effet quand il est déjà là.
   */
  const reclamerLesStemsAudibles = (): void => {
    const { stems, pendingStems } = get()
    if (pendingStems.length === 0) return
    const auSolo = Object.values(stems).some((stem) => stem.solo)
    engine.demanderStems(
      pendingStems.filter((nom) => (auSolo ? stems[nom].solo : !stems[nom].muted)),
    )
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
    pendingStems: [],
    preloadProgress: null,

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

      // Un saut armé se raconte en temps musicaux, pas en secondes : « dans
      // 3 temps » est ce qu'un musicien peut suivre en jouant.
      let restants = state.beatsUntilJump
      if (state.jumpAt !== null) {
        restants = state.beatGrid?.beatsBetween(seconds, state.jumpAt) ?? null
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
        ...(restants !== state.beatsUntilJump ? { beatsUntilJump: restants } : {}),
      })
    },

    togglePlay: async () => {
      const state = get()
      if (!state.isReady) return

      if (state.isPlaying) {
        set({ isPlaying: false })
        engine.pause()
        // Le pad s'efface pendant la lecture ; à la pause, il redevient ce qui
        // tient la salle. Sans ce rappel, une pause survenue au milieu de la
        // descente laisse une nappe allumée dans l'interface et muette dans la
        // salle : le garde-fou de `fadeOutPad` annule la destruction, pas la
        // rampe déjà lancée.
        get().restorePadLevel(state.settings?.pad_fade_in_speed ?? 2)
        return
      }

      // Le pad continu ne s'efface jamais de lui-même : il tient sous les stems
      // et ne s'arrête qu'au bouton PAD. C'est la façon dont on se sert d'une
      // nappe pendant un culte entier, plutôt que chant par chant.
      if (state.padAutoTransition && state.padEnabled && !state.settings?.pad_continuous) {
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
      reclamerLesStemsAudibles()
    },

    toggleSolo: (stemName) => {
      set((state) => ({
        stems: {
          ...state.stems,
          [stemName]: { ...state.stems[stemName], solo: !state.stems[stemName].solo },
        },
      }))
      refléterMixage()
      reclamerLesStemsAudibles()
    },

    recalculateMutes: () => engine.applyMix(get().stems),

    seek: (time) => {
      engine.seek(time)
      set({ currentTime: time })
    },

    /**
     * Va au début d'une section, tout de suite.
     *
     * Passe par `jumpTo` et non `seek` : c'est un saut délibéré, il mérite le
     * raccord de 25 ms qui en supprime le clic. Un saut armé encore en attente
     * est désarmé — l'ordre le plus récent gagne.
     */
    seekToSection: (sectionId) => {
      const section = get().currentSongSections.find((s) => s.id === sectionId)
      if (!section) return
      engine.cancelJump()
      engine.jumpTo(section.start)
      set({
        currentTime: section.start,
        activeSectionId: section.id,
        selectedSectionId: section.id,
        queuedSectionId: null,
        jumpAt: null,
        beatsUntilJump: null,
      })
    },

    /**
     * Demande une section — la porte d'entrée de la navigation musicale.
     *
     * Quatre conduites possibles, choisies dans les réglages, et deux replis
     * qui ne se discutent pas : à l'arrêt on saute tout de suite (il n'y a rien
     * à respecter), et sans grille exploitable aussi (il vaut mieux un saut
     * brut qu'un saut promis qui n'arrive jamais).
     */
    queueSection: (sectionId) => {
      const state = get()
      const section = state.currentSongSections.find((s) => s.id === sectionId)
      if (!section) return

      const mode = state.settings?.section_nav_mode ?? 'finish_first'
      if (mode === 'immediate' || !state.isPlaying) {
        state.seekToSection(sectionId)
        return
      }

      if (mode === 'finish_first') {
        engine.cancelJump()
        set({
          queuedSectionId: sectionId,
          selectedSectionId: sectionId,
          jumpAt: null,
          beatsUntilJump: null,
        })
        return
      }

      const unite = mode === 'next_bar' ? 'bar' : 'beat'
      const position = engine.position
      // La frontière doit laisser au raccord le temps de fermer le son : viser
      // un temps fort situé à 5 ms, c'est garantir le clic qu'on veut éviter.
      const frontiere = state.beatGrid?.nextBoundary(position, unite, SPLICE_FADE_SECONDS) ?? null
      if (frontiere === null) {
        state.seekToSection(sectionId)
        return
      }

      engine.armJump(section.start, frontiere, () => {
        set({
          queuedSectionId: null,
          jumpAt: null,
          beatsUntilJump: null,
          activeSectionId: section.id,
          currentTime: section.start,
        })
      })

      set({
        queuedSectionId: sectionId,
        selectedSectionId: sectionId,
        jumpAt: frontiere,
        beatsUntilJump: state.beatGrid?.beatsBetween(position, frontiere) ?? null,
      })
    },

    toggleLoop: () => {
      const state = get()
      if (state.isLooping) {
        engine.setLooping(false)
        set({ isLooping: false, loopCount: 0 })
        return
      }

      /**
       * Recale un point de boucle sur la mesure la plus proche.
       *
       * Une boucle qui démarre trois dixièmes après la mesure tourne juste et
       * s'entend faux ; c'est le défaut le plus audible du bouclage de section,
       * les frontières détectées automatiquement tombant presque toujours un
       * peu après le vrai début.
       *
       * Sans grille, on retombe sur l'arrondi au battement déduit du BPM
       * annoncé — moins fidèle, mais c'est ce qui existait avant le Lot 5 et
       * cela vaut mieux que rien.
       */
      const quantifier = (valeur: number): number => {
        if (!state.beatQuantize) return valeur
        if (state.beatGrid) return state.beatGrid.snapToBar(valeur)
        if (!state.currentSongBpm) return valeur
        const battement = 60 / state.currentSongBpm
        return Math.round(valeur / battement) * battement
      }

      const region =
        state.loopMode === 'custom' && state.customLoopStart !== null && state.customLoopEnd !== null
          ? { start: state.customLoopStart, end: state.customLoopEnd }
          : state.currentSongSections.find((s) => s.id === state.activeSectionId)

      if (!region) return

      let debut = quantifier(region.start)
      let fin = quantifier(region.end)
      // Une section plus courte qu'une mesure verrait ses deux bornes recalées
      // sur le même temps fort : une boucle de durée nulle, donc un silence
      // bloqué. Dans ce cas la section brute est le moindre mal.
      if (fin - debut < 0.1) {
        debut = region.start
        fin = region.end
      }
      engine.setLoopPoints(debut, fin)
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

    prefetchSetlist: async () => {
      const etat = get()
      if (modeEffectif(etat.settings?.preload_mode ?? 'auto') !== 'complet') return
      if (etat.preloadProgress !== null) return // déjà en cours

      const chants = etat.songs
        .filter((s) => s.status === 'ready' && s.stems?.length)
        .map((s) => ({ id: s.id, stems: s.stems as StemName[], duration: s.duration }))
      if (chants.length === 0) return

      set({ preloadProgress: 0 })
      try {
        await engine.prefetch(chants, {
          onProgress: (ratio) => set({ preloadProgress: ratio }),
        })
      } finally {
        set({ preloadProgress: null })
      }
    },

    /**
     * Le chant d'après, mis en cache pendant qu'on joue le courant.
     *
     * Effort au mieux, et volontairement non attendu : c'est le chargement du
     * chant en cours qui a la priorité, celui-ci ne fait que profiter du calme
     * qui suit. Ne rien précharger n'a aucune conséquence visible.
     */
    prefetchNextSong: (currentSongId) => {
      const etat = get()
      const index = etat.songs.findIndex((s) => s.id === currentSongId)
      const suivant = index >= 0 ? etat.songs[index + 1] : undefined
      if (!suivant) return

      // Le pad du chant d'après est décodé ici même : c'est le moment où l'on
      // sait quelle tonalité vient, et le seul où l'on a du temps devant soi.
      //
      // Mais un pad décodé pèse ~230 Mo, et celui-ci s'ajoute à celui qui joue,
      // aux six stems du chant courant et à ceux qu'on précharge : sur une
      // machine modeste, c'est ce cumul qui fait tomber l'onglet. On s'en prive
      // donc en dessous de 8 Go — la nappe démarre de toute façon à l'instant
      // du clic sur le pad déjà décodé, puis rejoint la bonne tonalité ; le
      // préchauffage ne fait qu'épargner ce rattrapage, il n'en dépend pas.
      if (grosseMachine()) etat.warmPadFiles([suivant.key])

      if (modeEffectif(etat.settings?.preload_mode ?? 'auto') === 'desactive') return
      if (!suivant.stems?.length || suivant.status !== 'ready') return

      void engine
        .prefetch([{ id: suivant.id, stems: suivant.stems as StemName[], duration: suivant.duration }])
        .catch(() => {})
    },

    toggleAutoplay: () => set((state) => ({ autoplay: !state.autoplay })),

    loadSong: async (song) => {
      const state = get()
      const songId = song.id

      // Le pad **n'est pas coupé** : c'est lui qui couvre le passage d'un chant
      // à l'autre, et il ne peut pas le couvrir s'il s'arrête à l'instant même
      // où le trou s'ouvre. Il était jusqu'ici arrêté net — `stopAll()`, sans le
      // moindre fondu — puis relancé de zéro quelques lignes plus bas : le
      // fichier était retéléchargé, redécodé, et la nappe rentrait en retard
      // après avoir claqué à la sortie. Il reste maintenant en place et se
      // recale sur la nouvelle tonalité juste après, en glissant ou par fondu
      // enchaîné selon l'écart.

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
        currentSongLyrics: song.lyrics || [],
        queuedSectionId: null,
        jumpAt: null,
        beatsUntilJump: null,
        fadeInDuration: song.fade_in || state.settings?.default_fade_in || 0,
        fadeOutDuration: song.fade_out || state.settings?.default_fade_out || 0,
      })

      // La grille avant les stems : la quantification doit être en place avant
      // que le premier saut soit possible, et elle ne dépend d'aucun décodage.
      get().setBeatGrid(song.beatgrid ?? null)

      // L'inventaire des transcriptions part tout de suite et n'est pas
      // attendu : il ne décide que de l'affichage d'une bascule sur la tranche
      // de mixage, et faire patienter le chargement du chant pour cela serait
      // hors de proportion. Il remet aussi à plat ce qui restait du chant
      // précédent, ce qui doit arriver que la requête aboutisse ou non.
      void get().loadTranscriptions(songId)

      // Le pad démarre avant l'arrêt des stems : c'est lui qui comble le trou.
      // S'il tourne déjà, on le laisse tourner et on le recale — le relancer
      // reviendrait à reconstruire le graphe, donc à couper le son qu'on
      // cherche précisément à ne pas interrompre.
      if (state.padEnabled) {
        // Le niveau d'abord, la tonalité ensuite : un fondu enchaîné impose son
        // propre départ, et le rappel de niveau l'effacerait s'il venait après.
        get().restorePadLevel()
        get().syncPadToSongKey(song.key)
      } else if (state.padAutoTransition && state.isReady) {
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
        pendingStems: [],
        masterVolume,
      })

      try {
        const { duration, stems, pending } = await engine.load(
          { id: songId, stems: song.stems as StemName[], duration: song.duration },
          { stems: mixage, masterVolume },
        )

        set({
          isReady: true,
          isLoading: false,
          loadingProgress: 1,
          duration,
          loadedStems: stems,
          pendingStems: pending,
          activeCueId: null,
          upcomingSectionId: null,
        })

        // La tonalité du pad a déjà été recalée avant le chargement des stems,
        // là où elle sert : attendre le décodage pour le faire, c'était laisser
        // la nappe dans l'ancienne tonalité pendant tout ce temps.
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
