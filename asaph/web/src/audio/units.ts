/**
 * Conversions d'unités audio.
 *
 * Existe pour que le store puisse raisonner en décibels sans importer Tone.js :
 * la conversion est la seule chose dont il a besoin, et elle n'a pas besoin
 * d'un contexte audio.
 */

import * as Tone from 'tone'

export const gainToDb = (gain: number): number => Tone.gainToDb(gain)

/** Un volume d'interface (0-100) vers des décibels. 0 → -Infinity, comme Tone. */
export const volumeToDb = (volume: number): number => Tone.gainToDb(volume / 100)
