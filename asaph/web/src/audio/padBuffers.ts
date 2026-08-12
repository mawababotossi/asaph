/**
 * Le cache des pads décodés.
 *
 * Un pad est un fichier de dix à vingt minutes. Le télécharger coûte peu — il
 * vient du serveur local — mais le *décoder* coûte une à trois secondes de
 * calcul sur le fil principal, et c'était refait à chaque changement de chant,
 * de tonalité et de texture : le graphe était détruit puis reconstruit, buffer
 * compris. D'où une nappe qui arrivait toujours en retard sur le chant qu'elle
 * devait couvrir.
 *
 * Ici le son décodé survit au graphe qui l'a demandé. Deuxième usage du même
 * fichier : instantané, quel que soit ce qui a été détruit entre-temps.
 *
 * ## Le budget
 *
 * Un buffer décodé n'a plus rien de compressé : onze minutes de stéréo à
 * 44,1 kHz font environ 230 Mo en mémoire. Garder les douze tonalités d'un pack
 * ferait donc plusieurs gigaoctets — sur le portable d'une église, c'est
 * l'onglet qui tombe en plein culte.
 *
 * Le cache se borne donc en **secondes de son détenues**, et non en nombre
 * d'entrées : c'est la seule mesure proportionnelle à la mémoire réellement
 * occupée. Un pack de pads de quinze minutes en garde deux, un pack de nappes
 * courtes en garde dix, sans qu'aucun réglage ait à distinguer les deux cas.
 *
 * L'éviction **ne libère pas** le buffer, elle en lâche la référence : un pad
 * encore en train de jouer peut très bien être celui qu'on évince, et le
 * détruire le rendrait muet. Le ramasse-miettes s'en charge quand plus personne
 * ne le lit.
 */

import * as Tone from 'tone'

/**
 * Ce que le cache s'autorise à retenir, en secondes de son décodé.
 *
 * Une seconde de stéréo 44,1 kHz décodée pèse 353 ko : le budget est donc une
 * mesure de mémoire déguisée en durée. Douze minutes ≈ 250 Mo, une demi-heure
 * ≈ 640 Mo.
 *
 * Trente minutes — deux pads du commerce, celui qu'on joue et celui d'où l'on
 * vient — était le bon raisonnement musical et le mauvais compte : sur une
 * machine de 8 Go qui tient déjà six stems décodés, c'est l'onglet qui tombe en
 * plein culte. Le budget suit donc la mémoire de la machine, comme le
 * préchargement des stems (`modeEffectif` dans `audioSlice`).
 *
 * Douze minutes suffisent à tenir **un** pad long. Un fondu enchaîné en fait
 * cohabiter deux le temps du fondu — l'entrant évince le sortant du cache sans
 * le détruire, donc la nappe ne se coupe pas — puis la pointe retombe. Ce qu'on
 * y perd : revenir à une tonalité quittée redemande un décodage.
 */
export function budgetSecondes(): number {
  // `deviceMemory` n'est exposé ni par Firefox ni par Safari. Son absence est
  // traitée comme une machine modeste : c'est le sens dans lequel se tromper
  // coûte le moins cher.
  const memoire = (globalThis.navigator as Navigator & { deviceMemory?: number } | undefined)
    ?.deviceMemory
  if ((memoire ?? 0) >= 16) return 1800
  if ((memoire ?? 0) >= 8) return 1200
  return 720
}

export const PAD_CACHE_SECONDS = budgetSecondes()

interface Entree {
  buffer: Tone.ToneAudioBuffer
  /** Résolue quand le son est décodé. Rejetée si le fichier est illisible. */
  ready: Promise<void>
  /** Rang du dernier usage. Sert à savoir qui évincer en premier. */
  usage: number
}

const entrees = new Map<string, Entree>()
let horloge = 0

/**
 * Le buffer d'un pad, et la promesse de son arrivée.
 *
 * Rendu **immédiatement**, chargé ou non : l'appelant peut brancher son graphe
 * et armer son fondu sans attendre. Le même appel deux fois sur la même URL
 * rend la même paire — un seul téléchargement, un seul décodage.
 */
export function acquirePadBuffer(url: string): { buffer: Tone.ToneAudioBuffer; ready: Promise<void> } {
  const connue = entrees.get(url)
  if (connue) {
    connue.usage = ++horloge
    return { buffer: connue.buffer, ready: connue.ready }
  }

  const buffer = new Tone.ToneAudioBuffer()
  const chargement = buffer.load(url)

  const ready = chargement.then(
    () => {
      // La durée n'est connue qu'ici : c'est donc seulement maintenant qu'on
      // peut savoir si le budget est dépassé.
      ranger()
    },
    (erreur: unknown) => {
      // Une URL morte ne doit pas rester en cache : le pack peut être corrigé
      // sans qu'il faille recharger la page.
      if (entrees.get(url)?.buffer === buffer) entrees.delete(url)
      throw erreur
    },
  )

  // Le rejet est déjà pris en charge par tous les consommateurs légitimes ;
  // cette branche existe pour qu'un simple préchargement ne fasse pas remonter
  // une promesse non gérée jusqu'à la console.
  void ready.catch(() => {})

  entrees.set(url, { buffer, ready, usage: ++horloge })
  return { buffer, ready }
}

/**
 * Le son de ce pad est-il déjà décodé, donc jouable sans attente ?
 *
 * Sert à décider s'il faut soigner un fondu d'entrée ou si le pad peut sonner
 * tout de suite.
 */
export function isPadBufferReady(url: string): boolean {
  return entrees.get(url)?.buffer.loaded ?? false
}

/**
 * Décode un pad d'avance, sans rien en faire.
 *
 * C'est le cœur du remède à la lenteur : le décodage se paie pendant qu'on
 * chante le couplet précédent, pas au moment où la nappe doit entrer.
 */
export function preloadPadBuffer(url: string): Promise<void> {
  return acquirePadBuffer(url).ready.catch(() => {})
}

/** Précharge plusieurs pads, en ignorant les doublons et les échecs. */
export function preloadPadBuffers(urls: readonly string[]): Promise<void> {
  return Promise.all([...new Set(urls)].map(preloadPadBuffer)).then(() => {})
}

/** Vide le cache. Réservé aux tests : rien en production ne veut oublier. */
export function resetPadBuffers(): void {
  entrees.clear()
  horloge = 0
}

/** Secondes de son actuellement détenues. Sert aux tests et au diagnostic. */
export function padCacheSeconds(): number {
  let total = 0
  for (const entree of entrees.values()) {
    if (entree.buffer.loaded) total += entree.buffer.duration
  }
  return total
}

/**
 * Ramène le cache sous son budget, du plus ancien usage au plus récent.
 *
 * L'entrée la plus récemment demandée n'est jamais évincée : c'est celle qu'on
 * est en train de jouer, et un cache qui se vide de ce qu'on écoute serait pire
 * qu'aucun cache.
 */
function ranger(): void {
  const parAncienneté = [...entrees.entries()].sort((a, b) => a[1].usage - b[1].usage)

  let total = padCacheSeconds()
  for (const [url, entree] of parAncienneté) {
    if (total <= PAD_CACHE_SECONDS || entrees.size <= 1) return
    if (!entree.buffer.loaded) continue // rien à récupérer tant qu'il est en vol
    total -= entree.buffer.duration
    entrees.delete(url)
  }
}
