/**
 * État du pad. Aucune référence à Tone.js : les nœuds vivent dans `PadEngine`.
 *
 * Ce qui reste ici est de la théorie musicale (quelle note jouer pour quelle
 * tonalité) et de la politique applicative (quand démarrer, quand s'effacer
 * devant les stems). Le graphe audio, lui, est derrière une seule référence.
 */

import type { StateCreator } from 'zustand'

import { semitoneDistance } from '../audio/GranularPad'
import { PadEngine, SYNTH_VOLUME_DB } from '../audio/PadEngine'
import type { PadPreset } from '../audio/PadEngine'
import { isPadBufferReady, preloadPadBuffer, preloadPadBuffers } from '../audio/padBuffers'
import { SILENCE_DB } from '../audio/types'
import { volumeToDb } from '../audio/units'
import type { PadFile } from '../types'
import type { RootStore } from './playerStore'

export type { PadPreset }
export type PadChordType = 'major' | 'minor'

/** Un accord tenu par le pad : une fondamentale et une qualité. */
export interface PadChord {
  root: string
  quality: PadChordType
}

/** Un des six degrés de la tonalité, prêt à afficher. */
export interface AccordDiatonique extends PadChord {
  /** Chiffrage romain : « I », « vi »… */
  degre: string
  /** Nom affiché : « F », « Am ». */
  nom: string
}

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

/**
 * Niveau du synthé quand il ne fait qu'ajouter l'accord au-dessus d'une nappe
 * enregistrée.
 *
 * Quinze décibels sous son niveau nominal : la tierce s'entend, mais c'est la
 * nappe qu'on écoute. Plus haut, on reconnaît un synthé posé sous le pad.
 */
const CHORD_LAYER_DB = SYNTH_VOLUME_DB - 15

/**
 * Durée du glissement de la nappe vers la fondamentale d'un accord.
 *
 * Court, parce qu'un accord se change **en jouant** : la nappe doit y être
 * avant qu'on ait fini de le penser. C'est toute la différence avec un
 * changement de tonalité, qui a le temps d'enchaîner sur trois secondes vers le
 * fichier enregistré dans la bonne clé.
 *
 * Pas nul pour autant : un saut de `detune` instantané sur une nappe tenue
 * s'entend comme une cassure, là où un dixième de seconde se lit comme l'attaque
 * d'une note — le glissé de main d'un bassiste, à peu près.
 */
const CHORD_GLIDE_SECONDS = 0.12

/**
 * Le même glissement, mais quand c'est l'ambiance qui mène.
 *
 * Dix fois plus lent, et pour une raison exactement inverse. Un accord posé au
 * doigt doit arriver avant qu'on ait fini de le penser ; l'ambiance, elle, tient
 * la salle pendant des minutes, et personne n'a rien demandé. Le dixième de
 * seconde qui se lit comme une attaque de bassiste s'entend, répété toutes les
 * douze secondes, comme un lit qui se dérobe.
 *
 * À une seconde et demie le déplacement passe sous le seuil de l'événement : on
 * ne l'entend plus commencer, seulement avoir eu lieu.
 */
const GLISSE_AMBIANCE_SECONDES = 1.5

/**
 * Combien de temps l'ambiance tient un accord, en secondes.
 *
 * Long : ce n'est pas un accompagnement, c'est ce qui empêche le silence de
 * tomber entre deux chants. Une nappe qui change tous les deux temps devient
 * une présence qu'on écoute ; une nappe qui respire toutes les douze secondes
 * se laisse oublier, ce qui est exactement ce qu'on lui demande.
 */
const PAS_AMBIANCE_SECONDES = 12

/**
 * Part d'irrégularité du pas.
 *
 * Sans elle on entend une horloge, et une horloge n'a jamais tenu une salle.
 */
const FLOTTEMENT_AMBIANCE = 0.25

