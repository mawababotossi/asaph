/**
 * Les paroles sur l'écran de scène.
 *
 * Ce qui est vérifié ici n'est pas « le texte s'affiche » mais la promesse du
 * Lot 10 : il s'affiche **sans que le budget fermé de JOUER (P4) grossisse**.
 * D'où les deux assertions qui comptent — le nombre de cibles tactiles ne
 * change pas, et leur taille minimale non plus.
 */

import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../store/playerStore'
import { DEFAULT_SETTINGS } from '../../store/settingsSlice'
import { ALL_STEMS, makeSong } from '../../test/factories'
import type { LyricBlock, LyricsDisplay } from '../../types'
import { TOUCH_MIN_PX } from '../play/constants'
import { PlayScreen } from '../PlayScreen'

const CHANT = makeSong()

/** Un couplet, et un refrain chanté sur une seule des trois sections. */
const PAROLES: LyricBlock[] = [
  {
    id: 'couplet',
    label: 'Couplet 1',
    lines: [
      { text: 'Quand je vois ta main sur ma vie', chords: null, at: 12 },
      { text: '', chords: null, at: null },
      { text: 'Je n’ai plus peur du lendemain', chords: null, at: 20 },
    ],
    section_ids: ['verse1'],
    suppose: false,
  },
  {
    id: 'refrain',
    label: 'Refrain',
    lines: [{ text: 'Tu es le Dieu qui relève', chords: null, at: 48 }],
    section_ids: ['chorus1'],
    suppose: false,
  },
]

function armer(mode: LyricsDisplay, lyrics: LyricBlock[]): void {
  const stems = Object.fromEntries(
    ALL_STEMS.map((name) => [name, { volume: 100, muted: false, solo: false, pan: 0 }]),
  ) as ReturnType<typeof usePlayerStore.getState>['stems']

  usePlayerStore.setState({
    stems,
    persistMixer: true,
    songs: [CHANT],
    currentSongId: CHANT.id,
    currentSongTitle: CHANT.title,
    currentSongSections: CHANT.sections,
    currentSongLyrics: lyrics,
    activeSectionId: 'verse1',
    queuedSectionId: null,
    activePreset: null,
    isLooping: false,
    worshipMode: 'normal',
    isReady: true,
    isLoading: false,
    isPlaying: false,
    currentTime: 0,
    loadedStems: [...ALL_STEMS],
    settings: { ...DEFAULT_SETTINGS, lyrics_display: mode },
  })
}

const pastilles = () => within(screen.getByTestId('section-grid')).getAllByRole('button')

beforeEach(() => {
  armer('amorces', PAROLES)
})

describe('amorces sur les pastilles', () => {
  it('porte la première ligne chantée de chaque section', () => {
    render(<PlayScreen />)
    const textes = pastilles().map((p) => p.textContent)

    expect(textes[1]).toContain('Couplet 1')
    expect(textes[1]).toContain('Quand je vois ta main sur ma vie')
    expect(textes[2]).toContain('Tu es le Dieu qui relève')
  })

  it('laisse nue une section sans bloc rattaché', () => {
    render(<PlayScreen />)
    // « Intro » n'est visée par aucun bloc : rien ne s'y invente.
    expect(pastilles()[0].textContent).toBe('Intro')
  })

  it('n’ajoute aucune cible tactile', () => {
    render(<PlayScreen />)
    expect(pastilles()).toHaveLength(CHANT.sections.length)
  })

  it('rend la grille d’avant quand le mode est « aucune »', () => {
    armer('aucune', PAROLES)
    render(<PlayScreen />)
    expect(pastilles().map((p) => p.textContent)).toEqual(['Intro', 'Couplet 1', 'Refrain'])
  })

  it('rend la grille d’avant quand le chant n’a pas de paroles', () => {
    armer('amorces', [])
    render(<PlayScreen />)
    expect(pastilles().map((p) => p.textContent)).toEqual(['Intro', 'Couplet 1', 'Refrain'])
  })
})

describe('texte en grand', () => {
  it('affiche les lignes de la section courante, sans les vides', () => {
    armer('plein', PAROLES)
    render(<PlayScreen />)

    const panneau = screen.getByTestId('lyrics-panel')
    expect(within(panneau).getAllByText(/./)).toHaveLength(2)
    expect(panneau).toHaveTextContent('Quand je vois ta main sur ma vie')
  })

  it('n’est pas interactif — pas une seule cible tactile de plus', () => {
    armer('plein', PAROLES)
    render(<PlayScreen />)

    const panneau = screen.getByTestId('lyrics-panel')
    expect(within(panneau).queryAllByRole('button')).toHaveLength(0)
    expect(pastilles()).toHaveLength(CHANT.sections.length)
  })

  it('laisse aux pastilles leur taille minimale de doigt', () => {
    armer('plein', PAROLES)
    render(<PlayScreen />)

    for (const pastille of pastilles()) {
      expect(pastille.className).toContain(`min-h-[${TOUCH_MIN_PX}px]`)
      expect(pastille.className).toContain(`min-w-[${TOUCH_MIN_PX}px]`)
    }
  })

  it('suit la section courante quand elle change', () => {
    armer('plein', PAROLES)
    const { rerender } = render(<PlayScreen />)

    usePlayerStore.setState({ activeSectionId: 'chorus1' })
    rerender(<PlayScreen />)

    expect(screen.getByTestId('lyrics-panel')).toHaveTextContent('Tu es le Dieu qui relève')
  })

  it('ne s’impose pas sur un chant sans paroles', () => {
    // Le réglage est global : un seul chant sans texte ne doit pas priver tout
    // le culte de la grille.
    armer('plein', [])
    render(<PlayScreen />)

    expect(screen.queryByTestId('lyrics-panel')).toBeNull()
    expect(pastilles()).toHaveLength(CHANT.sections.length)
  })
})
