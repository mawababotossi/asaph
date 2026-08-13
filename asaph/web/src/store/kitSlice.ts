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
import type { ChannelSource, ChordsData, TranscriptionSummary } from '../types'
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
  /**
   * Les états antérieurs de la copie de travail, du plus ancien au plus récent.
   *
   * Des références, pas des copies : `Transcription` et `BassLine` sont
   * immuables, donc un instantané ne coûte que le pointeur — deux cents
   * d'entre eux partagent les mêmes tableaux de frappes.
   *
   * Une seule pile pour les deux natures : un seul éditeur s'ouvre à la fois,
   * et la fermeture remet tout à plat.
   */
  editPast: (Transcription | BassLine)[]
  /** Les états annulés, que « rétablir » remonte un par un. */
  editFuture: (Transcription | BassLine)[]
  /**
   * La copie telle qu'ouverte ou dernièrement enregistrée : la référence du
   * « propre ». Annuler jusqu'à elle doit rendre le bouton Enregistrer inerte,
   * ce qu'un simple drapeau posé à chaque édition ne saurait pas faire.
   */
  editOrigin: Transcription | BassLine | null
  /** Vrai pendant l'enregistrement d'une correction. */
  savingEdit: boolean
  /**
   * Vrai pendant l'écoute comparée : le stem d'origine à gauche, la version
   * rejouée à droite. C'est l'outil qui départage les ratés — une frappe
   * manquée est un trou à droite, une frappe en trop un doublon, un retard un
   * flam — sans quoi on règle la détection pour un défaut de lecture, ou
   * l'inverse.
   */
  comparing: boolean

  /**
   * Pièces du kit rejoué actuellement coupées — charleston, tom... Sert à
   * isoler à l'oreille une pièce suspecte sans couper tout le canal `drums`.
   * Remise à zéro à chaque chant, comme `comparing`.
   */
  mutedDrumPieces: Set<string>

  /**
   * La grille d'accords du chant courant, ou `null` s'il n'en a pas.
   *
   * Chargée avec l'inventaire, sans attendre qu'on la demande — contrairement
   * à la batterie et à la basse, qui pèsent des milliers d'événements et ne
   * partent qu'à la bascule. Quelques dizaines d'intervalles ne justifient pas
   * une bascule, et l'affichage la veut tout de suite.
   */
  chords: ChordsData['chords'] | null
  /** Vrai pendant une détection d'accords demandée à la main. */
  detectingChords: boolean
  /** Message du dernier échec de détection d'accords, ou `null`. */
  chordsError: string | null

  /** Ce que le chant courant possède comme batterie transcrite, s'il en a une. */
  drumsSummary: () => TranscriptionSummary | null
  /** Idem pour la basse. */
  bassSummary: () => TranscriptionSummary | null

  /** Charge l'inventaire d'un chant et oublie tout ce qui venait du précédent. */
  loadTranscriptions: (songId: string) => Promise<void>
  /** Va chercher la grille d'accords. Appelée par `loadTranscriptions`, jamais seule. */
  loadChords: (songId: string) => Promise<void>
  /**
   * Détecte les accords du chant courant, à la demande.
   *
   * C'est ce qui rattrape la bibliothèque importée avant que la détection
   * n'existe : elle relit les stems déjà sur le disque, sans réimport ni
   * reséparation. Écrase une grille corrigée à la main — l'appelant prévient.
   */
  redetectChords: () => Promise<void>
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
  /** Change la force d'une frappe, sans la déplacer. */
  setDrumHitVelocity: (hit: DrumHit, velocity: number) => void
  /** Ajoute une note à la copie de travail et reprogramme l'écoute en direct. */
  addBassNote: (note: BassNote) => void
  /** Retire une note de la copie de travail. */
  removeBassNote: (note: BassNote) => void
  /** Déplace une note en temps et/ou en hauteur. */
  moveBassNote: (note: BassNote, newTime: number, newMidi?: number) => void
  /** Change la force d'une note, sans la déplacer ni la transposer. */
  setBassNoteVelocity: (note: BassNote, velocity: number) => void
  /**
   * Recopie une mesure dans une autre, sur la nature en cours d'édition. Un
   * seul geste d'historique pour tout le collage, quel qu'en soit le contenu.
   */
  copyBarToBar: (source: [number, number], cible: [number, number]) => void
  /** Revient à l'état d'avant la dernière modification. Sans effet si l'on est au début. */
  undoTranscriptionEdit: () => void
  /** Ré-applique la modification qu'on vient d'annuler. Sans effet s'il n'y en a pas. */
  redoTranscriptionEdit: () => void
  /** Enregistre la copie de travail. Marque la transcription `source: manual`. */
  saveTranscriptionEdit: () => Promise<void>
  /** Ferme l'éditeur. Annule la prévisualisation d'une édition non enregistrée. */
  closeTranscriptionEditor: () => void
  /**
   * Entre ou sort de l'écoute comparée de la nature en cours d'édition.
   * Entrer bascule d'abord sur la version rejouée s'il le faut : comparer
   * demande d'avoir deux choses à comparer.
   */
  setComparing: (actif: boolean) => Promise<void>
  /** Coupe ou rétablit une pièce du kit rejoué. */
  toggleDrumPieceMute: (piece: string) => void
  /** Aperçu immédiat d'une pièce du kit, au clic sur une case de l'éditeur. */
  auditionDrumPiece: (piece: string, velocity: number) => void
  /** Même contrat, pour une note de basse au clic sur le piano roll. */
  auditionBassNote: (midi: number, velocity: number) => void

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

