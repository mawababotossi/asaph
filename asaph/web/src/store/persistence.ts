/**
 * Survivre au crash : ce qu'Asaph doit savoir redire après un redémarrage.
 *
 * Le scénario est précis. Il est 10 h 32, le troisième chant est à 2:14, et le
 * navigateur meurt — mise à jour Windows, batterie, onglet tué par le système.
 * Ce que coûte la panne n'est pas le crash lui-même, qui dure dix secondes :
 * c'est de devoir retrouver où l'on en était devant l'assemblée.
 *
 * D'où trois choix.
 *
 * 1. **`localStorage` et non IndexedDB.** L'écriture doit être synchrone et
 *    terminée *avant* que le processus meure. Une transaction asynchrone qui
 *    n'a pas eu le temps de valider ne sert à rien, et c'est exactement le
 *    moment où l'on en a besoin.
 * 2. **Une photo, pas un journal.** On enregistre l'état courant, écrasé à
 *    chaque fois. Rejouer une séquence d'évènements supposerait qu'elle soit
 *    complète, ce que précisément un crash ne garantit pas.
 * 3. **Quatre heures de validité.** Au-delà, la session appartient à un autre
 *    culte. Proposer de reprendre le dimanche précédent serait pire qu'un
 *    démarrage propre.
 *
 * La reprise n'est jamais automatique : elle est *proposée*. Reprendre tout
 * seul sur un rechargement volontaire de page serait une mauvaise surprise.
 */

import type { StoreApi } from 'zustand'

import type { StemName, StemState } from '../types'
import type { RootStore } from './playerStore'

/** Clé unique dans `localStorage`. Le préfixe évite toute collision d'origine. */
export const CLE_SESSION = 'asaph.session'

/**
 * Version du format.
 *
 * Une session écrite par une version antérieure est ignorée plutôt que relue
 * de travers : reprendre à une position calculée à partir d'un champ qui a
 * changé de sens serait pire que ne pas reprendre.
 */
export const VERSION_SESSION = 1

/** Au-delà, la session appartient à un autre culte. */
export const VALIDITE_MS = 4 * 60 * 60 * 1000

/** Cadence maximale d'écriture pendant la lecture. Donne la précision à ±1 s. */
export const INTERVALLE_ECRITURE_MS = 1000

export interface Session {
  v: number
  /** Millisecondes epoch de la dernière écriture. */
  horodatage: number
  songId: string
  /** Recopié pour pouvoir nommer le chant avant même que la bibliothèque arrive. */
  titre: string
  /** Position de lecture, en secondes. */
  position: number
  stems: Partial<Record<StemName, StemState>>
  masterVolume: number
}

/** Ce dont ce module a besoin d'un stockage. `localStorage` en est un. */
export interface StockageLike {
  getItem: (cle: string) => string | null
  setItem: (cle: string, valeur: string) => void
  removeItem: (cle: string) => void
}

