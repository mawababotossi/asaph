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

import { BassLine } from '../../../../audio/BassLine'
import { BeatGrid } from '../../../../audio/BeatGrid'
import { Transcription } from '../../../../audio/Transcription'
import { usePlayerStore } from '../../../../store/playerStore'
import { makeBassTranscription, makeBeatGrid, makeDrumsTranscription } from '../../../../test/factories'
import { TranscriptionEditorPanel } from '../TranscriptionEditorPanel'

const seek = vi.fn()
const togglePlay = vi.fn()
const setCustomLoop = vi.fn()
const setLoopMode = vi.fn()
const setDrumSource = vi.fn()
const setComparing = vi.fn()
const setTempoAdjustment = vi.fn()
const auditionDrumPiece = vi.fn()
const auditionBassNote = vi.fn()
const undoTranscriptionEdit = vi.fn()
const redoTranscriptionEdit = vi.fn()
const setDrumHitVelocity = vi.fn()
const setBassNoteVelocity = vi.fn()
const moveBassNote = vi.fn()
const copyBarToBar = vi.fn()

/** 120 BPM en 4/4 sur seize secondes : huit mesures de deux secondes. */
const DUREE = 16

function armer(patch: Partial<ReturnType<typeof usePlayerStore.getState>> = {}): void {
  usePlayerStore.setState({
    editingKind: 'drums',
    drumsWorking: Transcription.fromDrums(makeDrumsTranscription()),
    bassWorking: null,
    editingDirty: false,
    editPast: [],
    editFuture: [],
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
    tempoAdjustment: 1,
    seek,
    togglePlay,
    setCustomLoop,
    setLoopMode,
    setDrumSource,
    setComparing,
    setTempoAdjustment,
    auditionDrumPiece,
    auditionBassNote,
    undoTranscriptionEdit,
    redoTranscriptionEdit,
    setDrumHitVelocity,
    setBassNoteVelocity,
    moveBassNote,
    copyBarToBar,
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
  setTempoAdjustment.mockReset()
  auditionDrumPiece.mockClear()
  auditionBassNote.mockClear()
  undoTranscriptionEdit.mockClear()
  redoTranscriptionEdit.mockClear()
  setDrumHitVelocity.mockClear()
  setBassNoteVelocity.mockClear()
  moveBassNote.mockClear()
  copyBarToBar.mockClear()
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

describe('la vitesse de lecture', () => {
  it('propose trois vitesses, cent pour cent enfoncé par défaut', () => {
    render(<TranscriptionEditorPanel />)

    expect(screen.getByRole('button', { name: '100%' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '75%' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '50%' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('choisir une vitesse passe par le même réglage que le tempo du culte', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: '50%' }))

    expect(setTempoAdjustment).toHaveBeenCalledWith(0.5)
  })

  it('montre la vitesse en cours enfoncée', () => {
    armer({ tempoAdjustment: 0.75 })
    render(<TranscriptionEditorPanel />)

    expect(screen.getByRole('button', { name: '75%' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '100%' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('l’aperçu au clic', () => {
  it('joue la pièce à sa vélocité d’origine en retirant une frappe', () => {
    render(<TranscriptionEditorPanel />)

    // La grosse caisse au tout premier pas : une frappe posée à 104, dans
    // `makeDrumsTranscription`.
    fireEvent.click(casesDeLaGrosseCaisse()[0])

    expect(auditionDrumPiece).toHaveBeenCalledWith('kick', 104)
  })

  it('joue la pièce à la vélocité par défaut en posant une frappe', () => {
    render(<TranscriptionEditorPanel />)

    // Le deuxième pas de la grosse caisse est vide sur ce chant de test.
    fireEvent.click(casesDeLaGrosseCaisse()[1])

    expect(auditionDrumPiece).toHaveBeenCalledWith('kick', 100)
  })

  it('fait de même sur le piano roll de basse', () => {
    armer({
      editingKind: 'bass',
      bassWorking: BassLine.from(makeBassTranscription()),
    })
    render(<TranscriptionEditorPanel />)

    // Mi1, premier pas : une note posée à 100, dans `makeBassTranscription`.
    fireEvent.click(screen.getByRole('button', { name: /^Mi1, mesure 1, pas 1,/ }))
    expect(auditionBassNote).toHaveBeenCalledWith(28, 100)

    // Fa1 n’apparaît jamais dans ce chant : la case est vide.
    fireEvent.click(screen.getByRole('button', { name: /^Fa1, mesure 1, pas 1,/ }))
    expect(auditionBassNote).toHaveBeenCalledWith(29, 100)
  })
})

describe('copier une mesure dans une autre', () => {
  it('n’offre à coller nulle part tant que rien n’est copié', () => {
    render(<TranscriptionEditorPanel />)

    expect(screen.getAllByRole('button', { name: /^Copier la mesure/ })).toHaveLength(4)
    expect(screen.queryByRole('button', { name: /^Coller/ })).not.toBeInTheDocument()
  })

  it('propose de coller partout ailleurs dès qu’une mesure est copiée', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))

    // Les trois autres mesures de la page ; la source, elle, reste marquée.
    expect(screen.getAllByRole('button', { name: /^Coller dans la mesure/ })).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Ne plus copier la mesure 1' })).toBeInTheDocument()
  })

  it('colle avec les bornes des deux mesures, en secondes', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Coller dans la mesure 3' }))

    // Deux secondes par mesure à 120 BPM en 4/4.
    expect(copyBarToBar).toHaveBeenCalledWith([0, 2], [4, 6])
  })

  it('garde le presse-papiers après un collage : cinq mesures, cinq clics', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Coller dans la mesure 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Coller dans la mesure 3' }))

    expect(copyBarToBar).toHaveBeenNthCalledWith(1, [0, 2], [2, 4])
    expect(copyBarToBar).toHaveBeenNthCalledWith(2, [0, 2], [4, 6])
  })

  it('survit au feuilletage — c’est tout l’intérêt de la chose', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Page suivante' }))
    fireEvent.click(screen.getByRole('button', { name: 'Coller dans la mesure 5' }))

    expect(copyBarToBar).toHaveBeenCalledWith([0, 2], [8, 10])
  })

  it('recliquer la mesure copiée annule la copie', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ne plus copier la mesure 1' }))

    expect(screen.queryByRole('button', { name: /^Coller/ })).not.toBeInTheDocument()
  })

  it('vide le presse-papiers en passant à la basse : les instants n’y disent plus la même chose', () => {
    render(<TranscriptionEditorPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Copier la mesure 1' }))

    act(() => armer({ editingKind: 'bass', bassWorking: BassLine.from(makeBassTranscription()) }))

    expect(screen.queryByRole('button', { name: /^Coller/ })).not.toBeInTheDocument()
  })
})

describe('doser une nuance à la molette', () => {
  /** La case de la grosse caisse frappée à 104 dans `makeDrumsTranscription`. */
  function premiereFrappe(): HTMLElement {
    return casesDeLaGrosseCaisse()[0]
  }

  it('monte la force d’un cran, et la fait entendre aussitôt', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(premiereFrappe(), { deltaY: -1 })

    expect(setDrumHitVelocity).toHaveBeenCalledWith(
      expect.objectContaining({ piece: 'kick', velocity: 104 }),
      109,
    )
    expect(auditionDrumPiece).toHaveBeenCalledWith('kick', 109)
  })

  it('la descend dans l’autre sens', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(premiereFrappe(), { deltaY: 1 })

    expect(setDrumHitVelocity).toHaveBeenCalledWith(expect.anything(), 99)
  })

  it('ne dépasse pas la force maximale', () => {
    armer({
      drumsWorking: Transcription.fromDrums(
        makeDrumsTranscription({ data: { pieces: ['kick'], hits: [[0, 0, 125]] } }),
      ),
    })
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(premiereFrappe(), { deltaY: -1 })

    expect(setDrumHitVelocity).toHaveBeenCalledWith(expect.anything(), 127)
  })

  it('n’a rien à doser sur une case vide', () => {
    render(<TranscriptionEditorPanel />)

    // Le deuxième pas de la grosse caisse : rien n'y est frappé.
    fireEvent.wheel(casesDeLaGrosseCaisse()[1], { deltaY: -1 })

    expect(setDrumHitVelocity).not.toHaveBeenCalled()
    expect(auditionDrumPiece).not.toHaveBeenCalled()
  })

  it('dose aussi une note de basse', () => {
    armer({ editingKind: 'bass', bassWorking: BassLine.from(makeBassTranscription()) })
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(screen.getByRole('button', { name: /^Mi1, mesure 1, pas 1,/ }), { deltaY: -1 })

    expect(setBassNoteVelocity).toHaveBeenCalledWith(
      expect.objectContaining({ midi: 28, velocity: 100 }),
      105,
    )
    expect(auditionBassNote).toHaveBeenCalledWith(28, 105)
  })
})

describe('rattraper une octave de basse', () => {
  beforeEach(() => {
    armer({ editingKind: 'bass', bassWorking: BassLine.from(makeBassTranscription()) })
  })

  function miGrave(): HTMLElement {
    return screen.getByRole('button', { name: /^Mi1, mesure 1, pas 1,/ })
  }

  it('monte la note d’une octave à la molette, Alt enfoncé — sans la déplacer', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(miGrave(), { deltaY: -1, altKey: true })

    const [note, instant, hauteur] = moveBassNote.mock.calls[0]
    expect(hauteur).toBe(40)
    expect(instant).toBe(note.time)
    expect(auditionBassNote).toHaveBeenCalledWith(40, 100)
  })

  it('la descend d’une octave dans l’autre sens', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(miGrave(), { deltaY: 1, altKey: true })

    expect(moveBassNote.mock.calls[0][2]).toBe(16)
  })

  it('offre le même geste au clavier, seul chemin sans souris', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.keyDown(miGrave(), { key: 'PageUp' })

    expect(moveBassNote.mock.calls[0][2]).toBe(40)
  })

  it('ne transpose pas une case vide', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.wheel(screen.getByRole('button', { name: /^Fa1, mesure 1, pas 1,/ }), {
      deltaY: -1,
      altKey: true,
    })

    expect(moveBassNote).not.toHaveBeenCalled()
  })
})

