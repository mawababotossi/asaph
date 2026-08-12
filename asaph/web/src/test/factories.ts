/**
 * Fabriques d'objets de domaine pour les tests.
 *
 * Un seul endroit où la forme d'un `Song` est décrite : quand le backend
 * change de contrat, un seul fichier bouge.
 */

import type {
  BeatGridData,
  MixerState,
  Song,
  SongSection,
  StemName,
  TranscriptionPayload,
} from '../types'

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

/**
 * Une batterie transcrite, telle que le serveur la rend.
 *
 * Par défaut un motif rock de deux mesures à 120 BPM : grosse caisse sur 1 et
 * 3, caisse claire sur 2 et 4, charleston aux croches. Le motif que tout
 * batteur joue en premier, et celui qui rend les assertions lisibles — chaque
 * frappe tombe sur une demi-seconde ou une noire pile.
 */
export function makeDrumsTranscription(
  overrides: Partial<TranscriptionPayload> = {},
): TranscriptionPayload {
  const pieces = ['kick', 'snare', 'hihat', 'crash', 'tom']
  const hits: [number, number, number][] = []
  for (let mesure = 0; mesure < 2; mesure += 1) {
    const base = mesure * 2
    hits.push([base, 0, 104], [base + 1, 0, 96])
    hits.push([base + 0.5, 1, 100], [base + 1.5, 1, 100])
    for (let croche = 0; croche < 8; croche += 1) {
      hits.push([base + croche * 0.25, 2, croche % 2 === 0 ? 70 : 48])
    }
  }
  hits.sort((a, b) => a[0] - b[0])

  return {
    song_id: 'song-1',
    kind: 'drums',
    data: { pieces, hits },
    confidence: 0.83,
    source: 'auto',
    created_at: '2026-04-13T10:00:00Z',
    ...overrides,
  }
}

/**
 * Une basse transcrite plausible : deux mesures de croches sur une marche
 * harmonique mi–sol–la, avec une note répétée pour couvrir le cas qui n'existe
 * que par son attaque.
 */
export function makeBassTranscription(
  overrides: Partial<TranscriptionPayload> = {},
): TranscriptionPayload {
  const degres = [28, 28, 31, 33]
  const notes: [number, number, number, number][] = []
  for (let mesure = 0; mesure < 2; mesure += 1) {
    for (let croche = 0; croche < 4; croche += 1) {
      notes.push([
        mesure * 2 + croche * 0.5,
        0.45,
        degres[croche],
        croche === 0 ? 100 : 78,
      ])
    }
  }

  return {
    song_id: 'song-1',
    kind: 'bass',
    data: { notes },
    confidence: 0.71,
    source: 'auto',
    created_at: '2026-04-13T10:00:00Z',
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
    lyrics: [],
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
