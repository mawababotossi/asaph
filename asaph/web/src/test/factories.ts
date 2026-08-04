/**
 * Fabriques d'objets de domaine pour les tests.
 *
 * Un seul endroit où la forme d'un `Song` est décrite : quand le backend
 * change de contrat, un seul fichier bouge.
 */

import type { MixerState, Song, SongSection, StemName } from '../types'

export const ALL_STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

export function makeSection(overrides: Partial<SongSection> = {}): SongSection {
  return {
    id: 'sec-1',
    label: 'Couplet 1',
    start: 0,
    end: 30,
    type: 'verse',
    color: '#4a9eff',
    ...overrides,
  }
}

export function makeMixerState(overrides: Partial<MixerState> = {}): MixerState {
  const stems = Object.fromEntries(
    ALL_STEMS.map((name) => [name, { volume: 100, muted: false, solo: false, pan: 0 }]),
  ) as MixerState['stems']
  return { stems, masterVolume: 80, ...overrides }
}

export function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: 'song-1',
    title: 'Amazing Grace',
    artist: 'John Newton',
    bpm: 72,
    key: 'G',
    duration: 195,
    stems: [...ALL_STEMS],
    sections: [
      makeSection({ id: 'intro', label: 'Intro', start: 0, end: 12, type: 'intro' }),
      makeSection({ id: 'verse1', label: 'Couplet 1', start: 12, end: 48, type: 'verse' }),
      makeSection({ id: 'chorus1', label: 'Refrain', start: 48, end: 84, type: 'chorus' }),
    ],
    cues: [],
    fade_in: 0,
    fade_out: 0,
    mixer_state: null,
    status: 'ready',
    created_at: '2026-04-13T10:00:00Z',
    ...overrides,
  }
}
