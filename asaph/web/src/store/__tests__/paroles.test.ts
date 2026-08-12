/**
 * Les paroles côté store : ce qui s'enregistre, et ce qui ne s'enregistre pas.
 *
 * Le contrat qui compte est le second. `importLyrics` analyse un fichier et
 * rend une proposition ; il ne touche à rien. C'est ce qui empêche un analyseur
 * de texte libre — donc faillible — d'effacer une saisie faite à la main.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { createRootStore } from '../playerStore'
import { sectionSuivante } from '../songDataSlice'
import type { RootStore } from '../playerStore'
import type { LyricBlock } from '../../types'

const updateLyrics = vi.fn()
const importLyricsApi = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'updateLyrics') return updateLyrics
      if (prop === 'importLyrics') return importLyricsApi
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

function bloc(patch: Partial<LyricBlock> = {}): LyricBlock {
  return {
    id: 'b1',
    label: 'Refrain',
    lines: [{ text: 'Tu es le Dieu qui relève', chords: null, at: null }],
    section_ids: ['s1'],
    suppose: false,
    ...patch,
  }
}

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

beforeEach(() => {
  updateLyrics.mockReset().mockResolvedValue(undefined)
  importLyricsApi.mockReset().mockResolvedValue([])
  store = createRootStore()
  store.setState({ currentSongId: 'song-1' })
})

describe('saveLyrics', () => {
  it('met l’écran à jour avant d’attendre le serveur', () => {
    // Optimiste, comme l'édition des sections : la frappe ne peut pas attendre
    // un aller-retour réseau.
    let resoudre: () => void = () => {}
    updateLyrics.mockReturnValue(new Promise<void>((r) => (resoudre = () => r())))

    void store.getState().saveLyrics([bloc()])

    expect(store.getState().currentSongLyrics).toHaveLength(1)
    resoudre()
  })

  it('envoie l’état complet au serveur', async () => {
    await store.getState().saveLyrics([bloc(), bloc({ id: 'b2' })])
    expect(updateLyrics).toHaveBeenCalledWith('song-1', [
      expect.objectContaining({ id: 'b1' }),
      expect.objectContaining({ id: 'b2' }),
    ])
  })

  it('garde le texte affiché même si le serveur refuse', async () => {
    // Le backend peut être arrêté un samedi soir ; la saisie ne doit pas
    // disparaître de l'écran pour autant.
    updateLyrics.mockRejectedValue(new Error('hors ligne'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await store.getState().saveLyrics([bloc()])

    expect(store.getState().currentSongLyrics).toHaveLength(1)
  })

  it('ne fait rien sans chant courant', async () => {
    store.setState({ currentSongId: null })
    await store.getState().saveLyrics([bloc()])
    expect(updateLyrics).not.toHaveBeenCalled()
  })

  it('une liste vide efface le texte', async () => {
    await store.getState().saveLyrics([bloc()])
    await store.getState().saveLyrics([])
    expect(store.getState().currentSongLyrics).toEqual([])
  })
})

describe('importLyrics', () => {
  it('n’écrit rien dans le store', async () => {
    // Le contrat central : le serveur propose, l'éditeur dispose.
    importLyricsApi.mockResolvedValue([bloc({ label: 'Proposé' })])
    const fichier = new File(['Refrain\nUne ligne'], 'paroles.txt')

    const proposes = await store.getState().importLyrics(fichier)

    expect(proposes).toHaveLength(1)
    expect(store.getState().currentSongLyrics).toEqual([])
  })

  it('rend une liste vide sans chant courant', async () => {
    store.setState({ currentSongId: null })
    const proposes = await store.getState().importLyrics(new File([''], 'x.txt'))
    expect(proposes).toEqual([])
    expect(importLyricsApi).not.toHaveBeenCalled()
  })

  it('laisse remonter l’erreur pour que l’éditeur l’affiche', async () => {
    importLyricsApi.mockRejectedValue(new Error('Format non reconnu'))
    await expect(
      store.getState().importLyrics(new File([''], 'x.mp3')),
    ).rejects.toThrow('Format non reconnu')
  })
})

describe('sectionSuivante', () => {
  const sections = [
    { id: 'a', label: 'Intro', start: 0, end: 10, type: 'intro', color: '' },
    { id: 'b', label: 'Couplet', start: 10, end: 30, type: 'verse', color: '' },
    { id: 'c', label: 'Refrain', start: 30, end: 50, type: 'chorus', color: '' },
  ]

  it('suit l’ordre du temps quand rien n’est armé', () => {
    expect(sectionSuivante(sections, 'a', null)?.id).toBe('b')
  })

  it('obéit au saut armé, même en arrière', () => {
    // C'est tout l'objet d'Asaph : on saute. Annoncer « Refrain » parce qu'il
    // vient après dans le fichier, alors qu'on a armé le retour au couplet,
    // serait un mensonge au moment précis où on se prépare à chanter.
    expect(sectionSuivante(sections, 'c', 'b')?.id).toBe('b')
  })

  it('n’invente pas de suite à la dernière section', () => {
    expect(sectionSuivante(sections, 'c', null)).toBeNull()
  })

  it('ne dit rien quand la section courante est inconnue', () => {
    expect(sectionSuivante(sections, null, null)).toBeNull()
    expect(sectionSuivante(sections, 'fantome', null)).toBeNull()
  })

  it('ignore un saut armé vers une section disparue', () => {
    // `sections/redetect` régénère tous les identifiants : l'armement d'avant
    // ne vise plus rien, et il ne doit surtout pas désigner la mauvaise.
    expect(sectionSuivante(sections, 'a', 'ancien-id')).toBeNull()
  })
})