export interface PadSlice {
  padEnabled: boolean
  padVolume: number // 0-100
  padKey: string | null // null = auto, suit la tonalité du chant
  padChordType: PadChordType
  padPreset: PadPreset
  padAutoTransition: boolean
  padCurrentNotes: string[]
  padActiveFileId: string | null

  /**
   * L'accord tenu en ce moment, ou `null` quand le pad se contente de sa
   * tonalité.
   *
   * Un geste de scène, pas un réglage : il ne vit que pendant que le pad sonne,
   * et il s'efface dès que la palette à laquelle il appartenait change — autre
   * tonalité, autre mode, autre chant, extinction du pad. Un « Fa » hérité de
   * la tonalité précédente ne veut plus rien dire.
   */
  padChord: PadChord | null

  /**
   * L'ambiance : le pad enchaîne les accords tout seul.
   *
   * Sa raison d'être est le **silence entre deux chants** — l'accueil, la
   * prière, le passage au micro. Elle ne cherche donc à suivre aucun chant :
   * quand la lecture reprend, la marche se tait plutôt que de contredire
   * l'harmonie qui passe.
   */
  padAmbiance: boolean

  /** Moteur de pad de ce store. */
  padEngine: PadEngine

  togglePad: () => void
  /**
   * Allume le pad.
   *
   * `cle` impose la tonalité de départ, à la place de celle du chant courant.
   * C'est ce dont a besoin la transition : quand la nappe entre pour couvrir
   * le passage, le chant courant est encore celui qui vient de se terminer,
   * alors que c'est le suivant qu'il s'agit d'annoncer. Sans elle, rien ne
   * change : on suit le chant courant, comme avant.
   */
  startPad: (fadeInSeconds?: number, cle?: string | null) => Promise<void>
  stopPad: () => Promise<void>
  fadeOutPad: (seconds: number, stillValid?: () => boolean) => void
  setPadVolume: (val: number) => void
  setPadKey: (key: string | null) => void
  setPadChordType: (type: PadChordType) => void
  /**
   * Fait tenir un accord au pad, ou le lui retire avec `null`.
   *
   * Au synthé, c'est la nappe elle-même qui change d'accord. Avec un pack de
   * fichiers, la nappe enregistrée **glisse sur la fondamentale** — c'est elle
   * qu'on entend se déplacer d'un accord à l'autre — et le synthé vient poser
   * la tierce par-dessus, très en dessous d'elle : un pad enregistré sait
   * changer de hauteur, pas de qualité.
   *
   * `glisse` est la durée de ce déplacement, en secondes. Un accord posé au
   * doigt arrive vite ; l'ambiance, qui mène pendant des minutes, prend son
   * temps.
   */
  setPadChord: (chord: PadChord | null, glisse?: number) => void
  /**
   * Lance ou arrête l'ambiance. Allume le pad s'il ne l'était pas : tenir la
   * salle est une demande d'un seul geste.
   */
  basculerAmbiance: () => void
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

/**
 * La tonalité effective du pad : fondamentale et mode.
 *
 * En AUTO, c'est le chant qui décide, mode compris — « Am » dit mineur. Dès
 * qu'une tonalité est désignée à la main, la bascule MAJ/MIN reprend la main
 * sur le mode : la grille chromatique ne donne qu'une fondamentale, et c'est le
 * seul endroit où le mode peut encore s'exprimer.
 */
export function tonaliteEffective(
  padKey: string | null,
  cleDuChant: string | null | undefined,
  padChordType: PadChordType,
): { root: string; mode: PadChordType } {
  const { root, type } = normalizeKey(padKey ?? cleDuChant ?? 'C')
  return { root, mode: padKey === null && type ? type : padChordType }
}

/**
 * Les degrés retenus, en demi-tons depuis la fondamentale de la tonalité.
 *
 * Six sur sept : le degré diminué — vii en majeur, ii en mineur — est écarté.
 * Le voicing du pad ne connaît que la quinte juste, il le rendrait faux ; et
 * c'est de toute façon l'accord qu'on ne tient pas sous une nappe.
 *
 * Le mineur est pris naturel, sans sensible : le v y reste mineur. C'est ce que
 * jouent les chants de louange en mineur, et une sensible tenue sur une nappe
 * appelle une résolution que personne n'a demandée.
 */
const DEGRES: Record<PadChordType, readonly { ecart: number; quality: PadChordType; degre: string }[]> = {
  major: [
    { ecart: 0, quality: 'major', degre: 'I' },
    { ecart: 2, quality: 'minor', degre: 'ii' },
    { ecart: 4, quality: 'minor', degre: 'iii' },
    { ecart: 5, quality: 'major', degre: 'IV' },
    { ecart: 7, quality: 'major', degre: 'V' },
    { ecart: 9, quality: 'minor', degre: 'vi' },
  ],
  minor: [
    { ecart: 0, quality: 'minor', degre: 'i' },
    { ecart: 3, quality: 'major', degre: 'III' },
    { ecart: 5, quality: 'minor', degre: 'iv' },
    { ecart: 7, quality: 'minor', degre: 'v' },
    { ecart: 8, quality: 'major', degre: 'VI' },
    { ecart: 10, quality: 'major', degre: 'VII' },
  ],
}

/** Les six accords de la tonalité, dans l'ordre des degrés. */
export function accordsDeLaTonalite(root: string, mode: PadChordType): AccordDiatonique[] {
  const index = NOTE_NAMES.indexOf(normalizeKey(root).root)
  const base = index === -1 ? 0 : index

  return DEGRES[mode].map(({ ecart, quality, degre }) => {
    const fondamentale = NOTE_NAMES[(base + ecart) % 12]
    return {
      root: fondamentale,
      quality,
      degre,
      nom: `${fondamentale}${quality === 'minor' ? 'm' : ''}`,
    }
  })
}

/**
 * Les tournures que l'ambiance enchaîne, en index de degrés dans la palette.
 *
 * Une première version tirait chaque accord au sort parmi les successeurs
 * plausibles du précédent. Chaque pas était juste, et l'ensemble n'allait nulle
 * part : une marche markovienne erre, elle ne rentre jamais. Ce qu'on entend
 * comme une intention musicale n'est pas la justesse d'un enchaînement, c'est
 * le fait de partir d'un endroit et d'y revenir.
 *
 * D'où des phrases de quatre accords, toutes commençant sur la tonique. Le
 * retour se produit au passage d'une phrase à l'autre, et la variété vient du
 * choix de la phrase — pas de chaque pas, où elle se paie en errance.
 *
 * Deux règles tenues par un test : **aucune ne se termine sur la tonique**,
 * sinon le premier degré de la suivante refait le même accord ; et deux degrés
 * voisins ne se répètent jamais, un pas qu'on n'entend pas étant un pas perdu.
 */
const PHRASES: Record<PadChordType, readonly (readonly number[])[]> = {
  major: [
    [0, 4, 5, 3], // I  V   vi IV  — la tournure la plus fréquente du répertoire
    [0, 5, 3, 4], // I  vi  IV V
    [0, 3, 0, 4], // I  IV  I  V   — la plus sobre, presque un balancement
    [0, 2, 3, 4], // I  iii IV V   — la médiante ouvre, elle ne conclut pas
    [0, 1, 4, 5], // I  ii  V  vi  — cadence rompue : elle repousse le repos
    [0, 3, 4, 5], // I  IV  V  vi
  ],
  minor: [
    [0, 4, 1, 5], // i  VI  III VII
    [0, 5, 4, 3], // i  VII VI  v
    [0, 2, 4, 5], // i  iv  VI  VII
    [0, 1, 4, 3], // i  III VI  v
    [0, 4, 2, 5], // i  VI  iv  VII
    [0, 2, 0, 5], // i  iv  i   VII
  ],
}

/**
 * Une tournure tirée au sort, jamais celle qu'on vient de jouer.
 *
 * `tirage` est un nombre dans [0, 1[ — passé plutôt que tiré ici, pour que la
 * suite soit reproductible en test sans que le hasard cesse d'en être un.
 */
export function phraseSuivante(
  mode: PadChordType,
  tirage: number,
  precedente: readonly number[] | null,
): readonly number[] {
  const choix = PHRASES[mode].filter((phrase) => phrase !== precedente)
  return choix[Math.min(choix.length - 1, Math.floor(tirage * choix.length))]
}

/** Deux accords désignent-ils la même chose ? */
export function memeAccord(a: PadChord | null, b: PadChord | null): boolean {
  if (!a || !b) return a === b
  return a.root === b.root && a.quality === b.quality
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

  /**
   * La note visée, en tenant compte du mode auto (padKey === null).
   *
   * `cle` court-circuite le chant courant sans toucher au mode : une tonalité
   * choisie à la main reste prioritaire, c'est le repli automatique qu'elle
   * remplace.
   */
  const noteVisee = (cle?: string | null): string => {
    const state = get()
    return normalizeKey(state.padKey ?? cle ?? state.currentSongKey ?? 'C').root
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

  /** Le pad est-il une nappe enregistrée plutôt qu'un synthé ? */
  const surFichier = (): boolean => (get().settings?.pad_source ?? 'synth') !== 'synth'

  /** Le prochain pas de l'ambiance. Une seule horloge, jamais deux. */
  let marche: ReturnType<typeof setTimeout> | null = null

  /** La tournure en cours, et où on en est dedans. */
  let phrase: readonly number[] | null = null
  let pasDansLaPhrase = 0

  const arreterLaMarche = (): void => {
    if (marche === null) return
    clearTimeout(marche)
    marche = null
  }

  /**
   * Oublie la tournure en cours.
   *
   * À appeler dès que la palette change sous les pieds de l'ambiance : les
   * phrases sont des index de degrés, et un index de phrase majeure ne désigne
   * pas le même accord une fois passé en mineur. La tournure suivante repartira
   * de la tonique, ce qui est toujours vrai.
   */
  const oublierLaPhrase = (): void => {
    phrase = null
    pasDansLaPhrase = 0
  }

  /**
   * Avance d'un accord dans la tournure en cours, en tirant la suivante quand
   * celle-ci est épuisée.
   */
  const avancerDUnAccord = (): void => {
    const state = get()
    if (!state.padAmbiance || !state.padEnabled) return

    // Un chant qui passe porte déjà son harmonie. La marche se tait, sans
    // s'arrêter : elle reprendra au silence suivant.
    if (state.isPlaying) return

    const { root, mode } = tonaliteEffective(state.padKey, state.currentSongKey, state.padChordType)
    const palette = accordsDeLaTonalite(root, mode)
    if (!phrase || pasDansLaPhrase >= phrase.length) {
      phrase = phraseSuivante(mode, Math.random(), phrase)
      pasDansLaPhrase = 0
    }

    const suivant = palette[phrase[pasDansLaPhrase]]
    pasDansLaPhrase += 1

    state.setPadChord({ root: suivant.root, quality: suivant.quality }, GLISSE_AMBIANCE_SECONDES)
  }

  /** Arme le pas suivant, à un flottement près. */
  const armerLaMarche = (): void => {
    arreterLaMarche()
    const flottement = 1 + (Math.random() * 2 - 1) * FLOTTEMENT_AMBIANCE
    marche = setTimeout(() => {
      marche = null
      avancerDUnAccord()
      if (get().padAmbiance) armerLaMarche()
    }, PAS_AMBIANCE_SECONDES * 1000 * flottement)
  }

  /** La note que la nappe doit rendre : celle de l'accord tenu, sinon la tonalité. */
  const noteDeLaNappe = (): string => get().padChord?.root ?? noteVisee()

  /**
   * Déplace la nappe sur une note **en glissant sur le fichier courant**, quel
   * que soit l'écart.
   *
   * C'est là que suivre un accord diffère de changer de tonalité. Les degrés
   * d'une tonalité sont à deux, quatre ou cinq demi-tons de la fondamentale :
   * la règle ordinaire (`MAX_GLIDE_SEMITONES`) y répondrait par un fondu
   * enchaîné de trois secondes vers un autre fichier, c'est-à-dire par une
   * nappe qu'on remplace à chaque accord. On accepte donc jusqu'à six demi-tons
   * de transposition granulaire — le pire cas, `semitoneDistance` passant
   * toujours par le plus court chemin.
   *
   * Ce plus court chemin fait d'ailleurs le travail musical : depuis un fichier
   * en Do, le Sol se prend cinq demi-tons **en dessous** plutôt que sept
   * au-dessus. Les fondamentales restent dans une fenêtre de quinte, ce qui est
   * exactement la façon dont un bassiste se déplace.
   */
  const glisserLaNappeVers = (note: string, glisse: number): void => {
    const actif = fichiersDuPack().find((f) => f.id === get().padActiveFileId)
    if (!actif?.note) return

    const ecart = semitoneDistance(actif.note, note)
    if (ecart === null) return
    engine.transposeFile(ecart, glisse)
  }

  /**
   * Fait sonner l'accord demandé, ou rend la main à la tonalité s'il n'y en a
   * plus. Suppose le pad allumé et son graphe construit.
   */
  const appliquerLAccord = (accord: PadChord | null, glisse: number): void => {
    const state = get()

    if (!accord) {
      if (surFichier()) {
        // La nappe revient à la tonalité, la couche d'accord se retire.
        glisserLaNappeVers(noteVisee(), glisse)
        state.setPadNotes([])
        return
      }
      const { root, mode } = tonaliteEffective(state.padKey, state.currentSongKey, state.padChordType)
      state.setPadNotes(getChordNotes(root, mode))
      return
    }

    if (surFichier()) {
      // La nappe *est* la note : c'est elle qu'on entend changer d'accord en
      // accord. Le synthé ne fait qu'ajouter la qualité par-dessus — une nappe
      // enregistrée transposée sur Ré reste majeure, et c'est la tierce du
      // synthé qui en fait un Rém.
      glisserLaNappeVers(accord.root, glisse)

      // Il n'existe pas encore, et on ne le crée qu'une fois : `applyPreset`
      // libère le précédent sans relâche, ce qui couperait net l'accord tenu.
      if (!engine.hasSynth) {
        engine.setSynthVolume(CHORD_LAYER_DB)
        engine.applyPreset(state.padPreset)
      }
    }

    state.setPadNotes(getChordNotes(accord.root, accord.quality))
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
    padChord: null,
    padAmbiance: false,

    padEngine: engine,

    startPad: async (fadeInSeconds, cle) => {
      const state = get()
      const fondu = fadeInSeconds ?? state.settings?.pad_fade_in_speed ?? PAD_FADE_IN_SECONDS
      const cible = niveau()

      await engine.resume()
      engine.build(fondu > 0 ? SILENCE_DB : cible)

      // Un accord est un geste, pas un réglage : on ne rallume jamais le pad
      // sur celui d'avant.
      set({ padChord: null })

      const source = state.settings?.pad_source ?? 'synth'
      if (source === 'synth') {
        engine.applyPreset(state.padPreset)
        set({ padCurrentNotes: [], padActiveFileId: null })

        const { root, mode } = tonaliteEffective(state.padKey, cle ?? state.currentSongKey, state.padChordType)
        get().setPadNotes(getChordNotes(root, mode))

        if (fondu > 0) engine.rampVolume(cible, fondu)
        set({ padEnabled: true })
        return
      }

      // Au démarrage on repart du fichier le mieux adapté, sans préférence
      // pour celui d'avant : il n'y a pas de transition à soigner.
      const ideal = cibleFichier(noteVisee(cle), null)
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
      const depart = fichierDejaDecode(noteVisee(cle)) ?? ideal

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
      arreterLaMarche()
      oublierLaPhrase()
      engine.stopAll()
      set({
        padEnabled: false,
        padCurrentNotes: [],
        padActiveFileId: null,
        padChord: null,
        padAmbiance: false,
      })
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
          // Le pad s'en va pour de bon : l'ambiance n'a plus rien à animer.
          // Elle n'est pas coupée plus tôt, parce qu'un effacement annulé par
          // `stillValid` doit la laisser intacte.
          arreterLaMarche()
          oublierLaPhrase()
          engine.dispose()
          set({
            padEnabled: false,
            padCurrentNotes: [],
            padActiveFileId: null,
            padChord: null,
            padAmbiance: false,
          })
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
      // Changer de tonalité change la palette : l'accord tenu n'y a plus sa
      // place, et le pad revient à sa tonalité.
      set({ padKey: key, padChord: null })
      oublierLaPhrase()
      if (!get().padEnabled) return

      if (surFichier()) {
        // `viserFichier` replace déjà la nappe sur la nouvelle tonalité, en
        // enchaînant vers un autre fichier s'il le faut. La faire glisser en
        // plus armerait un glissando sur un fichier qu'on est en train de
        // remplacer. Seule la couche d'accord est à retirer.
        viserFichier(noteVisee())
        get().setPadNotes([])
        return
      }

      appliquerLAccord(null, CHORD_GLIDE_SECONDS)
    },

    setPadChordType: (type) => {
      set({ padChordType: type, padChord: null })
      oublierLaPhrase()
      const state = get()
      if (!state.padEnabled) return

      // La bascule MAJ/MIN impose le mode même en AUTO — c'est sa raison
      // d'être —, là où `appliquerLAccord` laisserait le chant décider.
      if (surFichier()) {
        state.setPadNotes([])
        return
      }
      state.setPadNotes(getChordNotes(state.padKey ?? state.currentSongKey ?? 'C', type))
    },

    setPadChord: (accord, glisse = CHORD_GLIDE_SECONDS) => {
      set({ padChord: accord })
      if (!get().padEnabled || !engine.hasGraph) return
      appliquerLAccord(accord, glisse)
    },

    basculerAmbiance: () => {
      if (get().padAmbiance) {
        arreterLaMarche()
        set({ padAmbiance: false })
        return
      }

      // Une ambiance qu'on relance repart d'une tournure entière, pas du milieu
      // de celle qu'on avait interrompue.
      set({ padAmbiance: true })
      oublierLaPhrase()
      if (get().padEnabled) {
        armerLaMarche()
        return
      }

      // Le pad était éteint : le demander en ambiance, c'est le demander tout
      // court. Le premier accord est celui de la tonalité, que `startPad` pose
      // déjà — la marche n'a qu'à prendre la suite.
      void get().startPad().then(() => {
        if (get().padAmbiance) armerLaMarche()
      })
    },

    setPadPreset: (preset) => {
      const state = get()
      set({ padPreset: preset })
      if (!state.padEnabled || !engine.hasGraph) return

      if ((state.settings?.pad_source ?? 'synth') === 'synth') {
        engine.applyPreset(preset, state.padCurrentNotes)
        return
      }

      // Le preset décrit aussi le synthé. S'il porte un accord au-dessus de la
      // nappe, il change de couleur avec elle — sans lâcher les notes tenues.
      if (engine.hasSynth) engine.applyPreset(preset, state.padCurrentNotes)

      // En mode fichier, le preset désigne un empilement de couches : il faut
      // remonter le pad granulaire. Par fondu, pour ne pas laisser de trou — et
      // sur la note qu'on entend, qui est celle de l'accord tenu s'il y en a un.
      const cible = cibleFichier(noteDeLaNappe(), state.padActiveFileId)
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

      // Nouveau chant, nouvelle palette : un « Fa » hérité du chant précédent
      // ne désigne plus le même degré, quand il appartient encore à la tonalité.
      if (state.padChord) {
        set({ padChord: null })
        if (surFichier()) state.setPadNotes([])
      }
      oublierLaPhrase()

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
