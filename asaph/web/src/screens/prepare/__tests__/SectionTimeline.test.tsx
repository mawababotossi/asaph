/**
 * La timeline sous un programme.
 *
 * Elle garde toutes les sections — c'est l'outil d'édition, et on ne redécoupe
 * pas ce qu'on ne voit pas — mais elle les hiérarchise, et le verrou rend
 * inertes celles qui ne sont pas au programme : sans lui, un clic malheureux
 * sort du déroulé et coupe l'enchaînement armé.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { makeSong } from '../../../test/factories'
import type { ProgrammeStep } from '../../../types'
import { SectionTimeline } from '../SectionTimeline'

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
    programmes: [],
    programmeActifId: null,
    etapeCouranteId: null,
    programmeVerrouille: true,
  })
}

/** Met un programme en scène par-dessus l'état armé. */
function programmer(steps: ProgrammeStep[]): void {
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
  })
}

const bloc = (label: string) => screen.getByRole('button', { name: label })

beforeEach(() => {
  compteur = 0
  armerLeStore()
})

describe('sans programme', () => {
  it('montre toutes les sections, pleinement lisibles et actives', () => {
    render(<SectionTimeline />)

    for (const label of ['Intro', 'Couplet 1', 'Refrain']) {
      expect(bloc(label).style.opacity).toBe('1')
      expect(bloc(label)).not.toHaveAttribute('aria-disabled')
    }
  })

  it('un clic demande la section', () => {
    render(<SectionTimeline />)
    fireEvent.click(bloc('Refrain'))

    expect(usePlayerStore.getState().activeSectionId).toBe('chorus1')
  })
})

describe('sous un programme', () => {
  it('marque les sections programmées de leur rang dans le déroulé', () => {
    programmer([etape('chorus1'), etape('verse1')])
    render(<SectionTimeline />)

    expect(screen.getByTestId('rang-chorus1')).toHaveTextContent('1')
    expect(screen.getByTestId('rang-verse1')).toHaveTextContent('2')
    // L'intro n'est pas au programme : rien à numéroter.
    expect(screen.queryByTestId('rang-intro')).toBeNull()
  })

  it('donne deux rangs à une section reprise', () => {
    programmer([etape('chorus1'), etape('verse1'), etape('chorus1')])
    render(<SectionTimeline />)

    expect(screen.getByTestId('rang-chorus1')).toHaveTextContent('1·3')
  })

  it('annonce la section qui bouclera', () => {
    programmer([etape('chorus1', true)])
    render(<SectionTimeline />)

    expect(screen.getByLabelText('Étape bouclée')).toBeInTheDocument()
  })

  it('estompe et fige les sections hors programme', () => {
    programmer([etape('chorus1')])
    render(<SectionTimeline />)

    expect(bloc('Refrain').style.opacity).toBe('1')
    expect(bloc('Intro').style.opacity).toBe('0.3')
    expect(bloc('Intro')).toHaveAttribute('aria-disabled', 'true')
  })

  it('un clic sur une section verrouillée ne déplace rien', () => {
    programmer([etape('chorus1')])
    render(<SectionTimeline />)

    fireEvent.click(bloc('Couplet 1'))

    // Ni saut, ni sortie du déroulé : le geste n'a simplement pas eu lieu.
    expect(usePlayerStore.getState().activeSectionId).toBe('intro')
    expect(usePlayerStore.getState().queuedSectionId).toBeNull()
  })

  it('déverrouillé, le même clic redevient possible', () => {
    programmer([etape('chorus1')])
    usePlayerStore.setState({ programmeVerrouille: false })
    render(<SectionTimeline />)

    expect(bloc('Couplet 1')).not.toHaveAttribute('aria-disabled')
    fireEvent.click(bloc('Couplet 1'))

    expect(usePlayerStore.getState().activeSectionId).toBe('verse1')
  })

  it('une section programmée se sélectionne sans que rien ne bouge', () => {
    programmer([etape('chorus1'), etape('verse1')])
    render(<SectionTimeline />)

    fireEvent.click(bloc('Refrain'))

    // Elle s'ouvre dans l'éditeur — on vient y lire ce qu'elle porte — mais la
    // tête de lecture ne quitte pas l'ordre du déroulé pour autant.
    expect(usePlayerStore.getState().selectedSectionId).toBe('chorus1')
    expect(usePlayerStore.getState().activeSectionId).toBe('intro')
    expect(usePlayerStore.getState().queuedSectionId).toBeNull()
  })

  it('un chant absent du programme garde toutes ses sections vives', () => {
    // Le programme parle d'un autre chant : estomper tout le chant ouvert sans
    // en désigner aucune section ne dirait rien à personne.
    programmer([{ id: 'x1', song_id: 'un-autre-chant', section_id: 'chorus1', loop: false }])
    render(<SectionTimeline />)

    for (const label of ['Intro', 'Couplet 1', 'Refrain']) {
      expect(bloc(label).style.opacity).toBe('1')
    }
  })
})
