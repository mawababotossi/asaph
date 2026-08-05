/**
 * Fabriques d'objets de domaine pour les tests.
 *
 * Un seul endroit où la forme d'un `Song` est décrite : quand le backend
 * change de contrat, un seul fichier bouge.
 */

import type { BeatGridData, MixerState, Song, SongSection, StemName } from '../types'

export const ALL_STEMS: StemName[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

/**
 * Une grille rythmique parfaitement régulière.
 *
 * Par défaut 120 BPM en 4/4 : les temps tombent sur les demi-secondes et les
 * mesures sur les secondes paires. C'est ce qui rend les assertions de
 * quantification lisibles à l'œil — « à 1,2 s, la prochaine mesure est à 2 ».
 */
export function makeBeatGrid(overrides: Partial<BeatGridData> = {}): BeatGridData {
  const bpm = overrides.bpm ?? 120
  const signature = overrides.time_signature ?? 4
  const mesures = 60
  const beats: number[] = []
  for (let i = 0; i < mesures * signature; i += 1) {
    beats.push(Number(((i * 60) / bpm).toFixed(6)))
  }
  return {
    bpm,
    time_signature: signature,
    beats,
    downbeats: beats.filter((_, i) => i % signature === 0),
    source: 'auto',
    ...overrides,
  }
}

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
    // Pas de grille par défaut : c'est l'état d'un chant importé avant le Lot 5,
    // donc celui que la majorité des bibliothèques existantes présente.
    beatgrid: null,
    fade_in: 0,
    fade_out: 0,
    mixer_state: null,
    status: 'ready',
    created_at: '2026-04-13T10:00:00Z',
    ...overrides,
  }
}
