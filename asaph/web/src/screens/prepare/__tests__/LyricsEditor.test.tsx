/**
 * Le panneau de saisie des paroles.
 *
 * Ce qui est gardé ici est une propriété de mise en page, et elle a coûté un
 * défaut : le panneau vit dans une colonne en `overflow-hidden`, donc tout bloc
 * qui dépassait n'était pas seulement hors écran — il était **inatteignable**,
 * sans barre de défilement pour le suggérer, et le mixer sous lui était tronqué
 * au passage. Un chant à huit blocs en perdait la moitié.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { makeSong } from '../../../test/factories'
import type { LyricBlock } from '../../../types'
import { LyricsEditor } from '../LyricsEditor'

const CHANT = makeSong()

const blocs = (n: number): LyricBlock[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `bloc-${i}`,
    label: `Partie ${i + 1}`,
    lines: [{ text: `Ligne du bloc ${i + 1}`, chords: null, at: null }],
    section_ids: [],
    suppose: false,
  }))

function armer(lyrics: LyricBlock[]): void {
  usePlayerStore.setState({
    currentSongId: CHANT.id,
    currentSongSections: CHANT.sections,
    currentSongLyrics: lyrics,
  })
}

beforeEach(() => {
  armer(blocs(8))
})

describe('panneau des paroles', () => {
  it('reste replié tant qu’on ne l’ouvre pas', () => {
    render(<LyricsEditor />)
    expect(screen.getByText('Paroles (8)')).toBeInTheDocument()
    expect(screen.queryByTestId('blocs-paroles')).toBeNull()
  })

  it('fait défiler les blocs plutôt que de les rendre inatteignables', () => {
    render(<LyricsEditor />)
    fireEvent.click(screen.getByText('Paroles (8)'))

    const liste = screen.getByTestId('blocs-paroles')
    expect(liste.className).toContain('overflow-y-auto')
    // `min-h-0` est ce qui autorise réellement un enfant de colonne flex à
    // rétrécir sous sa hauteur de contenu. Sans lui, `overflow-y-auto` ne
    // déclenche jamais rien et le panneau redéborde en silence.
    expect(liste.className).toContain('min-h-0')
    expect(screen.getAllByTestId('bloc-paroles')).toHaveLength(8)
  })

  it('ne prend jamais plus de la moitié de la colonne', () => {
    // Au-delà, le panneau poussait le mixer hors de l'écran — et la colonne
    // étant en `overflow-hidden`, il était tronqué sans un mot.
    const { container } = render(<LyricsEditor />)
    fireEvent.click(screen.getByText('Paroles (8)'))

    expect(container.firstElementChild?.className).toContain('max-h-[50%]')
  })

  it('propose de saisir ou d’importer quand le chant n’a rien', () => {
    armer([])
    render(<LyricsEditor />)
    fireEvent.click(screen.getByText('Paroles (0)'))

    expect(screen.getByText(/Aucune parole pour ce chant/)).toBeInTheDocument()
    expect(screen.queryByTestId('bloc-paroles')).toBeNull()
  })
})
