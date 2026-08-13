/**
 * Le ruban des accords détectés.
 *
 * En lecture seule : il montre la forme harmonique d'un chant, il ne prétend
 * pas la corriger — la détection ne vise que 70-80 % de justesse, ce qu'un
 * éditeur laisserait croire acquis.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { ChordRibbon } from '../ChordRibbon'

/** Une grille de quatre accords sur quatre-vingts secondes. */
const GRILLE: [number, number, string][] = [
  [0, 20, 'C'],
  [20, 40, 'Am'],
  [40, 60, 'F'],
  [60, 80, 'G'],
]

const seek = vi.fn()
const redetectChords = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  seek.mockClear()
  redetectChords.mockClear()
  usePlayerStore.setState({
    chords: GRILLE,
    duration: 80,
    currentTime: 0,
    seek,
    currentSongId: 'song-1',
    transcriptions: [{ kind: 'chords', confidence: null, source: 'auto' }],
    detectingChords: false,
    chordsError: null,
    redetectChords,
  })
})

describe('le ruban des accords', () => {
  it('affiche chaque accord de la grille', () => {
    render(<ChordRibbon />)

    const accords = screen.getAllByRole('button', { name: /^Accord / })
    expect(accords.map((b) => b.textContent)).toEqual(['C', 'Am', 'F', 'G'])
  })

  it('place chaque accord à sa place dans le chant', () => {
    render(<ChordRibbon />)

    // Le ruban partage l'échelle de la timeline juste au-dessus : un accord se
    // lit sous la section qui le surplombe, ce qui n'est vrai qu'à cette
    // condition.
    const [, deuxieme] = screen.getAllByRole('button', { name: /^Accord / })
    expect(deuxieme.style.left).toBe('25%')
    expect(deuxieme.style.width).toBe('25%')
  })

  it('signale l’accord en cours et lui seul', () => {
    usePlayerStore.setState({ currentTime: 45 })
    render(<ChordRibbon />)

    const enCours = screen
      .getAllByRole('button', { name: /^Accord / })
      .filter((b) => b.className.includes('d946ef'))

    expect(enCours).toHaveLength(1)
    expect(enCours[0].textContent).toBe('F')
  })

  it('emmène le transport au début de l’accord cliqué', () => {
    render(<ChordRibbon />)

    fireEvent.click(screen.getByRole('button', { name: 'Accord G' }))

    expect(seek).toHaveBeenCalledWith(60)
  })

  it('le dit quand le chant n’a pas d’accords, sans en inventer', () => {
    // Le cas de toute la bibliothèque importée avant ce lot.
    usePlayerStore.setState({ chords: null })
    render(<ChordRibbon />)

    expect(screen.getByText('Aucun accord détecté')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Accord / })).toBeNull()
  })

  it('n’affiche aucun accord tant que la durée du chant est inconnue', () => {
    // Sans durée, tous les accords se rangeraient à gauche sur une largeur
    // infinie — mieux vaut n'en montrer aucun.
    usePlayerStore.setState({ duration: 0 })
    render(<ChordRibbon />)

    expect(screen.queryByRole('button', { name: /^Accord / })).toBeNull()
  })

  it('s’efface avec le chant', () => {
    usePlayerStore.setState({ currentSongId: null })
    const { container } = render(<ChordRibbon />)

    expect(container).toBeEmptyDOMElement()
  })

  it('tait le nom d’un accord trop court pour le porter', () => {
    usePlayerStore.setState({ chords: [[0, 1, 'C'], [1, 80, 'G']], duration: 80 })
    render(<ChordRibbon />)

    const [court, long] = screen.getAllByRole('button', { name: /^Accord / })
    expect(court.textContent).toBe('')
    expect(long.textContent).toBe('G')
    // Le nom disparaît, l'accord reste lisible au survol et à la voix.
    expect(court).toHaveAttribute('aria-label', 'Accord C')
  })
})

/**
 * Le bouton de détection : ce qui rattrape la bibliothèque importée avant que
 * la détection n'existe. Il relit les stems déjà sur le disque — ni réimport ni
 * reséparation — et reste offert même quand le chant a déjà sa grille.
 */
describe('le bouton de détection', () => {
  it('lance la détection sur un chant qui n’a pas d’accords', () => {
    usePlayerStore.setState({ chords: null })
    render(<ChordRibbon />)

    fireEvent.click(screen.getByRole('button', { name: 'Détecter les accords' }))

    expect(redetectChords).toHaveBeenCalled()
  })

  it('reste offert quand le chant a déjà sa grille', () => {
    render(<ChordRibbon />)

    fireEvent.click(screen.getByRole('button', { name: 'Détecter les accords' }))

    expect(redetectChords).toHaveBeenCalled()
  })

  it('ne relance pas pendant qu’une détection tourne', () => {
    usePlayerStore.setState({ detectingChords: true })
    render(<ChordRibbon />)

    expect(screen.getByRole('button', { name: 'Détecter les accords' })).toBeDisabled()
  })

  it('prévient avant d’écraser une grille corrigée à la main', () => {
    usePlayerStore.setState({
      transcriptions: [{ kind: 'chords', confidence: null, source: 'manual' }],
    })
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ChordRibbon />)

    fireEvent.click(screen.getByRole('button', { name: 'Détecter les accords' }))

    expect(confirmer).toHaveBeenCalled()
    expect(redetectChords).not.toHaveBeenCalled()
    confirmer.mockRestore()
  })

  it('ne prévient pas pour une grille détectée automatiquement', () => {
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ChordRibbon />)

    fireEvent.click(screen.getByRole('button', { name: 'Détecter les accords' }))

    expect(confirmer).not.toHaveBeenCalled()
    expect(redetectChords).toHaveBeenCalled()
    confirmer.mockRestore()
  })

  it('affiche l’échec du serveur tel qu’il l’a dit', () => {
    // Le message dit ce qui manque — grille rythmique, stems harmoniques,
    // moteur de séparation. Le reformuler le rendrait plus vague.
    usePlayerStore.setState({
      chords: null,
      chordsError: 'Aucune grille rythmique pour ce chant',
    })
    render(<ChordRibbon />)

    expect(screen.getByText('Aucune grille rythmique pour ce chant')).toBeInTheDocument()
  })
})
