/**
 * La surface d'accords du panneau PAD.
 *
 * Six touches, celles de la tonalité en cours — et elles se recalent seules
 * quand la tonalité change, parce que c'est le chant qui décide de ce qui est
 * jouable, pas une grille figée.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import type { AppSettings } from '../../../types'
import { PadPanel } from '../PadPanel'

function armerLeStore(): void {
  usePlayerStore.setState({
    settings: { pad_source: 'synth', pad_continuous: false } as AppSettings,
    currentSongKey: 'C',
    padEnabled: false,
    padKey: null,
    padChordType: 'major',
    padChord: null,
    padVolume: 60,
    padPreset: 'warm',
    padAutoTransition: true,
  })
}

/** Les six touches d'accord, dans l'ordre où elles s'affichent. */
const palette = () =>
  screen
    .getAllByRole('button', { name: /^Accord / })
    .map((b) => b.getAttribute('aria-label')?.replace('Accord ', ''))

beforeEach(armerLeStore)

describe('la palette', () => {
  it('propose les six degrés de la tonalité du chant', () => {
    render(<PadPanel />)

    expect(palette()).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am'])
  })

  it('suit une tonalité mineure', () => {
    usePlayerStore.setState({ currentSongKey: 'Am' })
    render(<PadPanel />)

    expect(palette()).toEqual(['Am', 'C', 'Dm', 'Em', 'F', 'G'])
  })

  it('se recale sur la tonalité choisie à la main', () => {
    render(<PadPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'E' }))

    expect(palette()).toEqual(['E', 'F#m', 'G#m', 'A', 'B', 'C#m'])
  })
})

describe('tenir un accord', () => {
  it('reste hors d’atteinte tant que le pad est éteint', () => {
    render(<PadPanel />)

    // Rien à tenir : il n'y a pas de nappe. Un bouton actif qui ne fait rien
    // serait pire qu'un bouton grisé.
    expect(screen.getByRole('button', { name: 'Accord F' })).toBeDisabled()
  })

  it('un clic le fait tenir par le pad', () => {
    usePlayerStore.setState({ padEnabled: true })
    render(<PadPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Accord Am' }))

    expect(usePlayerStore.getState().padChord).toEqual({ root: 'A', quality: 'minor' })
    expect(screen.getByRole('button', { name: 'Accord Am' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('un second clic le relâche', () => {
    usePlayerStore.setState({ padEnabled: true })
    render(<PadPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Accord F' }))
    fireEvent.click(screen.getByRole('button', { name: 'Accord F' }))

    expect(usePlayerStore.getState().padChord).toBeNull()
  })

  it('changer de tonalité relâche l’accord tenu', () => {
    usePlayerStore.setState({ padEnabled: true })
    render(<PadPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Accord F' }))

    fireEvent.click(screen.getByRole('button', { name: 'G' }))

    expect(usePlayerStore.getState().padChord).toBeNull()
    expect(palette()).toEqual(['G', 'Am', 'Bm', 'C', 'D', 'Em'])
  })
})
