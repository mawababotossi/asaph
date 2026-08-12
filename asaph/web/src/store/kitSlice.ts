/**
 * La batterie rejouée : ce que l'interface en sait, et comment on bascule.
 *
 * Une tranche à part plutôt qu'un ajout à `audioSlice`, qui frôle déjà les huit
 * cents lignes. Ce qui vit ici est étroit et se raconte en une phrase : quelles
 * transcriptions ce chant possède, laquelle des deux sources joue sur le canal
 * `drums`, et ce qu'il faut charger pour que la seconde soit possible.
 *
 * ## Deux chargements, et deux poids très différents
 *
 * L'**inventaire** part au chargement de chaque chant. Il est minuscule — une
 * ligne par nature, sans les données — et c'est lui qui décide si la tranche de
 * mixage montre une bascule.
 *
 * Les **frappes** ne partent qu'au premier basculement. Deux à trois mille
 * frappes font quelques dizaines de kilo-octets : les charger d'office sur
 * chaque chant d'un culte, pour une fonction que personne n'a demandée ce
 * jour-là, serait payer sans rien recevoir.
 */

import type { StateCreator } from 'zustand'

import { api } from '../api/client'
import type { BassNote } from '../audio/BassLine'
import { BassLine } from '../audio/BassLine'
import { basseParId } from '../audio/basses'
import type { DrumHit } from '../audio/Transcription'
import { Transcription } from '../audio/Transcription'
import { kitParId } from '../audio/kits'
import type { ChannelSource, TranscriptionSummary } from '../types'
import type { RootStore } from './playerStore'

export interface KitSlice {
  /** Transcriptions du chant courant, sans les données. Vide = rien à proposer. */
  transcriptions: TranscriptionSummary[]
  /** Ce qui sonne sur le canal `drums`. */
  drumSource: ChannelSource
  /** Ce qui sonne sur le canal `bass`. */
  bassSource: ChannelSource
  /** Vrai pendant qu'on va chercher les frappes et les échantillons. */
  kitLoading: boolean
  /** Vrai pendant qu'on va chercher les notes et les échantillons de basse. */
  bassLoading: boolean
  /**
   * La batterie transcrite, dans le temps du contenu.
   *
   * Le store la garde pour ne pas la redemander à chaque aller-retour ; c'est
   * le moteur, lui, qui la met à l'échelle de la vitesse de lecture.
   */
  drumsTranscription: Transcription | null
  /** La basse transcrite, dans le temps du contenu. Même rôle et même cache. */
  bassTranscription: BassLine | null

  /**
   * Nature en cours d'édition dans l'éditeur de correction, ou `null` s'il est
   * fermé. `drumsWorking`/`bassWorking` ne portent que la copie de travail de
   * cette nature-là — l'autre reste `null` tant qu'on n'a pas basculé dessus.
   */
  editingKind: 'drums' | 'bass' | null
  /** Copie de travail de la batterie pendant l'édition. Distincte de `drumsTranscription`. */
  drumsWorking: Transcription | null
  /** Copie de travail de la basse pendant l'édition. Distincte de `bassTranscription`. */
  bassWorking: BassLine | null
  /** Vrai dès que la copie de travail diverge de ce qui a été chargé ou enregistré. */
  editingDirty: boolean
  /** Vrai pendant l'enregistrement d'une correction. */
  savingEdit: boolean

  /** Ce que le chant courant possède comme batterie transcrite, s'il en a une. */
  drumsSummary: () => TranscriptionSummary | null
  /** Idem pour la basse. */
  bassSummary: () => TranscriptionSummary | null

  /** Charge l'inventaire d'un chant et oublie tout ce qui venait du précédent. */
  loadTranscriptions: (songId: string) => Promise<void>
  /** Bascule le canal `drums`. Charge ce qu'il faut au premier passage sur le kit. */
  setDrumSource: (source: ChannelSource) => Promise<void>
  /** Bascule le canal `bass`. Même contrat. */
  setBassSource: (source: ChannelSource) => Promise<void>

