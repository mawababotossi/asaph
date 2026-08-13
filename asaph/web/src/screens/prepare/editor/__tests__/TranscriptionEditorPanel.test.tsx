/**
 * L'éditeur de correction, vu comme un outil d'écoute.
 *
 * Ce qui est vérifié ici tient en une phrase : **on corrige ce qu'on entend, et
 * on voit tout ce qu'on entend**. La page montre plusieurs mesures parce qu'une
 * frappe déplacée se juge contre celles qui l'entourent ; l'écoute et la boucle
 * portent sur la page entière ; et la page tourne avec la lecture, sans jamais
 * rappeler à elle celui qui feuillette pendant que ça joue.
 *
 * La grille elle-même — quelles cases sont pleines, ce qu'un clic y fait — se
 * teste ailleurs : ici on ne compte les cases que pour vérifier combien de
 * mesures sont à l'écran.
 */

import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BeatGrid } from '../../../../audio/BeatGrid'
import { Transcription } from '../../../../audio/Transcription'
import { usePlayerStore } from '../../../../store/playerStore'
import { makeBeatGrid, makeDrumsTranscription } from '../../../../test/factories'
import { TranscriptionEditorPanel } from '../TranscriptionEditorPanel'

const seek = vi.fn()
const togglePlay = vi.fn()
const setCustomLoop = vi.fn()
const setLoopMode = vi.fn()
const setDrumSource = vi.fn()
const setComparing = vi.fn()

/** 120 BPM en 4/4 sur seize secondes : huit mesures de deux secondes. */
const DUREE = 16

function armer(patch: Partial<ReturnType<typeof usePlayerStore.getState>> = {}): void {
  usePlayerStore.setState({
    editingKind: 'drums',
    drumsWorking: Transcription.fromDrums(makeDrumsTranscription()),
    bassWorking: null,
    editingDirty: false,
    savingEdit: false,
    drumSource: 'audio',
    kitLoading: false,
    comparing: false,
    currentSongSections: [],
    beatGrid: BeatGrid.from(makeBeatGrid()),
    duration: DUREE,
    currentTime: 0,
    isPlaying: false,
    loopMode: 'off',
    seek,
    togglePlay,
    setCustomLoop,
    setLoopMode,
    setDrumSource,
    setComparing,
    ...patch,
  })
}

/** Les numéros de mesure affichés au-dessus de la grille, dans l'ordre. */
function mesuresAffichees(): string[] {
  return screen.getAllByText(/^Mesure \d+$/).map((n) => n.textContent ?? '')
}

/** Les cases d'une ligne de la grille — une par pas, toutes mesures confondues. */
function casesDeLaGrosseCaisse(): HTMLElement[] {
  return screen.getAllByRole('button', { name: /^Grosse caisse, mesure / })
}

beforeEach(() => {
  seek.mockClear()
  togglePlay.mockClear()
  setCustomLoop.mockClear()
  setLoopMode.mockClear()
  setDrumSource.mockReset().mockResolvedValue(undefined)
  setComparing.mockReset().mockResolvedValue(undefined)
  armer()
})

describe('la page de mesures', () => {
  it('en montre quatre d’un coup, seize pas chacune', () => {
    render(<TranscriptionEditorPanel />)

    expect(mesuresAffichees()).toEqual(['Mesure 1', 'Mesure 2', 'Mesure 3', 'Mesure 4'])
    expect(casesDeLaGrosseCaisse()).toHaveLength(64)
  })

  it('tourne d’une page entière, et non d’une mesure', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))

    expect(mesuresAffichees()).toEqual(['Mesure 5', 'Mesure 6', 'Mesure 7', 'Mesure 8'])
    expect(screen.getByText('Mesures 5–8 / 8')).toBeInTheDocument()
  })

  it('se resserre sur une seule mesure sans quitter l’endroit du chant', () => {
    render(<TranscriptionEditorPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))

    fireEvent.click(screen.getByRole('button', { name: '1 mesure à l’écran' }))

    expect(mesuresAffichees()).toEqual(['Mesure 5'])
    expect(casesDeLaGrosseCaisse()).toHaveLength(16)
  })

  it('n’a rien à tourner en deçà de la première page', () => {
    render(<TranscriptionEditorPanel />)

    expect(screen.getByRole('button', { name: 'Page précédente' })).toBeDisabled()
  })
})

describe('écouter ce qu’on corrige', () => {
  it('part du début de la page, et non de la mesure du milieu', () => {
    render(<TranscriptionEditorPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))

    fireEvent.click(screen.getByRole('button', { name: 'Écouter' }))

    expect(seek).toHaveBeenCalledWith(8)
    expect(togglePlay).toHaveBeenCalled()
  })

  it('boucle la page entière, et déplace la boucle avec la navigation', () => {
    // Boucler une mesure de deux secondes donne un bégaiement ; quatre mesures
    // laissent le temps d'entendre ce qui cloche.
    armer({ loopMode: 'custom' })
    render(<TranscriptionEditorPanel />)

    expect(setCustomLoop).toHaveBeenLastCalledWith(0, 8)

    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))

    expect(setCustomLoop).toHaveBeenLastCalledWith(8, 16)
  })

  it('bascule sur la correction sans qu’il faille fermer l’éditeur', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Correction' }))

    expect(setDrumSource).toHaveBeenCalledWith('kit')
    expect(setComparing).toHaveBeenCalledWith(false)
  })

  it('l’écoute comparée est à un clic : c’est elle qui nomme les ratés', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Écoute comparée' }))

    expect(setComparing).toHaveBeenCalledWith(true)
  })

  it('revenir à l’original quitte aussi l’écoute comparée', () => {
    armer({ comparing: true, drumSource: 'kit' })
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Original' }))

    expect(setComparing).toHaveBeenCalledWith(false)
    expect(setDrumSource).toHaveBeenCalledWith('audio')
  })
})

describe('la page suit la lecture', () => {
  it('tourne quand la lecture entre dans la page suivante', () => {
    armer({ isPlaying: true })
    render(<TranscriptionEditorPanel />)

    act(() => usePlayerStore.setState({ currentTime: 8.1 }))

    expect(mesuresAffichees()).toEqual(['Mesure 5', 'Mesure 6', 'Mesure 7', 'Mesure 8'])
  })

  it('ne rappelle pas à elle celui qui feuillette pendant que ça joue', () => {
    armer({ isPlaying: true, currentTime: 1 })
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))
    act(() => usePlayerStore.setState({ currentTime: 1.5 }))

    expect(mesuresAffichees()).toEqual(['Mesure 5', 'Mesure 6', 'Mesure 7', 'Mesure 8'])
  })
})
