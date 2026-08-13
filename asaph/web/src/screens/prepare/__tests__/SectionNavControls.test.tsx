/**
 * Le nav de la barre du haut, sous un programme.
 *
 * Il pose la même question que l'écran de scène — « quelle est la suite ? » —
 * et doit donc recevoir la même réponse : le déroulé, pas l'ordre du disque.
 * Préparer un culte en parcourant des sections que personne ne jouera n'aurait
 * aucun sens.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { makeSong } from '../../../test/factories'
import type { ProgrammeStep } from '../../../types'
import { SectionNavControls } from '../SectionNavControls'

/** Sections : Intro 0-12, Couplet 1 12-48, Refrain 48-84. */
const CHANT = makeSong()

let compteur = 0
function etape(section_id: string, loop = false): ProgrammeStep {
  compteur += 1
  return { id: `e${compteur}`, song_id: CHANT.id, section_id, loop }
}

function armerLeStore(): void {
  usePlayerStore.setState({
    songs: [CHANT],
    currentSongId: CHANT.id,
    currentSongSections: CHANT.sections,
    duration: 84,
    activeSectionId: 'intro',
    selectedSectionId: null,
    queuedSectionId: null,
    isReady: true,
    isPlaying: false,
    isLooping: false,
    programmes: [],
    programmeActifId: null,
    etapeCouranteId: null,
    etapeEnFileId: null,
    programmeVerrouille: true,
  })
}

function programmer(steps: ProgrammeStep[], etapeCouranteId: string | null = 'e1'): void {
  usePlayerStore.setState({
    programmes: [
      {
        id: 'p1',
        name: 'Dimanche',
        steps,
        is_active: true,
        created_at: '2026-08-12T09:00:00Z',
      },
    ],
    programmeActifId: 'p1',
    etapeCouranteId,
  })
}

beforeEach(() => {
  compteur = 0
  armerLeStore()
})

describe('sans programme', () => {
  it('parcourt les sections dans l’ordre du chant', () => {
    render(<SectionNavControls />)
    fireEvent.click(screen.getByLabelText('Next Section'))

    expect(usePlayerStore.getState().activeSectionId).toBe('verse1')
  })

  it('n’offre aucun verrou : il n’y a rien à protéger', () => {
    render(<SectionNavControls />)
    expect(screen.queryByLabelText(/verrouiller le déroulé/i)).toBeNull()
  })
})

describe('sous un programme', () => {
  it('avance dans le déroulé, et non dans l’ordre du disque', () => {
    // Refrain puis couplet : « suivant » remonte le temps, parce que c'est ce
    // que le programme annonce.
    programmer([etape('chorus1'), etape('verse1')])
    usePlayerStore.setState({ activeSectionId: 'chorus1' })
    render(<SectionNavControls />)

    fireEvent.click(screen.getByLabelText('Next Section'))

    expect(usePlayerStore.getState().activeSectionId).toBe('verse1')
    expect(usePlayerStore.getState().etapeCouranteId).toBe('e2')
  })

  it('s’arrête au bout du déroulé', () => {
    programmer([etape('chorus1'), etape('verse1')], 'e2')
    usePlayerStore.setState({ activeSectionId: 'verse1' })
    render(<SectionNavControls />)

    expect(screen.getByLabelText('Next Section')).toBeDisabled()
    expect(screen.getByLabelText('Previous Section')).not.toBeDisabled()
  })

  it('propose le verrou, engagé d’entrée', () => {
    programmer([etape('chorus1')])
    render(<SectionNavControls />)

    const verrou = screen.getByLabelText('Déverrouiller le déroulé')
    expect(verrou).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(verrou)

    expect(usePlayerStore.getState().programmeVerrouille).toBe(false)
    expect(screen.getByLabelText('Verrouiller le déroulé')).toBeInTheDocument()
  })

  it('ne propose pas de verrou pour un chant absent du programme', () => {
    programmer([{ id: 'x1', song_id: 'un-autre-chant', section_id: 'chorus1', loop: false }], null)
    render(<SectionNavControls />)

    expect(screen.queryByLabelText(/verrouiller le déroulé/i)).toBeNull()
  })
})
