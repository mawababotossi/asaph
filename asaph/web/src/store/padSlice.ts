/**
 * État du pad. Aucune référence à Tone.js : les nœuds vivent dans `PadEngine`.
 *
 * Ce qui reste ici est de la théorie musicale (quelle note jouer pour quelle
 * tonalité) et de la politique applicative (quand démarrer, quand s'effacer
 * devant les stems). Le graphe audio, lui, est derrière une seule référence.
 */

import type { StateCreator } from 'zustand'

import { semitoneDistance } from '../audio/GranularPad'
import { PadEngine } from '../audio/PadEngine'
import type { PadPreset } from '../audio/PadEngine'
import { isPadBufferReady, preloadPadBuffer, preloadPadBuffers } from '../audio/padBuffers'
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

/**
 * Écart maximal, en demi-tons, pour qu'un changement de tonalité soit joué en
 * *glissant* sur le fichier courant plutôt qu'en enchaînant vers un autre.
 *
 * Deux demi-tons, c'est la modulation d'un dernier refrain — le cas où le
 * glissando vaut vraiment mieux qu'un fondu, et où le granulaire ne déforme pas
 * encore le timbre. Au-delà, on préfère le fichier enregistré dans la bonne
 * tonalité, quitte à enchaîner.
 */
const MAX_GLIDE_SEMITONES = 2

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
  /** Ramène le pad allumé à son niveau nominal, éventuellement en fondu. */
  restorePadLevel: (seconds?: number) => void
  /**
   * Décode d'avance les pads dont on aura besoin pour ces tonalités.
   *
   * Sans appelant, rien ne casse : le pad se chargera au moment de sonner,
   * comme avant. Avec, il sonne tout de suite.
   */
  warmPadFiles: (keys: readonly (string | null | undefined)[]) => void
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

  /**
   * Le fichier à jouer pour une note, et la transposition à lui appliquer.
   *
   * Le fichier déjà en place est préféré tant que l'écart reste petit : le
   * moteur granulaire sait alors *moduler* en glissant, ce qui sonne comme un
   * clavier qui monte d'un ton, là où un fondu enchaîné ne fait que substituer
   * une nappe à une autre. Au-delà, on reprend le fichier enregistré dans la
   * bonne tonalité.
   */
  const cibleFichier = (
    note: string,
    fichierActifId: string | null,
  ): { fichier: PadFile; demiTons: number; glissando: boolean } | null => {
    const fichiers = fichiersDuPack()

    if (fichierActifId) {
      const actif = fichiers.find((f) => f.id === fichierActifId)
      const ecart = actif?.note ? semitoneDistance(actif.note, note) : null
      if (actif && ecart !== null && Math.abs(ecart) <= MAX_GLIDE_SEMITONES) {
        return { fichier: actif, demiTons: ecart, glissando: true }
      }
    }

    const fichier = findClosestNoteFile(fichiers, note)
    if (!fichier) return null
    const demiTons = fichier.note ? (semitoneDistance(fichier.note, note) ?? 0) : 0
    return { fichier, demiTons, glissando: false }
  }

  /**
   * Le pad **déjà décodé** le plus proche de cette note, s'il en existe un.
   *
   * N'importe quel fichier du pack ferait l'affaire : `semitoneDistance` passe
   * toujours par le plus court chemin, donc l'écart ne dépasse jamais six
   * demi-tons — la limite au-delà de laquelle le granulaire s'entend. Ce qu'on
   * cherche ici n'est pas le meilleur fichier, c'est celui qui peut sonner
   * *maintenant* ; on prend le plus proche parmi ceux-là.
   */
  const fichierDejaDecode = (note: string): { fichier: PadFile; demiTons: number } | null => {
    let meilleur: { fichier: PadFile; demiTons: number } | null = null
    for (const fichier of fichiersDuPack()) {
      if (!isPadBufferReady(padFileUrl(fichier.id))) continue
      const ecart = fichier.note ? (semitoneDistance(fichier.note, note) ?? 0) : 0
      if (!meilleur || Math.abs(ecart) < Math.abs(meilleur.demiTons)) {
        meilleur = { fichier, demiTons: ecart }
      }
    }
    return meilleur
  }

  /**
   * Rejoint le fichier enregistré dans la bonne tonalité, une fois décodé.
   *
   * Le pad de dépannage a déjà comblé le silence ; celui-ci rétablit le timbre
   * sans que personne n'ait attendu. Un fondu enchaîné de nappe ne s'entend
   * pas — c'est ce qui rend ce rattrapage gratuit.
   */
  const rejoindreLeBonFichier = (
    ideal: { fichier: PadFile; demiTons: number },
    depuis: string,
  ): void => {
    const url = padFileUrl(ideal.fichier.id)
    void preloadPadBuffer(url).then(() => {
      const state = get()
      // Cinq secondes de décodage, c'est le temps de changer encore de chant,
      // de tonalité ou de pack : c'est alors la décision la plus récente qui
      // l'emporte, et ce rattrapage-ci n'a plus lieu d'être.
      if (!state.padEnabled || state.padActiveFileId !== depuis) return
      if (!isPadBufferReady(url)) return

      engine.crossfadeTo(
        url,
        niveau(),
        state.settings?.crossfade_duration ?? 3,
        state.padPreset,
        ideal.demiTons,
      )
      set({ padActiveFileId: ideal.fichier.id })
    })
  }

  /** Amène le pad fichier sur `note`, en glissant ou en enchaînant. */
  const viserFichier = (note: string): void => {
    const state = get()
    const cible = cibleFichier(note, state.padActiveFileId)
    if (!cible) return

    const duree = state.settings?.crossfade_duration ?? 3

    if (cible.glissando) {
      engine.transposeFile(cible.demiTons, duree)
      return
    }

    engine.crossfadeTo(
      padFileUrl(cible.fichier.id),
      niveau(),
      duree,
      state.padPreset,
      cible.demiTons,
    )
    set({ padActiveFileId: cible.fichier.id })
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

        if (fondu > 0) engine.rampVolume(cible, fondu)
        set({ padEnabled: true })
        return
      }

      // Au démarrage on repart du fichier le mieux adapté, sans préférence
      // pour celui d'avant : il n'y a pas de transition à soigner.
      const ideal = cibleFichier(noteVisee(), null)
      if (!ideal) {
        set({ padEnabled: true })
        return
      }

      // Décoder onze minutes de MP3 coûte cinq secondes de calcul. Attendre le
      // fichier de la bonne tonalité, c'est donc cinq secondes de silence au
      // moment précis où l'on vient de cliquer — et c'est ce silence qu'on
      // entendait, pas un chargement lent : le téléchargement, lui, prend
      // quatre centièmes de ce temps.
      //
      // Or n'importe quel pad déjà décodé sait rendre n'importe quelle
      // tonalité, au pire six demi-tons de transposition. On démarre donc sur
      // celui-là, quitte à rejoindre le bon fichier une fois qu'il est prêt.
      const depart = fichierDejaDecode(noteVisee()) ?? ideal

      engine.attachFile(padFileUrl(depart.fichier.id), state.padPreset, depart.demiTons)
      set({ padActiveFileId: depart.fichier.id, padCurrentNotes: [], padEnabled: true })

      // Le fondu d'entrée n'est armé qu'une fois le fichier là. Il partait
      // autrefois dans la foulée de l'appel : sur un pad froid, la rampe de
      // deux secondes s'achevait dans le silence, puis la nappe entrait d'un
      // coup à plein niveau — un fondu qui ne fondait rien.
      void engine.startFile().then(() => {
        if (!get().padEnabled || get().padActiveFileId !== depart.fichier.id) return
        if (fondu > 0) engine.rampVolume(cible, fondu)
        else engine.setVolume(cible)
      })

      if (depart.fichier.id !== ideal.fichier.id) rejoindreLeBonFichier(ideal, depart.fichier.id)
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

      viserFichier(noteVisee())
    },

    setPadChordType: (type) => {
      set({ padChordType: type })
      const state = get()
      if (!state.padEnabled) return
      state.setPadNotes(getChordNotes(state.padKey ?? state.currentSongKey ?? 'C', type))
    },

    setPadPreset: (preset) => {
      const state = get()
      set({ padPreset: preset })
      if (!state.padEnabled || !engine.hasGraph) return

      if ((state.settings?.pad_source ?? 'synth') === 'synth') {
        engine.applyPreset(preset, state.padCurrentNotes)
        return
      }

      // En mode fichier, le preset désigne un empilement de couches : il faut
      // remonter le pad granulaire. Par fondu, pour ne pas laisser de trou.
      const cible = cibleFichier(noteVisee(), state.padActiveFileId)
      if (!cible) return
      engine.crossfadeTo(
        padFileUrl(cible.fichier.id),
        niveau(),
        state.settings?.crossfade_duration ?? 3,
        preset,
        cible.demiTons,
      )
      set({ padActiveFileId: cible.fichier.id })
    },

    /**
     * Ramène le pad à son niveau nominal.
     *
     * Le pad s'efface derrière les stems dès qu'on lance la lecture, sur
     * quatre secondes. Changer de chant pendant cette descente, c'est demander
     * à une nappe en train de disparaître de couvrir le passage : elle resterait
     * allumée dans l'interface tout en glissant au silence. Ce rappel annule la
     * rampe en cours ; le fondu enchaîné qui suit, s'il y en a un, impose de
     * toute façon son propre niveau de départ.
     */
    restorePadLevel: (seconds = 0) => {
      if (!get().padEnabled || !engine.hasGraph) return
      if (seconds > 0) engine.rampVolume(niveau(), seconds)
      else engine.setVolume(niveau())
    },

    setPadAutoTransition: (val) => set({ padAutoTransition: val }),

    /**
     * Décode d'avance les pads des tonalités annoncées.
     *
     * Un pad du commerce dure un quart d'heure : le décoder coûte une à trois
     * secondes de calcul, et c'est ce prix-là qu'on payait au moment précis où
     * la nappe devait entrer. Le payer pendant qu'on chante le morceau
     * précédent ne change rien à ce qu'on entend, sinon que le pad suivant
     * arrive sans délai.
     *
     * Effort au mieux, jamais attendu : ne rien précharger ramène simplement
     * l'ancien comportement.
     */
    warmPadFiles: (keys) => {
      if ((get().settings?.pad_source ?? 'synth') === 'synth') return

      const urls: string[] = []
      for (const key of keys) {
        if (!key) continue
        const choix = cibleFichier(normalizeKey(key).root, null)
        if (choix) urls.push(padFileUrl(choix.fichier.id))
      }

      // Aucune tonalité exploitable — au démarrage de l'application, avant
      // qu'un chant soit choisi. On décode quand même un pad du pack : c'est le
      // *premier* décodage qui coûte les cinq secondes, et n'importe lequel
      // suffit à couvrir les douze tonalités en attendant le bon fichier.
      if (urls.length === 0) {
        const premier = fichiersDuPack()[0]
        if (premier) urls.push(padFileUrl(premier.id))
      }

      if (urls.length > 0) void preloadPadBuffers(urls)
    },

    /** Recale la nappe sur la tonalité du nouveau chant, en mode auto seulement. */
    syncPadToSongKey: (key) => {
      const state = get()
      if (!state.padEnabled || state.padKey !== null || !key) return

      const { root, type } = normalizeKey(key)

      // Le mode fichier suivait la tonalité au démarrage mais pas au chant
      // suivant : la nappe restait dans l'ancienne tonalité tant qu'on ne
      // touchait pas manuellement à la grille des clés.
      if ((state.settings?.pad_source ?? 'synth') !== 'synth') {
        viserFichier(root)
        return
      }

      state.setPadNotes(getChordNotes(root, type ?? state.padChordType))
    },
  }
}
