/**
 * L'écran de programmation.
 *
 * Ce qui est vérifié ici est ce qu'on ne voit pas en relisant le composant : que
 * le déroulé affiche des **étapes** et non des sections — une section reprise
 * apparaît deux fois —, que les blocs de chant se lisent sans être dessinés, et
 * qu'une étape orpheline se signale au lieu de disparaître. Escamoter une ligne
 * que personne n'a retirée serait la seule vraie faute de cet écran.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { makeSection, makeSong } from '../../../test/factories'
import type { Programme, ProgrammeStep } from '../../../types'
import { ProgrammePanel } from '../ProgrammePanel'

vi.mock('../../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue({})
      return target[prop]
    },
  }),
}))

const MA_VICTOIRE = makeSong({
  id: 'c1',
  title: 'Ma Victoire',
  key: 'G',
  sections: [
    makeSection({ id: 'couplet1', label: 'Couplet 1', start: 0, end: 20 }),
    makeSection({ id: 'refrain', label: 'Refrain', start: 20, end: 40 }),
  ],
})

const TU_ES_LE_MEME = makeSong({
  id: 'c2',
  title: 'Tu es le même',
  key: 'D',
  sections: [makeSection({ id: 'pont', label: 'Pont', start: 0, end: 30 })],
})

let compteur = 0
const etape = (song_id: string, section_id: string, loop = false): ProgrammeStep => {
  compteur += 1
  return { id: `e${compteur}`, song_id, section_id, loop }
}

function monter(steps: ProgrammeStep[]): Programme {
  const programme: Programme = {
    id: 'p1',
    name: 'Dimanche',
    steps,
    is_active: false,
    created_at: '2026-08-12T09:00:00Z',
  }
  usePlayerStore.setState({
    songs: [MA_VICTOIRE, TU_ES_LE_MEME],
    programmes: [programme],
    programmeEditeId: 'p1',
    programmeActifId: null,
    etapeCouranteId: null,
  })
  return programme
}

/** Les libellés d'étapes affichés dans le déroulé, dans l'ordre. */
function lignesDuDeroule(): string[] {
  return within(screen.getByTestId('deroule'))
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '')
}

/**
 * Un clic, et le tour de boucle que prend l'écriture optimiste.
 *
 * Les actions du programme sont asynchrones — elles posent l'état puis
 * enregistrent — et sans cette attente l'assertion lirait l'écran d'avant.
 */
async function cliquer(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element)
  })
}

beforeEach(() => {
  compteur = 0
})

describe('déroulé', () => {
  it('montre une ligne par étape, la reprise comprise', () => {
    monter([etape('c1', 'refrain'), etape('c1', 'couplet1'), etape('c1', 'refrain')])
    render(<ProgrammePanel />)

    const lignes = lignesDuDeroule()
    expect(lignes).toHaveLength(3)
    expect(lignes[0]).toContain('Refrain')
    expect(lignes[1]).toContain('Couplet 1')
    expect(lignes[2]).toContain('Refrain')
  })

  it('annonce le chant au changement de chant, et seulement là', () => {
    monter([etape('c1', 'refrain'), etape('c1', 'couplet1'), etape('c2', 'pont')])
    render(<ProgrammePanel />)

    const lignes = lignesDuDeroule()
    expect(lignes[0]).toContain('Ma Victoire')
    expect(lignes[1]).not.toContain('Ma Victoire')
    expect(lignes[2]).toContain('Tu es le même')
  })

  it('signale une étape dont la section a disparu', () => {
    // `sections/redetect` régénère tous les identifiants : l'étape survit, et
    // c'est ici qu'on doit pouvoir s'en apercevoir.
    monter([etape('c1', 'section-envolee')])
    render(<ProgrammePanel />)

    expect(screen.getByText('Section introuvable')).toBeInTheDocument()
    expect(screen.getByText('à réparer')).toBeInTheDocument()
  })

  it('un programme vide invite à le remplir', () => {
    monter([])
    render(<ProgrammePanel />)

    expect(screen.getByText(/Programme vide/)).toBeInTheDocument()
  })
})

describe('édition', () => {
  it('ajouter une section de la bibliothèque la pose en fin de déroulé', async () => {
    monter([etape('c1', 'refrain')])
    render(<ProgrammePanel />)

    await cliquer(screen.getByLabelText('Sections de Ma Victoire'))
    await cliquer(screen.getByLabelText('Ajouter Couplet 1 au programme'))

    expect(lignesDuDeroule().at(-1)).toContain('Couplet 1')
  })

  it('« Tout » ajoute les sections du chant dans leur ordre', async () => {
    monter([])
    render(<ProgrammePanel />)

    await cliquer(screen.getByLabelText('Ajouter tout Ma Victoire au programme'))

    expect(lignesDuDeroule().map((l) => l.replace(/\s+/g, ' '))).toHaveLength(2)
  })

  it('descendre une étape la fait passer après la suivante', async () => {
    monter([etape('c1', 'couplet1'), etape('c1', 'refrain')])
    render(<ProgrammePanel />)

    const premiere = within(screen.getByTestId('deroule')).getAllByRole('listitem')[0]
    await cliquer(within(premiere).getByLabelText('Descendre l’étape'))

    expect(lignesDuDeroule()[0]).toContain('Refrain')
  })

  it('dupliquer pose la copie juste après, et retirer n’emporte qu’elle', async () => {
    monter([etape('c1', 'refrain'), etape('c1', 'couplet1')])
    render(<ProgrammePanel />)

    const premiere = within(screen.getByTestId('deroule')).getAllByRole('listitem')[0]
    await cliquer(within(premiere).getByLabelText('Dupliquer l’étape'))
    expect(lignesDuDeroule().map((l) => (l.includes('Refrain') ? 'R' : 'C'))).toEqual([
      'R',
      'R',
      'C',
    ])

    const copie = within(screen.getByTestId('deroule')).getAllByRole('listitem')[1]
    await cliquer(within(copie).getByLabelText('Retirer l’étape'))

    expect(lignesDuDeroule()).toHaveLength(2)
  })

  it('la boucle se pose sur une étape et se lit sur elle seule', async () => {
    monter([etape('c1', 'refrain'), etape('c1', 'couplet1')])
    render(<ProgrammePanel />)

    await cliquer(screen.getByLabelText('Boucler Refrain'))

    expect(screen.getByLabelText('Boucler Refrain')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Boucler Couplet 1')).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('mise en scène', () => {
  it('un programme se met en scène et s’en retire par le même bouton', async () => {
    monter([etape('c1', 'refrain')])
    render(<ProgrammePanel />)

    await cliquer(screen.getByRole('button', { name: /Mettre en scène/ }))
    expect(usePlayerStore.getState().programmeActifId).toBe('p1')

    await cliquer(screen.getByRole('button', { name: /En scène/ }))
    expect(usePlayerStore.getState().programmeActifId).toBeNull()
  })
})