/** Un état de la copie de travail, quelle que soit la nature éditée. */
type Instantane = Transcription | BassLine

/**
 * Profondeur de l'historique.
 *
 * Deux cents gestes couvrent largement une séance de correction ; au-delà, le
 * plus ancien s'oublie plutôt que de laisser la pile grandir sans fin sur un
 * chant qu'on travaille toute la matinée.
 */
const HISTORIQUE_MAX = 200

/**
 * Le patch d'historique de toute mutation : l'état d'avant rejoint la pile, et
 * le fil des « rétablir » se coupe — diverger d'un futur, c'est le perdre.
 */
function historiqueApres(get: () => RootStore, avant: Instantane) {
  const pile = [...get().editPast, avant]
  return {
    editPast: pile.length > HISTORIQUE_MAX ? pile.slice(pile.length - HISTORIQUE_MAX) : pile,
    editFuture: [] as Instantane[],
  }
}

/** Le champ de copie de travail auquel cet instantané appartient. */
function champDe(etat: Instantane) {
  return etat instanceof Transcription ? { drumsWorking: etat } : { bassWorking: etat }
}

/** Reprogramme l'écoute en direct sur cet instantané, quelle qu'en soit la nature. */
function apercuDe(get: () => RootStore, etat: Instantane): void {
  if (etat instanceof Transcription) apercuBatterie(get, etat)
  else apercuBasse(get, etat)
}

