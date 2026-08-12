/**
 * Résolution d'URL et chargement des stems.
 *
 * Remplace l'attente active de l'ancien `audioSlice` (un `setTimeout` de 30 ms
 * qui sondait `players.loaded`) par une vraie promesse sur les callbacks de
 * Tone, et le compteur `currentLoadId` par un `AbortSignal`. Un chargement
 * annulé libère son conteneur lui-même : c'est ce qui empêche un chant
 * abandonné en cours de route de laisser ses buffers derrière lui.
 */

import * as Tone from 'tone'

import type { OpfsCache } from './OpfsCache'
import type { SongAssets } from './types'

/** Les deux formats que le backend sait produire, par ordre de préférence. */
export type StemCodec = 'opus' | 'ogg'

/**
 * Codec réclamé au backend, décidé une fois pour la durée de la session.
 *
 * Opus pèse environ la moitié du Vorbis à qualité perçue égale : c'est lui
 * qu'on demande partout où il est lisible. Le Vorbis reste le repli des
 * navigateurs sans Opus en conteneur Ogg — Safari avant la version 17.
 *
 * La sonde passe par `canPlayType` d'un `<audio>` et non par `decodeAudioData`,
 * seul chemin réellement emprunté par Tone : le second n'a pas de test de
 * capacité synchrone, il faudrait lui soumettre un échantillon réel. Les deux
 * décodeurs sont le même code dans tous les moteurs actuels, et se tromper ne
 * coûte qu'un repli sur le Vorbis, jamais un silence.
 */
let codecNegocie: StemCodec | null = null

export function preferredCodec(): StemCodec {
  if (codecNegocie) return codecNegocie
  codecNegocie = lireSupportOpus() ? 'opus' : 'ogg'
  return codecNegocie
}

function lireSupportOpus(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const sonde = document.createElement('audio')
    // `''` signifie « non », `maybe` et `probably` signifient « oui ».
    return sonde.canPlayType?.('audio/ogg; codecs=opus') !== ''
  } catch {
    return false
  }
}

/** Réinitialise la négociation. Pour les tests seuls. */
export function resetCodecNegocie(): void {
  codecNegocie = null
}

export function stemUrl(songId: string, stem: string): string {
  return `/api/songs/${songId}/stems/${stem}.${preferredCodec()}`
}

export class LoadAbortedError extends Error {
  constructor() {
    super('Chargement annulé')
    this.name = 'LoadAbortedError'
  }
}

export interface LoadStemsOptions {
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
  /**
   * Cache disque des stems.
   *
   * Absent — ou indisponible — le chargement est exactement celui d'avant le
   * Lot 4 : la liste d'URLs part à `Tone.Players`, qui va les chercher. Le
   * cache n'est jamais un passage obligé.
   */
  cache?: OpfsCache
}

/** Part de la progression consacrée au téléchargement, le reste au décodage. */
const PART_TELECHARGEMENT = 0.7

/**
 * Charge les stems d'un chant et rend le conteneur prêt à être câblé.
 *
 * La promesse ne se résout **jamais** après une annulation : le conteneur est
 * libéré et `LoadAbortedError` est levée. Sans cette garantie, un chargement
 * lent terminé après un changement de chant viendrait écraser l'état du chant
 * courant — le scénario exact que l'ancien `currentLoadId` tentait de couvrir
 * à trois endroits différents.
 */
export function loadStems(
  assets: SongAssets,
  options: LoadStemsOptions = {},
): Promise<Tone.Players> {
  return loadStemSubset(assets.id, assets.stems, options)
}

/**
 * Charge une partie seulement des stems d'un chant, dans son propre conteneur.
 *
 * Un conteneur par vague, plutôt qu'un conteneur unique qu'on remplirait au
 * fur et à mesure : `Tone.Players` porte l'asynchronisme au niveau du
 * conteneur, pas du stem, et `dispose()` sur le conteneur est le seul chemin
 * qui libère **déterministement** les buffers décodés. Deux conteneurs, c'est
 * deux `dispose()` — ce que `StemGraph` centralise ; un conteneur mutable,
 * c'était une seconde notion de « chargé » à tenir à jour à la main.
 */
export async function loadStemSubset(
  songId: string,
  stems: readonly string[],
  options: LoadStemsOptions = {},
): Promise<Tone.Players> {
  const { signal, onProgress, cache } = options

  if (signal?.aborted) throw new LoadAbortedError()
  if (stems.length === 0) throw new Error('loadStemSubset : aucun stem à charger')

  onProgress?.(0)

  if (!cache || !(await cache.available())) {
    return creerPlayers(
      Object.fromEntries(stems.map((stem) => [stem, stemUrl(songId, stem)])),
      options,
    )
  }

  if (signal?.aborted) throw new LoadAbortedError()

  const { urls, liberer } = await resoudreDepuisCache(songId, stems, options)
  try {
    return await creerPlayers(urls, options, PART_TELECHARGEMENT)
  } finally {
    // Les buffers sont décodés — ou le chargement a échoué. Dans les deux cas
    // les Blob n'ont plus de lecteur, et un objet URL non révoqué retient son
    // Blob en mémoire jusqu'à la fermeture de l'onglet.
    liberer()
  }
}

