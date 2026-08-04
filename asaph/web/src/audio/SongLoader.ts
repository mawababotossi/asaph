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

import type { SongAssets } from './types'

/** Format servi par le backend. Le Lot 4 y ajoutera `.opus`. */
export const STEM_EXTENSION = 'ogg'

export function stemUrl(songId: string, stem: string): string {
  return `/api/songs/${songId}/stems/${stem}.${STEM_EXTENSION}`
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
}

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
  { signal, onProgress }: LoadStemsOptions = {},
): Promise<Tone.Players> {
  return new Promise<Tone.Players>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LoadAbortedError())
      return
    }

    let settled = false
    const urls = Object.fromEntries(assets.stems.map((stem) => [stem, stemUrl(assets.id, stem)]))

    onProgress?.(0)

    const players: Tone.Players = new Tone.Players({
      urls,
      onload: () => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        onProgress?.(1)
        resolve(players)
      },
      onerror: (erreur: Error) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        players.dispose()
        reject(erreur)
      },
    })

    function onAbort() {
      if (settled) return
      settled = true
      players.dispose()
      reject(new LoadAbortedError())
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
