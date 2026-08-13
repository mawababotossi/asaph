/**
 * Le setlist sous un déroulé verrouillé.
 *
 * Il montre le culte entier — c'est à cela qu'il sert — et n'en ouvre que le
 * voisinage. Ce qui se vérifie ici est la promesse la plus visible du verrou :
 * le culte part du chant écrit en premier, et l'on avance de chant en chant
 * sans pouvoir en sauter.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { makeSong } from '../../../test/factories'
import type { ProgrammeStep } from '../../../types'
import { SetlistBar } from '../SetlistBar'

const CHANT_A = makeSong({ id: 'a', title: 'Ma Victoire' })
const CHANT_B = makeSong({ id: 'b', title: 'Tu es le même' })
const CHANT_C = makeSong({ id: 'c', title: 'Digne est l’Agneau' })

let compteur = 0
function etape(song_id: string, section_id: string): ProgrammeStep {
  compteur += 1
  return { id: `e${compteur}`, song_id, section_id, loop: false }
}

/** Le déroulé de référence : un bloc par chant, dans l'ordre A · B · C. */
function programmer(): ProgrammeStep[] {
  const steps = [
    etape('a', 'intro'),
    etape('a', 'chorus1'),
    etape('b', 'chorus1'),
    etape('c', 'intro'),
  ]
  usePlayerStore.setState({
    songs: [CHANT_A, CHANT_B, CHANT_C],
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
  return steps
}

const carte = (titre: string | RegExp) => screen.getByRole('button', { name: titre })

beforeEach(() => {
  compteur = 0
  usePlayerStore.setState({
    songs: [],
    programmes: [],
    programmeActifId: null,
    currentSongId: null,
    etapeCouranteId: null,
    programmeVerrouille: true,
  })
})

describe('déroulé verrouillé', () => {
  it('rien n’a commencé : seul le premier chant du programme s’ouvre', () => {
    programmer()
    render(<SetlistBar />)

    expect(carte(/Ma Victoire/)).not.toBeDisabled()
    expect(carte(/Tu es le même/)).toBeDisabled()
    expect(carte(/Digne est l’Agneau/)).toBeDisabled()
  })

  it('un clic sur un chant hors de portée ne charge rien', () => {
    programmer()
    render(<SetlistBar />)

    fireEvent.click(carte(/Digne est l’Agneau/))

    expect(usePlayerStore.getState().currentSongId).toBeNull()
    expect(usePlayerStore.getState().etapeCouranteId).toBeNull()
  })

  it('en cours de culte, le chant d’après reste ouvert — et lui seul', () => {
    const steps = programmer()
    // Deuxième étape du premier chant : on est dans le bloc A.
    usePlayerStore.setState({ currentSongId: 'a', etapeCouranteId: steps[1].id })
    render(<SetlistBar />)

    // Abréger un chant qu'on sent fini reste possible ; sauter le chant B pour
    // aller au C ne l'est pas.
    expect(carte(/Tu es le même/)).not.toBeDisabled()
    expect(carte(/Digne est l’Agneau/)).toBeDisabled()
  })

  it('le chant en cours ne se barre pas lui-même', () => {
    const steps = programmer()
    usePlayerStore.setState({ currentSongId: 'a', etapeCouranteId: steps[1].id })
    render(<SetlistBar />)

    // On y est déjà : annoncer une interdiction n'aurait rien à interdire.
    expect(carte(/Ma Victoire/)).not.toBeDisabled()
  })

  it('déverrouillé, tout le culte redevient à portée', () => {
    programmer()
    usePlayerStore.setState({ programmeVerrouille: false })
    render(<SetlistBar />)

    expect(carte(/Tu es le même/)).not.toBeDisabled()
    expect(carte(/Digne est l’Agneau/)).not.toBeDisabled()
  })
})

describe('sans programme en scène', () => {
  it('la bibliothèque entière reste cliquable', () => {
    usePlayerStore.setState({ songs: [CHANT_A, CHANT_B] })
    render(<SetlistBar />)

    expect(carte(/Ma Victoire/)).not.toBeDisabled()
    expect(carte(/Tu es le même/)).not.toBeDisabled()
  })
})
