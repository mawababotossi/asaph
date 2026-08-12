/**
 * L'amorce dans le décompte de section.
 *
 * Le décompte est l'endroit où l'information arrive juste à temps : trois
 * secondes avant d'attaquer. Ce qui est vérifié ici, c'est qu'elle n'arrive
 * qu'à cette condition — pas sur un repère manuel, pas quand le réglage dit
 * « ne rien afficher », et jamais en s'ajoutant au libellé qu'elle remplace.
 */

import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { usePlayerStore } from '../../../store/playerStore'
import { DEFAULT_SETTINGS } from '../../../store/settingsSlice'
import { makeSong } from '../../../test/factories'
import type { LyricBlock, LyricsDisplay } from '../../../types'
import { CueNotification } from '../CueNotification'

const CHANT = makeSong()

const PAROLES: LyricBlock[] = [
  {
    id: 'couplet',
    label: 'Couplet 1',
    lines: [
      { text: 'Quand je vois ta main sur ma vie', chords: null, at: null },
      { text: '', chords: null, at: null },
      { text: 'Je n’ai plus peur du lendemain', chords: null, at: null },
      { text: 'Et je marche en confiance', chords: null, at: null },
    ],
    section_ids: ['verse1'],
    suppose: false,
  },
]

function armer(mode: LyricsDisplay, lyrics: LyricBlock[]): void {
  usePlayerStore.setState({
    currentSongSections: CHANT.sections,
    currentSongCues: [],
    currentSongLyrics: lyrics,
    cuesEnabled: true,
    activeCueId: null,
    upcomingSectionId: 'verse1',
    currentTime: 9,
    settings: { ...DEFAULT_SETTINGS, lyrics_display: mode },
  })
}

beforeEach(() => {
  armer('amorces', PAROLES)
})

describe('décompte de section', () => {
  it('annonce les secondes restantes et l’amorce de ce qui va se chanter', () => {
    render(<CueNotification />)

    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByTestId('cue-lyrics')).toHaveTextContent('Quand je vois ta main sur ma vie')
  })

  it('s’en tient aux deux premières lignes utiles', () => {
    render(<CueNotification />)
    const amorce = screen.getByTestId('cue-lyrics')

    // La ligne vide ne compte pas, la quatrième ligne ne tient pas dans la
    // pastille : on ne garde que de quoi lire d'un coup d'œil.
    expect(amorce.children).toHaveLength(2)
    expect(amorce).toHaveTextContent('Je n’ai plus peur du lendemain')
    expect(amorce).not.toHaveTextContent('Et je marche en confiance')
  })

  it('remplace le libellé « Section » plutôt que de s’y ajouter', () => {
    render(<CueNotification />)
    expect(screen.queryByText('Section')).toBeNull()
    // Le nom de la section reste, lui : c'est là qu'on va.
    expect(screen.getByText('Couplet 1')).toBeInTheDocument()
  })

  it('retombe sur le décompte d’avant quand la section n’a pas de texte', () => {
    armer('amorces', [])
    render(<CueNotification />)

    expect(screen.queryByTestId('cue-lyrics')).toBeNull()
    expect(screen.getByText('Section')).toBeInTheDocument()
  })

  it('respecte « ne rien afficher »', () => {
    armer('aucune', PAROLES)
    render(<CueNotification />)

    expect(screen.queryByTestId('cue-lyrics')).toBeNull()
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('ne dit rien du tout quand les repères sont coupés', () => {
    usePlayerStore.setState({ cuesEnabled: false })
    const { container } = render(<CueNotification />)

    expect(container).toBeEmptyDOMElement()
  })
})

describe('décompte de repère manuel', () => {
  it('reste ce qu’il était — aucune amorce ne s’y invite', () => {
    // Un repère manuel n'est pas rattaché à une section : rien ne dit quel
    // texte serait le bon, et deviner ici afficherait le mauvais couplet.
    usePlayerStore.setState({
      currentSongCues: [
        {
          id: 'cue-1',
          timestamp: 12,
          type: 'dynamic_change',
          message: 'Baisse le clavier',
          countdown_seconds: 5,
          visual_color: '#d946ef',
        },
      ],
      activeCueId: 'cue-1',
    })

    render(<CueNotification />)

    expect(screen.queryByTestId('cue-lyrics')).toBeNull()
    expect(screen.getByText('Baisse le clavier')).toBeInTheDocument()
  })
})