/**
 * Résout chaque stem en une URL locale, en passant par le cache.
 *
 * Un défaut de cache déclenche un téléchargement dont le résultat est écrit
 * pour la prochaine fois — écriture volontairement non attendue : elle peut
 * durer, et le chant, lui, est déjà téléchargé.
 *
 * Un échec réseau sur un stem n'interrompt rien : on retombe sur son URL
 * distante et c'est `Tone.Players` qui réessaiera, avec son propre traitement
 * d'erreur. Le cache ne doit jamais être le maillon qui casse la lecture.
 */
async function resoudreDepuisCache(
  songId: string,
  stems: readonly string[],
  { signal, onProgress, cache }: LoadStemsOptions,
): Promise<{ urls: Record<string, string>; liberer: () => void }> {
  const codec = preferredCodec()
  const objets: string[] = []
  const liberer = () => {
    objets.forEach((url) => URL.revokeObjectURL(url))
    objets.length = 0
  }

  let faits = 0
  const avancer = () => {
    faits += 1
    onProgress?.((faits / stems.length) * PART_TELECHARGEMENT)
  }

  try {
    const paires = await Promise.all(
      stems.map(async (stem) => {
        const distante = stemUrl(songId, stem)
        const octets = await lireOuTelecharger(songId, stem, codec, distante, {
          signal,
          cache,
        })
        avancer()
        if (!octets) return [stem, distante] as const

        const url = URL.createObjectURL(new Blob([octets]))
        objets.push(url)
        return [stem, url] as const
      }),
    )

    if (signal?.aborted) {
      liberer()
      throw new LoadAbortedError()
    }

    return { urls: Object.fromEntries(paires), liberer }
  } catch (erreur) {
    liberer()
    throw erreur
  }
}

async function lireOuTelecharger(
  songId: string,
  stem: string,
  codec: string,
  url: string,
  { signal, cache }: Pick<LoadStemsOptions, 'signal' | 'cache'>,
): Promise<ArrayBuffer | null> {
  const enCache = await cache!.get(songId, stem, codec)
  if (enCache) return enCache

  try {
    const reponse = await fetch(url, { signal })
    if (!reponse.ok) return null
    const octets = await reponse.arrayBuffer()
    void cache!.put(songId, stem, codec, octets)
    return octets
  } catch (erreur) {
    if (signal?.aborted) throw new LoadAbortedError()
    console.warn('Stem non téléchargé, repli sur le réseau direct', stem, erreur)
    return null
  }
}

/**
 * Le chargement Tone proprement dit : décodage des buffers dans un conteneur.
 *
 * Les stems sont décodés **un par un**. Confiés en bloc à `Tone.Players`, ils
 * partaient en cinq `decodeAudioData` simultanés : sur une machine à quatre
 * cœurs, cinq décodeurs saturent le processeur pendant tout le chargement, et
 * ça s'entend — le pad qui joue par-dessus se met à hoqueter, l'interface
 * décroche. En série, un seul décodeur travaille à la fois ; le chargement dure
 * à peine plus longtemps, puisque c'est le disque qui commande, et la machine
 * reste tenable.
 *
 * Ça n'économise pas de mémoire : les cinq buffers coexistent de toute façon à
 * l'arrivée. C'est le pic de calcul qu'on écrête, pas le pic d'occupation.
 *
 * La progression y gagne au passage : elle avance à chaque stem décodé au lieu
 * de sauter de 70 % à 100 % d'un coup.
 */
async function creerPlayers(
  urls: Record<string, string>,
  { signal, onProgress }: LoadStemsOptions,
  depuis = 0,
): Promise<Tone.Players> {
  if (signal?.aborted) throw new LoadAbortedError()

  // Le décodage ne rend pas la main avant d'avoir fini : la barre reste sur la
  // part déjà acquise plutôt que de retomber à zéro.
  if (depuis > 0) onProgress?.(depuis)

  const noms = Object.keys(urls)
  const buffers: Record<string, Tone.ToneAudioBuffer> = {}
  const libererBuffers = () => {
    for (const buffer of Object.values(buffers)) buffer.dispose()
  }

  try {
    let faits = 0
    for (const nom of noms) {
      if (signal?.aborted) throw new LoadAbortedError()
      buffers[nom] = await new Tone.ToneAudioBuffer().load(urls[nom])
      faits += 1
      onProgress?.(depuis + (1 - depuis) * (faits / noms.length))
    }
    if (signal?.aborted) throw new LoadAbortedError()
  } catch (erreur) {
    libererBuffers()
    throw erreur
  }

  // `Tone.Players` recopie chaque enveloppe — `ToneAudioBuffers.add` fait un
  // `new ToneAudioBuffer(buffer)`, qui partage le son décodé sans le dupliquer.
  // Le conteneur devient donc seul détenteur, ce qui préserve la propriété qui
  // compte ici : son `dispose()` libère déterministement les buffers.
  //
  // Son `onload`, en revanche, ne se déclenchera jamais — Tone ne rappelle pas
  // pour un buffer déjà chargé. C'est sans importance : tout est là, donc le
  // conteneur est prêt à l'instant où il naît.
  const players = new Tone.Players({ urls: buffers })
  libererBuffers()
  return players
}