describe('annuler et rétablir', () => {
  /** Un instantané quelconque : le panneau ne lit que la longueur des piles. */
  const instantane = Transcription.fromDrums(makeDrumsTranscription())!

  it('n’offre rien à annuler sur une correction qu’on vient d’ouvrir', () => {
    render(<TranscriptionEditorPanel />)

    expect(screen.getByRole('button', { name: 'Annuler la dernière modification' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Rétablir' })).toBeDisabled()
  })

  it('annule au clic dès qu’il y a un geste derrière soi', () => {
    armer({ editPast: [instantane] })
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Annuler la dernière modification' }))

    expect(undoTranscriptionEdit).toHaveBeenCalledTimes(1)
  })

  it('rétablit au clic dès qu’il y a un geste devant soi', () => {
    armer({ editFuture: [instantane] })
    render(<TranscriptionEditorPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Rétablir' }))

    expect(redoTranscriptionEdit).toHaveBeenCalledTimes(1)
  })

  it('répond à Ctrl+Z et à Ctrl+Maj+Z', () => {
    render(<TranscriptionEditorPanel />)

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(undoTranscriptionEdit).toHaveBeenCalledTimes(1)
    expect(redoTranscriptionEdit).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(redoTranscriptionEdit).toHaveBeenCalledTimes(1)
  })

  it('laisse son propre historique à une zone de saisie', () => {
    render(<TranscriptionEditorPanel />)

    // Le sélecteur d'étendue est le seul champ du panneau ; c'est aussi le seul
    // endroit où Ctrl+Z veut dire autre chose que « défaire ma correction ».
    fireEvent.keyDown(screen.getByLabelText('Étendue à corriger'), { key: 'z', ctrlKey: true })

    expect(undoTranscriptionEdit).not.toHaveBeenCalled()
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

/**
 * Le liseré de doute : les cases dont la détection n'était pas sûre.
 *
 * L'intérêt de tout le chantier tient dans ces tests : l'œil doit aller droit
 * aux endroits où la machine hésitait, au lieu de balayer tout le chant. On
 * vérifie donc que le doute se voit (classe et nom accessible), qu'il se
 * compte dans la légende — sur la transcription entière, pas la page — et
 * qu'il ne s'invente pas sur les transcriptions qui n'en portent pas.
 */
describe('le liseré de doute', () => {
  /** Une grosse caisse sûre à 0 s, une douteuse à 2 s (mesure 2). */
  function batterieAvecDoute(): Transcription {
    return Transcription.fromDrums(
      makeDrumsTranscription({
        data: { pieces: ['kick'], hits: [[0, 0, 100], [2, 0, 60, 0.2]] },
      }),
    )!
  }

  it('marque la case douteuse, en pointillés et dans son nom accessible', () => {
    armer({ drumsWorking: batterieAvecDoute() })
    render(<TranscriptionEditorPanel />)

    const douteuse = screen.getByRole('button', { name: /détection incertaine/ })
    expect(douteuse.className).toContain('border-dashed')
    expect(douteuse).toHaveAccessibleName(/Grosse caisse, mesure 2/)
  })

  it('ne marque pas la frappe dont la détection était sûre', () => {
    armer({ drumsWorking: batterieAvecDoute() })
    render(<TranscriptionEditorPanel />)

    const sure = casesDeLaGrosseCaisse()[0]
    expect(sure).toHaveAttribute('aria-pressed', 'true')
    expect(sure.className).not.toContain('border-dashed')
  })

  it('annonce le compte des doutes sur la transcription entière, pas la page', () => {
    // La seconde frappe douteuse est à 9 s : page suivante. La légende doit la
    // compter quand même — elle dit s'il reste des endroits à écouter plus loin.
    armer({
      drumsWorking: Transcription.fromDrums(
        makeDrumsTranscription({
          data: { pieces: ['kick'], hits: [[0, 0, 100], [2, 0, 60, 0.2], [9, 0, 50, 0.1]] },
        }),
      ),
    })
    render(<TranscriptionEditorPanel />)

    expect(screen.getByText(/2 cases en pointillés/)).toBeInTheDocument()
  })

  it('ne dit rien du tout sur une transcription sans confiance par frappe', () => {
    // Ancienne détection, correction manuelle : aucun doute à montrer,
    // donc pas de légende — le silence est l'état normal, pas une anomalie.
    render(<TranscriptionEditorPanel />)

    expect(screen.queryByText(/pointillés/)).not.toBeInTheDocument()
  })

  it('marque aussi les notes de basse douteuses', () => {
    armer({
      editingKind: 'bass',
      bassWorking: BassLine.from(
        makeBassTranscription({
          data: { notes: [[0, 0.45, 28, 100], [1, 0.45, 31, 40, 0.15]] },
        }),
      ),
    })
    render(<TranscriptionEditorPanel />)

    const douteuse = screen.getByRole('button', { name: /détection incertaine/ })
    expect(douteuse.className).toContain('border-dashed')
    expect(screen.getByText(/1 case en pointillés/)).toBeInTheDocument()
  })
})