  /** Ouvre l'éditeur sur la batterie, chargeant la transcription si besoin. */
  openDrumEditor: () => Promise<void>
  /** Ouvre l'éditeur sur la basse, chargeant la transcription si besoin. */
  openBassEditor: () => Promise<void>
  /** Ajoute une frappe à la copie de travail et reprogramme l'écoute en direct. */
  addDrumHit: (hit: DrumHit) => void
  /** Retire une frappe de la copie de travail. */
  removeDrumHit: (hit: DrumHit) => void
  /** Déplace une frappe dans le temps. */
  moveDrumHit: (hit: DrumHit, newTime: number) => void
  /** Ajoute une note à la copie de travail et reprogramme l'écoute en direct. */
  addBassNote: (note: BassNote) => void
  /** Retire une note de la copie de travail. */
  removeBassNote: (note: BassNote) => void
  /** Déplace une note en temps et/ou en hauteur. */
  moveBassNote: (note: BassNote, newTime: number, newMidi?: number) => void
  /** Enregistre la copie de travail. Marque la transcription `source: manual`. */
  saveTranscriptionEdit: () => Promise<void>
  /** Ferme l'éditeur. Annule la prévisualisation d'une édition non enregistrée. */
  closeTranscriptionEditor: () => void

  /** Vrai pendant l'appel à `forceBassChordFallback`. */
  forcingChordFallback: boolean
  /** Message du dernier échec de `forceBassChordFallback`, ou `null`. */
  chordFallbackError: string | null
  /**
   * Remplace la basse transcrite par la fondamentale de chaque accord détecté
   * — un jugement humain (voir `TranscriptionEditorPanel`), pas une
   * redétection. Écrase la copie de travail sans demander : appuyer sur ce
   * bouton est déjà la confirmation.
   */
  forceBassChordFallback: () => Promise<void>
}

/**
 * Reprogramme le kit avec la copie de travail — seulement si on l'écoute déjà.
 *
 * Éditer sans avoir basculé sur KIT ne doit pas monter le moteur de force :
 * l'édition reste silencieuse jusqu'à ce que l'utilisateur bascule dessus, ce
 * qui est le comportement déjà en vigueur pour `setDrumSource`.
 */
function apercuBatterie(get: () => RootStore, working: Transcription): void {
  const { drumSource, audioEngine, settings } = get()
  if (drumSource === 'kit') void audioEngine.enableDrumKit(working, kitParId(settings.drum_kit))
}

/** Même contrat que `apercuBatterie`, pour la basse. */
function apercuBasse(get: () => RootStore, working: BassLine): void {
  const { bassSource, audioEngine, settings } = get()
  if (bassSource === 'kit') {
    void audioEngine.enableBass(working, basseParId(settings.bass_instrument))
  }
}