export const createKitSlice: StateCreator<RootStore, [], [], KitSlice> = (set, get) => ({
  transcriptions: [],
  drumSource: 'audio',
  bassSource: 'audio',
  kitLoading: false,
  bassLoading: false,
  drumsTranscription: null,
  bassTranscription: null,
  chords: null,
  detectingChords: false,
  chordsError: null,
  editingKind: null,
  drumsWorking: null,
  bassWorking: null,
  editingDirty: false,
  editPast: [],
  editFuture: [],
  editOrigin: null,
  savingEdit: false,
  comparing: false,
  mutedDrumPieces: new Set(),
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
      chords: null,
      chordsError: null,
      drumSource: 'audio',
      bassSource: 'audio',
      kitLoading: false,
      bassLoading: false,
      // Le graphe du chant précédent emporte son câblage d'écoute comparée ;
      // le drapeau doit le suivre, sinon le bouton se croirait encore enfoncé.
      comparing: false,
      // Même règle : le kit du chant précédent disparaît avec lui, coupures
      // comprises. Les garder ferait taire une pièce du chant suivant sans
      // qu'aucun bouton ne le montre plus enfoncé.
      mutedDrumPieces: new Set(),
      // L'historique d'édition retient des transcriptions entières : le laisser
      // vivre après un changement de chant garderait en mémoire les frappes de
      // tout un culte, et proposerait d'annuler vers un morceau qu'on a quitté.
      editPast: [],
      editFuture: [],
      editOrigin: null,
    })

    try {
      const inventaire = await api.getTranscriptions(songId)
      // Le chant a pu changer pendant la requête : la réponse ne concerne plus
      // personne, et l'écrire donnerait une bascule sur un chant qui n'en a pas.
      if (get().currentSongId !== songId) return
      set({ transcriptions: inventaire })

      // Les accords partent dans la foulée, et sans être attendus : ils
      // s'affichent, ils ne sonnent pas. Qu'ils arrivent une seconde après le
      // reste ne retient rien.
      if (inventaire.some((t) => t.kind === 'chords')) void get().loadChords(songId)
    } catch (e) {
      // Un inventaire qui ne revient pas veut dire « pas de bascule proposée ».
      // Le chant joue comme avant, ce qui est exactement le comportement voulu
      // pour toute la bibliothèque importée avant ce lot.
      console.warn('Inventaire des transcriptions indisponible', e)
    }
  },

  loadChords: async (songId) => {
    try {
      const payload = await api.getTranscription(songId, 'chords')
      // Même garde que l'inventaire : le chant a pu changer pendant la requête,
      // et afficher la grille d'un autre morceau serait pire que ne rien
      // afficher.
      if (get().currentSongId !== songId) return
      set({ chords: (payload.data as ChordsData).chords ?? null })
    } catch (e) {
      // Une grille qui ne revient pas veut dire « pas de ruban ». Le chant se
      // prépare comme avant, ce qui est le cas de toute la bibliothèque
      // importée avant ce lot.
      console.warn('Grille d’accords indisponible', e)
    }
  },

  redetectChords: async () => {
    const { currentSongId } = get()
    if (!currentSongId || get().detectingChords) return

    set({ detectingChords: true, chordsError: null })
    try {
      const payload = await api.redetectTranscription(currentSongId, 'chords')
      if (get().currentSongId !== currentSongId) return
      set({ chords: (payload.data as ChordsData).chords ?? null })

      // L'inventaire porte la source : sans ce rafraîchissement, une grille
      // qu'on vient d'écraser continuerait de se dire corrigée à la main, et
      // redemanderait confirmation pour rien.
      const inventaire = await api.getTranscriptions(currentSongId)
      if (get().currentSongId === currentSongId) set({ transcriptions: inventaire })
    } catch (e) {
      // Le message du serveur tel quel : il dit ce qui manque — grille
      // rythmique, stems harmoniques, moteur de séparation — et le reformuler
      // le rendrait plus vague.
      const message = e instanceof Error ? e.message : 'Détection des accords impossible'
      if (get().currentSongId === currentSongId) set({ chordsError: message })
      console.error('Détection des accords impossible', e)
    } finally {
      if (get().currentSongId === currentSongId) set({ detectingChords: false })
    }
  },

  setDrumSource: async (source) => {
    const { currentSongId, audioEngine, drumSource } = get()
    if (source === drumSource || !currentSongId) return

    if (source === 'audio') {
      // Revenir au stem défait l'écoute comparée dans le graphe ; le drapeau
      // suit, d'où qu'ait été cliqué le retour — éditeur ou tranche de mixage.
      audioEngine.disableDrumKit()
      set({ drumSource: 'audio' })
      if (get().editingKind === 'drums' && get().comparing) set({ comparing: false })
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

      // Une correction en cours passe devant la version enregistrée : c'est
      // même la seule raison de basculer depuis l'éditeur. Sans cela on
      // jugerait à l'oreille une transcription qu'on n'est pas en train de
      // corriger, jusqu'à la prochaine retouche — que `apercuBatterie`, elle,
      // reprogramme bien avec la copie de travail.
      const aJouer = (get().editingKind === 'drums' ? get().drumsWorking : null) ?? batterie

      // Le kit se lit au moment de basculer, et non une fois pour toutes : un
      // changement de kit dans les réglages doit prendre au prochain
      // basculement, sans redémarrer l'application.
      const kit = kitParId(get().settings.drum_kit)
      if (await audioEngine.enableDrumKit(aJouer, kit)) {
        set({ drumSource: 'kit' })
        // Le moteur vient de se monter à neuf : les coupures déjà choisies
        // dans l'éditeur ne l'ont pas encore atteint.
        for (const piece of get().mutedDrumPieces) audioEngine.setDrumPieceMuted(piece, true)
      }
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
      // Même règle que pour la batterie : plus de seconde source, plus de
      // comparaison.
      audioEngine.disableBass()
      set({ bassSource: 'audio' })
      if (get().editingKind === 'bass' && get().comparing) set({ comparing: false })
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

      // Comme pour la batterie : une correction en cours passe devant la
      // version enregistrée.
      const aJouer = (get().editingKind === 'bass' ? get().bassWorking : null) ?? ligne

      if (await audioEngine.enableBass(aJouer, basseParId(get().settings.bass_instrument))) {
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
    set({
      editingKind: 'drums', drumsWorking: batterie, editingDirty: false,
      editPast: [], editFuture: [], editOrigin: batterie,
    })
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
    set({
      editingKind: 'bass', bassWorking: ligne, editingDirty: false,
      editPast: [], editFuture: [], editOrigin: ligne,
    })
  },

  addDrumHit: (hit) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.withHit(hit)
    set({ drumsWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBatterie(get, apres)
  },

  removeDrumHit: (hit) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.withoutHit(hit)
    set({ drumsWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBatterie(get, apres)
  },

  moveDrumHit: (hit, newTime) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.moved(hit, newTime)
    set({ drumsWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBatterie(get, apres)
  },

  setDrumHitVelocity: (hit, velocity) => {
    const working = get().drumsWorking
    if (!working) return
    const apres = working.withVelocity(hit, velocity)
    set({ drumsWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBatterie(get, apres)
  },

  addBassNote: (note) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.withNote(note)
    set({ bassWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBasse(get, apres)
  },

  removeBassNote: (note) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.withoutNote(note)
    set({ bassWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBasse(get, apres)
  },

  moveBassNote: (note, newTime, newMidi) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.moved(note, newTime, newMidi)
    set({ bassWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBasse(get, apres)
  },

  setBassNoteVelocity: (note, velocity) => {
    const working = get().bassWorking
    if (!working) return
    const apres = working.withVelocity(note, velocity)
    set({ bassWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
    apercuBasse(get, apres)
  },

  /**
   * Coller une mesure dans une autre.
   *
   * Rien n'est empilé quand le modèle rend la même instance — mesures qui se
   * recouvrent, bornes vides : un « annuler » qui ne défait rien serait pire
   * qu'absent, puisqu'il faudrait le presser deux fois pour remonter le geste
   * précédent.
   */
  copyBarToBar: (source, cible) => {
    const { editingKind } = get()
    if (editingKind === 'drums') {
      const working = get().drumsWorking
      if (!working) return
      const apres = working.withBarCopied(source, cible)
      if (apres === working) return
      set({ drumsWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
      apercuBatterie(get, apres)
    } else if (editingKind === 'bass') {
      const working = get().bassWorking
      if (!working) return
      const apres = working.withBarCopied(source, cible)
      if (apres === working) return
      set({ bassWorking: apres, editingDirty: true, ...historiqueApres(get, working) })
      apercuBasse(get, apres)
    }
  },

  /**
   * Annuler.
   *
   * Reprogramme l'écoute sur l'état restauré : sans cela, la lecture
   * continuerait de jouer ce qu'on vient d'annuler, et l'oreille jugerait une
   * correction qui n'existe plus. `editingDirty` se recalcule contre
   * `editOrigin` plutôt que de rester vrai — annuler jusqu'au point de départ
   * doit rendre le bouton Enregistrer inerte, puisqu'il n'y a plus rien à
   * enregistrer.
   */
  undoTranscriptionEdit: () => {
    const { editingKind, editPast, editFuture, editOrigin } = get()
    if (!editingKind || editPast.length === 0) return
    const courante = editingKind === 'drums' ? get().drumsWorking : get().bassWorking
    if (!courante) return

    const restauree = editPast[editPast.length - 1]
    set({
      ...champDe(restauree),
      editPast: editPast.slice(0, -1),
      editFuture: [...editFuture, courante],
      editingDirty: restauree !== editOrigin,
    })
    apercuDe(get, restauree)
  },

  /** Rétablir. Miroir exact de `undoTranscriptionEdit`. */
  redoTranscriptionEdit: () => {
    const { editingKind, editPast, editFuture, editOrigin } = get()
    if (!editingKind || editFuture.length === 0) return
    const courante = editingKind === 'drums' ? get().drumsWorking : get().bassWorking
    if (!courante) return

    const retablie = editFuture[editFuture.length - 1]
    set({
      ...champDe(retablie),
      editPast: [...editPast, courante],
      editFuture: editFuture.slice(0, -1),
      editingDirty: retablie !== editOrigin,
    })
    apercuDe(get, retablie)
  },

  /**
   * Enregistre la copie de travail. Le serveur range toujours `source: manual` ;
   * ce n'est qu'après ce PUT que `drumsTranscription`/`bassTranscription` — ce
   * que le reste de l'appli lit — adoptent la correction.
   *
   * L'historique **survit** à l'enregistrement : seul `editOrigin` avance,
   * jusqu'à ce qui vient d'être rangé. Annuler après avoir enregistré remonte
   * donc avant l'enregistrement et redonne un bouton Enregistrer actif, ce qui
   * est le réflexe attendu de tout éditeur — vider les piles ferait de Ctrl+Z
   * une touche morte pour la seule raison qu'on a sauvegardé.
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
        set({
          drumsTranscription: enregistree, drumsWorking: enregistree,
          editingDirty: false, editOrigin: enregistree,
        })
      } else {
        const working = get().bassWorking
        if (!working) return
        const payload = await api.putTranscription(
          currentSongId, 'bass', working.toBassData(), working.confidence,
        )
        if (get().currentSongId !== currentSongId) return
        const enregistree = BassLine.from(payload)
        set({
          bassTranscription: enregistree, bassWorking: enregistree,
          editingDirty: false, editOrigin: enregistree,
        })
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
      // Le filet remplace la ligne entière sans autre confirmation que le clic :
      // c'est précisément le geste qu'il faut pouvoir défaire d'un Ctrl+Z.
      const remplacee = get().bassWorking
      set({
        bassTranscription: enregistree, bassWorking: enregistree,
        editingDirty: false, editOrigin: enregistree,
        ...(remplacee ? historiqueApres(get, remplacee) : {}),
      })
      // `from` rend `null` sur un payload inexploitable : il n'y a alors rien à
      // faire entendre, et le stem audio reste ce qui sonne.
      if (enregistree) apercuBasse(get, enregistree)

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
  setComparing: async (actif) => {
    const { editingKind, audioEngine } = get()
    if (!editingKind) return
    const batterie = editingKind === 'drums'

    if (!actif) {
      if (batterie) audioEngine.setDrumComparison(false)
      else audioEngine.setBassComparison(false)
      set({ comparing: false })
      return
    }

    // Comparer demande les deux sources : la version rejouée se monte d'abord,
    // avec son chargement éventuel de frappes et d'échantillons.
    if (batterie && get().drumSource !== 'kit') await get().setDrumSource('kit')
    if (!batterie && get().bassSource !== 'kit') await get().setBassSource('kit')
    const montee = batterie ? get().drumSource === 'kit' : get().bassSource === 'kit'
    if (!montee || get().editingKind !== editingKind) return

    if (batterie) audioEngine.setDrumComparison(true)
    else audioEngine.setBassComparison(true)
    set({ comparing: true })
  },

  toggleDrumPieceMute: (piece) => {
    const coupees = new Set(get().mutedDrumPieces)
    const coupee = coupees.has(piece)
    if (coupee) coupees.delete(piece)
    else coupees.add(piece)
    set({ mutedDrumPieces: coupees })
    get().audioEngine.setDrumPieceMuted(piece, !coupee)
  },

  auditionDrumPiece: (piece, velocity) => {
    get().audioEngine.auditionDrumPiece(piece, velocity)
  },

  auditionBassNote: (midi, velocity) => {
    get().audioEngine.auditionBassNote(midi, velocity)
  },

  closeTranscriptionEditor: () => {
    const { editingKind, editingDirty, drumsTranscription, bassTranscription } = get()
    if (get().comparing) {
      if (editingKind === 'drums') get().audioEngine.setDrumComparison(false)
      if (editingKind === 'bass') get().audioEngine.setBassComparison(false)
    }
    if (editingDirty) {
      if (editingKind === 'drums' && drumsTranscription) apercuBatterie(get, drumsTranscription)
      if (editingKind === 'bass' && bassTranscription) apercuBasse(get, bassTranscription)
    }
    set({
      editingKind: null, drumsWorking: null, bassWorking: null, editingDirty: false,
      editPast: [], editFuture: [], editOrigin: null,
      comparing: false, chordFallbackError: null,
    })
  },
})
