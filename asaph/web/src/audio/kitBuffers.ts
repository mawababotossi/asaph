/**
 * Le cache des échantillons de batterie.
 *
 * Volontairement distinct de `padBuffers`, malgré une ressemblance qui saute
 * aux yeux. Les deux caches ont des durées de vie **opposées** :
 *
 * - un pad est un fichier de quinze minutes, ~230 Mo décodé, et il faut
 *   l'évincer sous peine de faire tomber l'onglet ;
 * - un kit entier fait une demi-seconde de son par pièce, moins de deux
 *   mégaoctets décodés, et il doit rester **épinglé** toute la session.
 *
 * Les fusionner reviendrait à donner au kit une politique d'éviction dont il ne
 * veut pas — et le jour où une charleston devrait se redécoder en plein culte
 * parce qu'un pad a fait déborder le budget serait le jour où l'on comprendrait
 * pourquoi les deux modules existent séparément.
 *
 * ## Aucune éviction, et c'est le contrat
 *
 * Le cache ne se vide jamais de lui-même. Le budget total est connu d'avance et
 * borné par le manifeste du kit : dix échantillons courts. Un `resetKitBuffers`
 * existe pour les tests, et pour eux seuls.
 */

import * as Tone from 'tone'

interface Entree {
  buffer: Tone.ToneAudioBuffer
  /** Résolue quand le son est décodé. Rejetée si le fichier est illisible. */
  ready: Promise<void>
}

const entrees = new Map<string, Entree>()

/**
 * Le buffer d'un échantillon, et la promesse de son arrivée.
 *
 * Rendu immédiatement, chargé ou non. Le même appel deux fois sur la même URL
 * rend la même paire : un seul téléchargement, un seul décodage, pour toute la
 * session.
 */
export function acquireKitBuffer(url: string): {
  buffer: Tone.ToneAudioBuffer
  ready: Promise<void>
} {
  const connue = entrees.get(url)
  if (connue) return connue

  const buffer = new Tone.ToneAudioBuffer()
  const ready = buffer.load(url).then(
    () => {},
    (erreur: unknown) => {
      // Un fichier manquant ne doit pas rester en cache : réparer le paquet et
      // recharger la page suffira, sans qu'il faille vider quoi que ce soit.
      if (entrees.get(url)?.buffer === buffer) entrees.delete(url)
      throw erreur
    },
  )

  // Le rejet est traité par tous les appelants légitimes ; cette branche existe
  // pour qu'un simple préchargement ne fasse pas remonter une promesse non
  // gérée jusqu'à la console.
  void ready.catch(() => {})

  const entree = { buffer, ready }
  entrees.set(url, entree)
  return entree
}

/**
 * Décode tout un kit et attend qu'il soit prêt.
 *
 * Rend la liste des URLs qui ont échoué — vide dans le cas normal. Ne rejette
 * pas : un kit amputé d'une cymbale reste jouable, et le moteur se contentera
 * de ne rien déclencher sur cette pièce. Refuser tout le kit pour un fichier
 * manquant rendrait la bascule impossible là où elle serait presque parfaite.
 */
export async function loadKitBuffers(urls: readonly string[]): Promise<string[]> {
  const manquants: string[] = []
  await Promise.all(
    [...new Set(urls)].map(async (url) => {
      try {
        await acquireKitBuffer(url).ready
      } catch {
        manquants.push(url)
      }
    }),
  )
  return manquants
}

/** Le buffer déjà décodé de cette URL, ou `null`. Sert au montage du kit. */
export function kitBuffer(url: string): Tone.ToneAudioBuffer | null {
  const entree = entrees.get(url)
  return entree?.buffer.loaded ? entree.buffer : null
}

/** Secondes de son détenues. Sert aux tests et au diagnostic. */
export function kitCacheSeconds(): number {
  let total = 0
  for (const entree of entrees.values()) {
    if (entree.buffer.loaded) total += entree.buffer.duration
  }
  return total
}

/**
 * Vide le cache. Réservé aux tests.
 *
 * Les buffers ne sont pas libérés, seulement lâchés : un kit encore en train de
 * sonner peut très bien être celui qu'on oublie, et le détruire rendrait la
 * frappe en cours muette.
 */
export function resetKitBuffers(): void {
  entrees.clear()
}
