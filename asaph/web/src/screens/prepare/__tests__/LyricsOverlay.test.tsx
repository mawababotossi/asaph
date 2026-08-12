/**
 * Les paroles posées sur les formes d'onde.
 *
 * Deux propriétés valent d'être gardées, et ce sont les deux qui définissent
 * l'option : **deux sections seulement** — celle qu'on joue et celle qui suit —
 * et **rien qui intercepte le clic**. Recouvrir toute la piste rendrait la
 * forme d'onde inutilisable comme forme d'onde ; capter le clic la rendrait
 * inutilisable comme outil de découpage.
 */

import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { DEFAULT_SETTINGS } from '../../../store/settingsSlice'
import { ALL_STEMS, makeSong } from '../../../test/factories'
import type { LyricBlock } from '../../../types'
import { MultiTrackWaveform } from '../Waveform'

// WaveSurfer dessine sur un canvas et interroge le réseau : rien de tout cela
// n'est en jeu ici, et le laisser vivre ferait échouer le test pour une raison
// étrangère à ce qu'il vérifie.
vi.mock('wavesurfer.js', () => ({
  default: {
    create: () =>
      // Toute méthode répond, quelle qu'elle soit : la liste exacte de ce que
      // `SingleStemWaveform` appelle n'est pas le sujet du test, et l'énumérer
      // ne ferait que le casser au prochain réglage ajouté à la forme d'onde.
      new Proxy({} as Record<string, unknown>, {
        get(cible, prop: string) {
          if (!(prop in cible)) cible[prop] = vi.fn()
          return cible[prop]
        },
      }),
  },
}))

const CHANT = makeSong() // Intro 0-12, Couplet 1 12-48, Refrain 48-84

const PAROLES: LyricBlock[] = [
  {
    id: 'couplet',
    label: 'Couplet 1',
    lines: [{ text: 'Quand je vois ta main sur ma vie', chords: null, at: null }],
    section_ids: ['verse1'],
    suppose: false,
  },
  {
    id: 'refrain',
    label: 'Refrain',
    lines: [{ text: 'Tu es le Dieu qui relève', chords: null, at: null }],
    section_ids: ['chorus1'],
    suppose: false,
  },
  {
    id: 'intro',
    label: 'Intro',
    lines: [{ text: 'Rien ne se chante encore', chords: null, at: null }],
    section_ids: ['intro'],
    suppose: false,
  },
]

function armer(patch: Partial<ReturnType<typeof usePlayerStore.getState>> = {}): void {
  usePlayerStore.setState({
    currentSongId: CHANT.id,
    currentSongSections: CHANT.sections,
    currentSongLyrics: PAROLES,
    loadedStems: [...ALL_STEMS],
    duration: CHANT.duration,
    activeSectionId: 'verse1',
    queuedSectionId: null,
    settings: { ...DEFAULT_SETTINGS, lyrics_on_waveform: true },
    ...patch,
  })
}

/**
 * jsdom ne fait aucune mise en page : le calque mesure 0 px de large, donc le
 * seuil de lisibilité couperait tout. On lui donne une largeur crédible.
 */
beforeEach(() => {
  // Chaque piste va chercher ses pics au serveur. Ce test ne parle pas de ça,
  // et jsdom refuse une URL relative : sans ce leurre, il échouerait pour une
  // raison étrangère à ce qu'il vérifie.
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => [] }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      rappel: ResizeObserverCallback
      constructor(rappel: ResizeObserverCallback) {
        this.rappel = rappel
      }
      observe() {
        this.rappel(
          [{ contentRect: { width: 1200 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        )
      }
      unobserve() {}
      disconnect() {}
    },
  )
  armer()
})

describe('paroles sur les formes d’onde', () => {
  it('ne pose rien tant que l’option est éteinte', () => {
    armer({ settings: { ...DEFAULT_SETTINGS, lyrics_on_waveform: false } })
    render(<MultiTrackWaveform />)
    expect(screen.queryByTestId('lyrics-overlay')).toBeNull()
  })

  it('écrit la section en cours et celle qui suit — pas les autres', () => {
    render(<MultiTrackWaveform />)

    expect(screen.getByTestId('paroles-courante')).toHaveTextContent(
      'Quand je vois ta main sur ma vie',
    )
    expect(screen.getByTestId('paroles-suivante')).toHaveTextContent('Tu es le Dieu qui relève')
    // « Intro » est en arrière : son texte n'a aucune raison d'être lu.
    expect(screen.queryByText('Rien ne se chante encore')).toBeNull()
  })

  it('annonce la section armée plutôt que la suivante dans le temps', () => {
    armer({ activeSectionId: 'verse1', queuedSectionId: 'intro' })
    render(<MultiTrackWaveform />)

    expect(screen.getByTestId('paroles-suivante')).toHaveTextContent('Rien ne se chante encore')
    expect(screen.queryByText('Tu es le Dieu qui relève')).toBeNull()
  })

  it('ne peint pas deux fois une section bouclée sur elle-même', () => {
    armer({ activeSectionId: 'verse1', queuedSectionId: 'verse1' })
    render(<MultiTrackWaveform />)

    expect(screen.queryByTestId('paroles-suivante')).toBeNull()
    expect(screen.getAllByTestId('paroles-courante')).toHaveLength(1)
  })

  it('laisse passer le clic vers la forme d’onde', () => {
    render(<MultiTrackWaveform />)
    expect(screen.getByTestId('lyrics-overlay').className).toContain('pointer-events-none')
  })

  it('se tait sur une section trop étroite pour porter un vers', () => {
    // Deux secondes sur cent quatre-vingt-quinze : sept pixels. Une lettre
    // suivie de points de suspension est pire que le silence.
    armer({
      currentSongSections: CHANT.sections.map((s) =>
        s.id === 'verse1' ? { ...s, start: 12, end: 14 } : s,
      ),
    })
    render(<MultiTrackWaveform />)

    expect(screen.queryByTestId('paroles-courante')).toBeNull()
    expect(screen.getByTestId('paroles-suivante')).toBeInTheDocument()
  })
})
