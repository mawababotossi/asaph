/**
 * Comportement de l'écran JOUER.
 *
 * On monte l'écran réel sur le store réel — seul Tone.js est simulé, comme
 * partout ailleurs dans cette suite. Ce qui est vérifié ici, ce sont les
 * promesses tenues devant une assemblée : couper une piste marche, verrouiller
 * empêche de sortir, et les raccourcis clavier commandent bien le moteur.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayerStore } from '../../store/playerStore'
import { ALL_STEMS, makeSong } from '../../test/factories'
import { TOUCH_MIN_PX } from '../play/constants'
import { PlayScreen } from '../PlayScreen'

const CHANT = makeSong()
const CHANT_SUIVANT = makeSong({ id: 'song-2', title: 'How Great Thou Art', sections: [] })

/**
 * Installe un état « chant chargé, prêt à jouer » sans passer par `loadSong`,
 * qui ferait travailler le moteur audio : ce fichier teste l'interface.
 */
function armerLeStore(): void {
  const stems = Object.fromEntries(
    ALL_STEMS.map((name) => [name, { volume: 100, muted: false, pan: 0 }]),
  ) as ReturnType<typeof usePlayerStore.getState>['stems']

  usePlayerStore.setState({
    stems,
    activePreset: null,
    isLooping: false,
    worshipMode: 'normal',
    // Le store est un singleton partagé par les tests de ce fichier : sans
    // remise à zéro, une piste coupée le resterait pour le test suivant.
    // `persistMixer` évite en prime l'écriture différée en base, hors sujet ici.
    persistMixer: true,
    // Même raison : un programme mis en scène par un test filtrerait la grille
    // de tous les suivants.
    programmes: [],
    programmeActifId: null,
    etapeCouranteId: null,
    etapeEnFileId: null,
    songs: [CHANT, CHANT_SUIVANT],
    currentSongId: CHANT.id,
    currentSongTitle: CHANT.title,
    currentSongKey: CHANT.key,
    currentSongSections: CHANT.sections,
    activeSectionId: 'verse1',
    queuedSectionId: null,
    isReady: true,
    isLoading: false,
    isPlaying: false,
    loadedStems: [...ALL_STEMS],
  })
}

const cibles = () => screen.getAllByTestId('play-target')

beforeEach(() => {
  armerLeStore()
})

describe('grille des sections', () => {
  it('affiche une pastille par section et signale celle qui joue', () => {
    render(<PlayScreen />)
    const grille = screen.getByTestId('section-grid')
    const pastilles = within(grille).getAllByRole('button')

    expect(pastilles).toHaveLength(CHANT.sections.length)
    expect(pastilles.map((p) => p.textContent)).toEqual(['Intro', 'Couplet 1', 'Refrain'])
    expect(pastilles[1]).toHaveAttribute('aria-current', 'true')
  })

  it('met une section en file quand on la touche pendant la lecture', () => {
    usePlayerStore.setState({ isPlaying: true })
    render(<PlayScreen />)

    fireEvent.click(screen.getByText('Refrain'))

    // Mode par défaut « finir la section en cours » : la section attend son tour
    // au lieu de couper la musique au milieu d'une phrase.
    expect(usePlayerStore.getState().queuedSectionId).toBe('chorus1')
    expect(usePlayerStore.getState().activeSectionId).toBe('verse1')
  })
})

describe('grille sous un programme', () => {
  /** Met un programme en scène par-dessus l'état armé par `armerLeStore`. */
  function programmer(steps: { section_id: string; loop?: boolean }[], songId = CHANT.id): void {
    usePlayerStore.setState({
      programmes: [
        {
          id: 'p1',
          name: 'Dimanche',
          steps: steps.map((s, rang) => ({
            id: `e${rang + 1}`,
            song_id: songId,
            section_id: s.section_id,
            loop: s.loop ?? false,
          })),
          is_active: true,
          created_at: '2026-08-12T09:00:00Z',
        },
      ],
      programmeActifId: 'p1',
      etapeCouranteId: 'e1',
      etapeEnFileId: null,
    })
  }

  it('ne montre que les étapes programmées, dans leur ordre', () => {
    programmer([{ section_id: 'chorus1' }, { section_id: 'verse1' }])
    render(<PlayScreen />)

    const pastilles = within(screen.getByTestId('section-grid')).getAllByRole('button')
    expect(pastilles.map((p) => p.textContent)).toEqual(['Refrain', 'Couplet 1'])
  })

  it('montre deux pastilles pour une section reprise, et n’en désigne qu’une', () => {
    programmer([{ section_id: 'chorus1' }, { section_id: 'verse1' }, { section_id: 'chorus1' }])
    usePlayerStore.setState({ etapeCouranteId: 'e3' })
    render(<PlayScreen />)

    const pastilles = within(screen.getByTestId('section-grid')).getAllByRole('button')
    expect(pastilles).toHaveLength(3)
    expect(pastilles[0]).not.toHaveAttribute('aria-current')
    expect(pastilles[2]).toHaveAttribute('aria-current', 'true')
  })

  it('annonce l’étape qui bouclera', () => {
    programmer([{ section_id: 'chorus1', loop: true }, { section_id: 'verse1' }])
    render(<PlayScreen />)

    expect(screen.getByLabelText('Étape bouclée')).toBeInTheDocument()
  })

  it('un chant hors programme garde toutes ses sections', () => {
    // Ouvert depuis la bibliothèque alors qu'il n'est pas au programme : le
    // masquer donnerait un écran vide devant l'assemblée, pour un chant
    // parfaitement jouable.
    programmer([{ section_id: 'chorus1' }], 'un-autre-chant')
    usePlayerStore.setState({ etapeCouranteId: null })
    render(<PlayScreen />)

    const pastilles = within(screen.getByTestId('section-grid')).getAllByRole('button')
    expect(pastilles).toHaveLength(CHANT.sections.length)
  })
})