export const createKitSlice: StateCreator<RootStore, [], [], KitSlice> = (set, get) => ({
  transcriptions: [],
  drumSource: 'audio',
  bassSource: 'audio',
  kitLoading: false,
  bassLoading: false,
  drumsTranscription: null,
  bassTranscription: null,
  editingKind: null,
  drumsWorking: null,
  bassWorking: null,
  editingDirty: false,
  savingEdit: false,
  forcingChordFallback: false,
  chordFallbackError: null,

  drumsSummary: () => get().transcriptions.find((t) => t.kind === 'drums') ?? null,
  bassSummary: () => get().transcriptions.find((t) => t.kind === 'bass') ?? null,

  /**
   * Remet tout à plat **avant** l'appel réseau.
   *
   * Sans cela, la bascule du chant précédent resterait visible le temps de la
   * réponse, sur un chant qui n'a peut-être aucune transcription — et la
   * cliquer irait chercher les frappes d'un autre morceau.
   */
  loadTranscriptions: async (songId) => {
    set({
      transcriptions: [],
      drumsTranscription: null,
      bassTranscription: null,
      drumSource: 'audio',
      bassSource: 'audio',
      kitLoading: false,
      bassLoading: false,
    })

    try {
      const inventaire = await api.getTranscriptions(songId)
      // Le chant a pu changer pendant la requête : la réponse ne concerne plus
      // personne, et l'écrire donnerait une bascule sur un chant qui n'en a pas.
      if (get().currentSongId !== songId) return
      set({ transcriptions: inventaire })
    } catch (e) {
      // Un inventaire qui ne revient pas veut dire « pas de bascule proposée ».
      // Le chant joue comme avant, ce qui est exactement le comportement voulu
      // pour toute la bibliothèque importée avant ce lot.
      console.warn('Inventaire des transcriptions indisponible', e)
    }
  },

  setDrumSource: async (source) => {
    const { currentSongId, audioEngine, drumSource } = get()
    if (source === drumSource || !currentSongId) return

    if (source === 'audio') {
      audioEngine.disableDrumKit()
      set({ drumSource: 'audio' })
      return
    }

    set({ kitLoading: true })
    try {
      let batterie = get().drumsTranscription
      if (!batterie) {
        batterie = Transcription.fromDrums(
          await api.getTranscription(currentSongId, 'drums'),
        )
        if (get().currentSongId !== currentSongId) return
        set({ drumsTranscription: batterie })
      }

      // Une transcription illisible ou vide se comporte comme une absence : le
      // stem audio continue. Basculer sur un kit sans une seule frappe
      // donnerait un canal muet, ce qui serait bien pire que ce qu'on remplace.
      if (!batterie) return

      // Le kit se lit au moment de basculer, et non une fois pour toutes : un
      // changement de kit dans les réglages doit prendre au prochain
      // basculement, sans redémarrer l'application.
      const kit = kitParId(get().settings.drum_kit)
      if (await audioEngine.enableDrumKit(batterie, kit)) set({ drumSource: 'kit' })
    } catch (e) {
      console.error('Batterie transcrite indisponible', e)
    } finally {
      if (get().currentSongId === currentSongId) set({ kitLoading: false })
    }
  },

  setBassSource: async (source) => {
    const { currentSongId, audioEngine, bassSource } = get()
    if (source === bassSource || !currentSongId) return

    if (source === 'audio') {
      audioEngine.disableBass()
      set({ bassSource: 'audio' })
      return
    }

    set({ bassLoading: true })
    try {
      let ligne = get().bassTranscription
      if (!ligne) {
        ligne = BassLine.from(await api.getTranscription(currentSongId, 'bass'))
        if (get().currentSongId !== currentSongId) return
        set({ bassTranscription: ligne })
      }

      // Une transcription illisible ou vide se comporte comme une absence : le
      // stem audio continue. Basculer sur une basse sans une seule note
      // donnerait un canal muet, bien pire que ce qu'on remplace.
      if (!ligne) return

      if (await audioEngine.enableBass(ligne, basseParId(get().settings.bass_instrument))) {
        set({ bassSource: 'kit' })
      }
    } catch (e) {
      console.error('Basse transcrite indisponible', e)
    } finally {
      if (get().currentSongId === currentSongId) set({ bassLoading: false })
    }
  },

  openDrumEditor: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return

    let batterie = get().drumsTranscription
    if (!batterie) {
      batterie = Transcription.fromDrums(await api.getTranscription(currentSongId, 'drums'))
      if (get().currentSongId !== currentSongId) return
      set({ drumsTranscription: batterie })
    }
    set({ editingKind: 'drums', drumsWorking: batterie, editingDirty: false })
  },

  openBassEditor: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return

    let ligne = get().bassTranscription
    if (!ligne) {
      ligne = BassLine.from(await api.getTranscription(currentSongId, 'bass'))
      if (get().currentSongId !== currentSongId) return
      set({ bassTranscription: ligne })
    }
    set({ editingKind: 'bass', bassWorking: ligne, editingDirty: false })
  },

  addDrumHit: (hit) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.withHit(hit)
    set({ drumsWorking: apres, editingDirty: true })
    apercuBatterie(get, apres)
  },

  removeDrumHit: (hit) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.withoutHit(hit)
    set({ drumsWorking: apres, editingDirty: true })
    apercuBatterie(get, apres)
  },

  moveDrumHit: (hit, newTime) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.moved(hit, newTime)
    set({ drumsWorking: apres, editingDirty: true })
    apercuBatterie(get, apres)
  },

  addBassNote: (note) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.withNote(note)
    set({ bassWorking: apres, editingDirty: true })
    apercuBasse(get, apres)
  },

  removeBassNote: (note) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.withoutNote(note)
    set({ bassWorking: apres, editingDirty: true })
    apercuBasse(get, apres)
  },

  moveBassNote: (note, newTime, newMidi) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.moved(note, newTime, newMidi)
    set({ bassWorking: apres, editingDirty: true })
    apercuBasse(get, apres)
  },

  /**
   * Enregistre la copie de travail. Le serveur range toujours `source: manual` ;
   * ce n'est qu'après ce PUT que `drumsTranscription`/`bassTranscription` — ce
   * que le reste de l'appli lit — adoptent la correction.
   */
  saveTranscriptionEdit: async () => {
    const { currentSongId, editingKind } = get()
    if (!currentSongId || !editingKind) return

    set({ savingEdit: true })
    try {
      if (editingKind === 'drums') {
        const working = get().drumsWorking
        if (!working) return
        const payload = await api.putTranscription(
          currentSongId, 'drums', working.toDrumsData(), working.confidence,
        )
        if (get().currentSongId !== currentSongId) return
        const enregistree = Transcription.fromDrums(payload)
        set({ drumsTranscription: enregistree, drumsWorking: enregistree, editingDirty: false })
      } else {
        const working = get().bassWorking
        if (!working) return
        const payload = await api.putTranscription(
          currentSongId, 'bass', working.toBassData(), working.confidence,
        )
        if (get().currentSongId !== currentSongId) return
        const enregistree = BassLine.from(payload)
        set({ bassTranscription: enregistree, bassWorking: enregistree, editingDirty: false })
      }

      // Rafraîchit l'inventaire pour que la tranche de mixage annonce tout de
      // suite « source: manual » dans son info-bulle de confiance, sans
      // attendre le prochain chargement du chant.
      const inventaire = await api.getTranscriptions(currentSongId)
      if (get().currentSongId === currentSongId) set({ transcriptions: inventaire })
    } catch (e) {
      console.error('Échec de l’enregistrement de la correction', e)
    } finally {
      if (get().currentSongId === currentSongId) set({ savingEdit: false })
    }
  },

  forceBassChordFallback: async () => {
    const { currentSongId } = get()
    if (!currentSongId) return

    set({ forcingChordFallback: true, chordFallbackError: null })
    try {
      const payload = await api.forceBassChordFallback(currentSongId)
      if (get().currentSongId !== currentSongId) return
      const enregistree = BassLine.from(payload)
      set({ bassTranscription: enregistree, bassWorking: enregistree, editingDirty: false })
      apercuBasse(get, enregistree)

      // Même raison que dans `saveTranscriptionEdit` : la tranche de mixage
      // doit annoncer `source: manual` sans attendre un rechargement du chant.
      const inventaire = await api.getTranscriptions(currentSongId)
      if (get().currentSongId === currentSongId) set({ transcriptions: inventaire })
    } catch (e) {
      // Le message vient du serveur tel quel (« Aucune transcription... ») :
      // c'est le cas le plus courant de cet échec — pas de grille rythmique
      // ou pas de stems harmoniques — donc pas la peine de le reformuler.
      const message = e instanceof Error ? e.message : 'Échec du filet d’accords'
      if (get().currentSongId === currentSongId) set({ chordFallbackError: message })
      console.error('Échec du filet d’accords forcé', e)
    } finally {
      if (get().currentSongId === currentSongId) set({ forcingChordFallback: false })
    }
  },

  /**
   * Ferme l'éditeur. Une édition non enregistrée ne doit pas continuer à
   * s'entendre : on reprogramme la dernière version connue de l'inventaire
   * (celle d'avant l'ouverture, ou le dernier enregistrement) avant d'oublier
   * la copie de travail.
   */
  closeTranscriptionEditor: () => {
    const { editingKind, editingDirty, drumsTranscription, bassTranscription } = get()
    if (editingDirty) {
      if (editingKind === 'drums' && drumsTranscription) apercuBatterie(get, drumsTranscription)
      if (editingKind === 'bass' && bassTranscription) apercuBasse(get, bassTranscription)
    }
    set({
      editingKind: null, drumsWorking: null, bassWorking: null, editingDirty: false,
      chordFallbackError: null,
    })
  },
})
