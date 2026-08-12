/**
 * La bascule KIT sur la tranche de mixage.
 *
 * Une seule question, et elle est de conduite plutôt que de code : **la
 * commande n'existe que là où elle sert**. Pas de bouton grisé sur les cinq
 * autres tranches, pas de bouton sur un chant sans batterie transcrite. Une
 * commande qu'on ne peut jamais actionner est un bruit permanent pour un cas
 * rare, et le mixeur d'Asaph se regarde à trois heures du matin la veille d'un
 * culte.
 *
 * L'autre chose vérifiée ici est l'honnêteté de l'info-bulle. Le score de
 * confiance mesure la part des frappes tombant sur la grille : il dit autant la
 * rigueur du batteur que la nôtre, et l'afficher comme une note de justesse
 * serait un mensonge utile — le pire genre.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import type { TranscriptionSummary } from '../../../types'
import { ChannelStrip } from '../Mixer/ChannelStrip'

const AVEC_BATTERIE: TranscriptionSummary = {
  kind: 'drums',
  confidence: 0.83,
  source: 'auto',
}

const setDrumSource = vi.fn()

function armer(
  transcriptions: TranscriptionSummary[],
  patch: Partial<{ drumSource: 'audio' | 'kit'; kitLoading: boolean }> = {},
): void {
  usePlayerStore.setState({
    transcriptions,
    drumSource: patch.drumSource ?? 'audio',
    kitLoading: patch.kitLoading ?? false,
    setDrumSource,
  })
}

beforeEach(() => {
  setDrumSource.mockReset().mockResolvedValue(undefined)
})

describe('présence de la commande', () => {
  it('n’apparaît que sur la batterie, et seulement si elle est transcrite', () => {
    armer([AVEC_BATTERIE])

    render(<ChannelStrip stem="drums" />)

    expect(screen.getByRole('button', { name: 'Batterie rejouée' })).toBeInTheDocument()
  })

  it('reste absente sur un chant sans transcription', () => {
    armer([])

    render(<ChannelStrip stem="drums" />)

    expect(screen.queryByRole('button', { name: 'Batterie rejouée' })).toBeNull()
  })

  it('reste absente sur les autres tranches, même transcription en base', () => {
    armer([AVEC_BATTERIE])

    render(<ChannelStrip stem="bass" />)

    expect(screen.queryByRole('button', { name: 'Batterie rejouée' })).toBeNull()
  })
})

describe('la commande elle-même', () => {
  it('bascule vers le kit puis revient au stem', () => {
    armer([AVEC_BATTERIE])
    const { rerender } = render(<ChannelStrip stem="drums" />)

    fireEvent.click(screen.getByRole('button', { name: 'Batterie rejouée' }))
    expect(setDrumSource).toHaveBeenCalledWith('kit')

    armer([AVEC_BATTERIE], { drumSource: 'kit' })
    rerender(<ChannelStrip stem="drums" />)
    fireEvent.click(screen.getByRole('button', { name: 'Batterie rejouée' }))

    expect(setDrumSource).toHaveBeenLastCalledWith('audio')
  })

  it('dit ce qui joue, à la commande comme sous le fader', () => {
    armer([AVEC_BATTERIE], { drumSource: 'kit' })

    render(<ChannelStrip stem="drums" />)

    expect(screen.getByRole('button', { name: 'Batterie rejouée' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('kit')).toBeInTheDocument()
  })

  it('ne se laisse pas cliquer pendant le chargement des échantillons', () => {
    armer([AVEC_BATTERIE], { kitLoading: true })

    render(<ChannelStrip stem="drums" />)

    expect(screen.getByRole('button', { name: 'Batterie rejouée' })).toBeDisabled()
  })
})

describe('ce que l’info-bulle avoue', () => {
  it('donne le score et dit ce qu’il mesure', () => {
    armer([AVEC_BATTERIE])

    render(<ChannelStrip stem="drums" />)

    const titre = screen.getByRole('button', { name: 'Batterie rejouée' }).title
    expect(titre).toContain('83 %')
    expect(titre).toContain('grille')
  })

  it('dit qu’elle ne sait pas, plutôt que d’annoncer zéro', () => {
    // Sans grille rythmique, il n'y a rien à quoi comparer les frappes. « 0 % »
    // se lirait comme une transcription ratée, ce qui serait faux.
    armer([{ ...AVEC_BATTERIE, confidence: null }])

    render(<ChannelStrip stem="drums" />)

    const titre = screen.getByRole('button', { name: 'Batterie rejouée' }).title
    expect(titre).toContain('non mesurable')
    expect(titre).not.toContain('%')
  })
})