function stockageParDefaut(): StockageLike | null {
  try {
    // Un navigateur en navigation privée peut exposer `localStorage` et lever
    // à la première écriture : la seule façon fiable de savoir est d'essayer.
    const stockage = globalThis.localStorage
    if (!stockage) return null
    stockage.setItem(`${CLE_SESSION}.essai`, '1')
    stockage.removeItem(`${CLE_SESSION}.essai`)
    return stockage
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Lecture et écriture
// ---------------------------------------------------------------------------

/** L'état courant, réduit à ce qui mérite de survivre. `null` : rien à retenir. */
export function photographier(state: RootStore, maintenant: number): Session | null {
  if (!state.currentSongId) return null
  return {
    v: VERSION_SESSION,
    horodatage: maintenant,
    songId: state.currentSongId,
    titre: state.currentSongTitle,
    position: state.currentTime,
    stems: state.stems,
    masterVolume: state.masterVolume,
  }
}

export function enregistrerLaSession(
  session: Session,
  stockage: StockageLike | null = stockageParDefaut(),
): void {
  try {
    stockage?.setItem(CLE_SESSION, JSON.stringify(session))
  } catch {
    // Quota dépassé, mode privé, extension zélée : la reprise est un confort,
    // son échec ne doit jamais remonter jusqu'à l'utilisateur.
  }
}

export function oublierLaSession(
  stockage: StockageLike | null = stockageParDefaut(),
): void {
  try {
    stockage?.removeItem(CLE_SESSION)
  } catch {
    // Idem : rien à faire, et rien à dire.
  }
}

/**
 * La session enregistrée, si elle est encore utilisable.
 *
 * Toute la validation est ici : version, forme, âge. Ce qui sort de cette
 * fonction peut être proposé à l'utilisateur sans autre examen.
 */
export function lireLaSession(
  maintenant: number,
  stockage: StockageLike | null = stockageParDefaut(),
): Session | null {
  let brut: string | null
  try {
    brut = stockage?.getItem(CLE_SESSION) ?? null
  } catch {
    return null
  }
  if (!brut) return null

  let donnees: unknown
  try {
    donnees = JSON.parse(brut)
  } catch {
    return null
  }

  if (!estUneSession(donnees)) return null
  if (donnees.v !== VERSION_SESSION) return null
  if (maintenant - donnees.horodatage > VALIDITE_MS) return null
  // Une session horodatée dans le futur vient d'une horloge changée entre
  // temps : on ne sait pas de quand elle date, donc on ne la propose pas.
  if (donnees.horodatage > maintenant + INTERVALLE_ECRITURE_MS) return null

  return donnees
}

function estUneSession(donnees: unknown): donnees is Session {
  if (typeof donnees !== 'object' || donnees === null) return false
  const s = donnees as Record<string, unknown>
  return (
    typeof s.v === 'number' &&
    typeof s.horodatage === 'number' &&
    typeof s.songId === 'string' &&
    s.songId.length > 0 &&
    typeof s.position === 'number' &&
    Number.isFinite(s.position) &&
    typeof s.masterVolume === 'number' &&
    typeof s.stems === 'object' &&
    s.stems !== null
  )
}

// ---------------------------------------------------------------------------
// Branchement au store
// ---------------------------------------------------------------------------

export interface OptionsPersistance {
  stockage?: StockageLike | null
  maintenant?: () => number
}

/**
 * Écrit la session à chaque transition qui compte.
 *
 * Deux déclencheurs, et c'est voulu :
 *
 * - **un changement d'identité** — chant, lecture, mixage — écrit tout de
 *   suite, parce que c'est précisément ce qu'on regretterait d'avoir perdu ;
 * - **le simple écoulement du temps** écrit au plus une fois par seconde, ce
 *   qui donne la précision de ±1 s du critère sans transformer la lecture en
 *   millier d'écritures par minute.
 *
 * @returns la fonction qui débranche la persistance.
 */
export function brancherLaPersistance(
  store: StoreApi<RootStore>,
  options: OptionsPersistance = {},
): () => void {
  const stockage = options.stockage === undefined ? stockageParDefaut() : options.stockage
  if (!stockage) return () => {}

  const maintenant = options.maintenant ?? Date.now
  let empreinte: string | null = null
  let dernierEcrit = 0

  // Cet abonnement est appelé à chaque image pendant la lecture : la décision
  // de ne rien faire doit donc coûter le moins possible, et surtout précéder la
  // construction de la photo.
  return store.subscribe((state) => {
    if (!state.currentSongId) {
      // Plus de chant courant : la session n'a plus rien à décrire, et la
      // laisser traîner ferait proposer une reprise sur un culte terminé.
      if (empreinte !== null) {
        empreinte = null
        oublierLaSession(stockage)
      }
      return
    }

    const identite = `${state.currentSongId}|${state.isPlaying}|${state.masterVolume}|${empreinteDuMixage(state.stems)}`
    const instant = maintenant()

    if (identite === empreinte && instant - dernierEcrit < INTERVALLE_ECRITURE_MS) return

    const session = photographier(state, instant)
    if (!session) return

    empreinte = identite
    dernierEcrit = instant
    enregistrerLaSession(session, stockage)
  })
}

function empreinteDuMixage(stems: Record<StemName, StemState>): string {
  return Object.entries(stems)
    .map(([nom, etat]) => `${nom}:${etat.muted ? 1 : 0}:${etat.volume}`)
    .join(',')
}

// ---------------------------------------------------------------------------
// Reprise
// ---------------------------------------------------------------------------

/**
 * Remet le culte là où il s'était arrêté.
 *
 * La lecture **ne redémarre pas**. Reprendre n'est pas repartir : c'est
 * l'humain qui décide du moment où le son revient dans la salle, et il le
 * décide en appuyant sur PLAY. La lecture automatique est donc désactivée le
 * temps du chargement, puis remise comme elle était.
 *
 * @returns vrai si le chant a été retrouvé et rechargé.
 */
export async function reprendreLaSession(
  store: StoreApi<RootStore>,
  session: Session,
  options: OptionsPersistance = {},
): Promise<boolean> {
  const chant = store.getState().songs.find((s) => s.id === session.songId)
  if (!chant) {
    // Le chant a été supprimé entre-temps : la session ne veut plus rien dire.
    oublierLaSession(options.stockage === undefined ? undefined : options.stockage)
    return false
  }

  const automatique = store.getState().autoplay
  store.setState({ autoplay: false })
  try {
    await store.getState().loadSong(chant)
  } finally {
    store.setState({ autoplay: automatique })
  }

  const etat = store.getState()
  // Le mixage se restaure après le chargement : `loadSong` pose celui du chant
  // tel qu'il est en base, qui n'est pas celui d'il y a trois minutes.
  const stems = { ...etat.stems }
  for (const [nom, valeur] of Object.entries(session.stems)) {
    if (nom in stems && valeur) stems[nom as StemName] = valeur
  }
  store.setState({ stems })
  etat.recalculateMutes()
  etat.setMasterVolume(session.masterVolume)

  // Borné à la durée réelle : un chant réencodé peut être plus court que
  // lorsque la session a été écrite, et chercher au-delà bloquerait le
  // Transport sur une position qui n'existe pas.
  const duree = store.getState().duration
  const position = duree > 0 ? Math.min(session.position, duree) : session.position
  etat.seek(position)

  // Le chargement a posé la tête de lecture sur la *première* étape programmée
  // du chant ; la session, elle, dit où l'on en était vraiment. Sans ce
  // recalage, l'enchaînement automatique repartirait du début du déroulé et
  // ramènerait le culte en arrière, quelques secondes après la reprise.
  etat.recalerLEtapeSurLaPosition(position)

  return true
}