describe('coupures d’urgence', () => {
  it('coupe et rétablit une piste', () => {
    render(<PlayScreen />)
    const batterie = screen.getByLabelText('BATT actif')

    fireEvent.click(batterie)
    expect(usePlayerStore.getState().stems.drums.muted).toBe(true)

    fireEvent.click(screen.getByLabelText('BATT coupé'))
    expect(usePlayerStore.getState().stems.drums.muted).toBe(false)
  })

  it('désactive la pastille d’une piste absente du chant', () => {
    usePlayerStore.setState({ loadedStems: ['drums', 'bass'] })
    render(<PlayScreen />)

    expect(screen.getByLabelText('PIANO actif')).toBeDisabled()
    expect(screen.getByLabelText('BATT actif')).not.toBeDisabled()
  })
})

describe('verrouillage de l’écran', () => {
  it("ne quitte pas l'écran sur un clic simple", () => {
    render(<PlayScreen />)
    fireEvent.click(screen.getByTestId('exit-button'))

    expect(window.location.pathname).toBe('/')
    expect(screen.getByTestId('section-grid')).toBeTruthy()
  })

  it('exige deux secondes de pression pour verrouiller', () => {
    vi.useFakeTimers()
    try {
      render(<PlayScreen />)
      const verrou = screen.getByTestId('lock-button')

      fireEvent.pointerDown(verrou)
      act(() => void vi.advanceTimersByTime(1000))
      fireEvent.pointerUp(verrou)
      act(() => void vi.advanceTimersByTime(3000))
      expect(screen.getByTestId('lock-button')).toHaveAttribute('aria-pressed', 'false')

      fireEvent.pointerDown(verrou)
      act(() => void vi.advanceTimersByTime(2100))
      expect(screen.getByTestId('lock-button')).toHaveAttribute('aria-pressed', 'true')
    } finally {
      vi.useRealTimers()
    }
  })

  it('rend le bouton de sortie inopérant une fois verrouillé', () => {
    vi.useFakeTimers()
    try {
      render(<PlayScreen />)
      fireEvent.pointerDown(screen.getByTestId('lock-button'))
      act(() => void vi.advanceTimersByTime(2100))

      const sortie = screen.getByTestId('exit-button')
      expect(sortie).toBeDisabled()

      // Un clic sur une zone non autorisée ne produit aucun effet : ni sortie,
      // ni changement d'état.
      fireEvent.click(sortie)
      fireEvent.pointerDown(sortie)
      act(() => void vi.advanceTimersByTime(2100))
      expect(screen.getByTestId('section-grid')).toBeTruthy()

      // …mais les commandes de scène, elles, restent vivantes.
      fireEvent.click(screen.getByLabelText('BATT actif'))
      expect(usePlayerStore.getState().stems.drums.muted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('raccourcis clavier', () => {
  it('coupe la piste correspondant au chiffre frappé', () => {
    render(<PlayScreen />)
    fireEvent.keyDown(window, { key: '2' })
    expect(usePlayerStore.getState().stems.drums.muted).toBe(true)
  })

  it('déplace la lecture d’une section avec les flèches', () => {
    render(<PlayScreen />)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(usePlayerStore.getState().activeSectionId).toBe('chorus1')

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(usePlayerStore.getState().activeSectionId).toBe('verse1')
  })

  it('affiche puis masque l’aide avec « ? »', () => {
    render(<PlayScreen />)
    expect(screen.queryByTestId('shortcut-help')).toBeNull()

    fireEvent.keyDown(window, { key: '?' })
    expect(screen.getByTestId('shortcut-help')).toBeTruthy()

    fireEvent.keyDown(window, { key: '?' })
    expect(screen.queryByTestId('shortcut-help')).toBeNull()
  })
})

describe('cibles tactiles', () => {
  it(`déclare au moins ${TOUCH_MIN_PX} px sur chaque commande`, () => {
    render(<PlayScreen />)
    // jsdom ne calcule aucune mise en page : c'est la classe déclarée qu'on
    // vérifie ici. Les dimensions réelles sont mesurées par le test Playwright
    // `tests/ui/play-screen.spec.ts`.
    const trop_petites = cibles().filter(
      (cible) =>
        !new RegExp(`min-h-\\[(${TOUCH_MIN_PX}|[89]\\d|\\d{3,})px\\]`).test(cible.className) ||
        !/min-w-\[(64|1\d\d)px\]/.test(cible.className),
    )
    expect(trop_petites.map((c) => c.getAttribute('aria-label'))).toEqual([])
  })

  it('couvre toutes les commandes annoncées par le lot', () => {
    render(<PlayScreen />)
    const etiquettes = cibles().map((c) => c.getAttribute('aria-label'))
    expect(etiquettes).toEqual(
      expect.arrayContaining([
        'Lecture',
        'Section précédente',
        'Section suivante',
        'Doux',
        'Plein',
        'Boucle',
        'Prière',
        'Chant précédent',
        'Chant suivant',
      ]),
    )
  })
})
