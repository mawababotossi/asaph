/**
 * Le bouton « Réessayer » de la bibliothèque.
 *
 * Ce qu'il protège tient en une phrase : le sélecteur de fichiers doit s'ouvrir
 * dans le clic lui-même. Un navigateur n'ouvre un sélecteur que sous
 * « activation transitoire » — elle naît du geste et expire au bout de cinq
 * secondes. La version précédente supprimait le chant d'abord (un DELETE qui
 * efface les stems du disque, puis un rechargement complet de la bibliothèque) ;
 * passé ce délai, le sélecteur ne s'ouvrait plus du tout, sans lever la moindre
 * erreur. Le bouton paraissait mort — d'autant plus sûrement que les stems
 * étaient lourds, c'est-à-dire précisément dans le cas où l'on réessaye.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../../api/client'
import { usePlayerStore } from '../../../store/playerStore'
import { makeSong } from '../../../test/factories'
import { Library } from '../Library'

const CHANT_EN_ECHEC = makeSong({
  id: 'song-err',
  title: 'Chant Cassé',
  status: 'error',
  stems: [],
})

/** L'entrée fichier cachée que « Réessayer » doit déclencher. */
function entreeFichier(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    'input[type="file"][accept="audio/*,video/*"][multiple]',
  )
  if (!input) throw new Error("entrée fichier d'import introuvable")
  return input
}

/** Monte la bibliothèque et sélectionne le chant en échec. */
function afficherLeChantEnEchec(): void {
  render(<Library />)
  fireEvent.click(screen.getByText('Chant Cassé'))
}

beforeEach(() => {
  // Le flux d'évènements de la file n'existe pas sous jsdom ; la bibliothèque
  // l'ouvre au montage et n'a pas besoin qu'il réponde pour ce qui est testé.
  vi.stubGlobal(
    'EventSource',
    class {
      close = vi.fn()
      addEventListener = vi.fn()
      removeEventListener = vi.fn()
    },
  )

  usePlayerStore.setState({
    songs: [CHANT_EN_ECHEC],
    activeJobs: {},
    engine: {
      separation: true,
      separation_location: 'inprocess',
      missing_modules: [],
      engine_dir: '',
      ffmpeg: true,
      installing: false,
      can_install: false,
    },
  } as Partial<ReturnType<typeof usePlayerStore.getState>> as never)

  vi.spyOn(api, 'getSongs').mockResolvedValue([CHANT_EN_ECHEC])
  vi.spyOn(api, 'getJobs').mockResolvedValue([])
  vi.spyOn(api, 'deleteSong').mockResolvedValue(undefined)
  vi.spyOn(api, 'importSong').mockResolvedValue({
    job_id: 'job-1',
    song_id: 'song-2',
    duplicate: false,
  } as never)
})

describe('bouton Réessayer', () => {
  it("ouvre le sélecteur de fichiers dans le clic, sans rien attendre", () => {
    afficherLeChantEnEchec()
    const ouvrir = vi.spyOn(entreeFichier(), 'click').mockImplementation(() => {})

    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }))

    // Aucun `await` ici : c'est tout l'enjeu. Le sélecteur doit être demandé
    // dans le même tour que le clic, tant que dure l'activation transitoire.
    expect(ouvrir).toHaveBeenCalledTimes(1)
    // Et la suppression, elle, n'a surtout pas encore eu lieu : elle attend
    // qu'un fichier soit réellement choisi.
    expect(api.deleteSong).not.toHaveBeenCalled()
  })

  it("remplace le chant en échec une fois le fichier choisi", async () => {
    afficherLeChantEnEchec()
    const input = entreeFichier()
    vi.spyOn(input, 'click').mockImplementation(() => {})

    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }))
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'chant.mp3', { type: 'audio/mpeg' })] },
    })

    await waitFor(() => expect(api.deleteSong).toHaveBeenCalledWith('song-err'))
    await waitFor(() => expect(api.importSong).toHaveBeenCalled())

    // L'ordre compte : tant que l'ancien chant est là, le serveur reconnaîtrait
    // un doublon et refuserait le nouvel import.
    const suppression = vi.mocked(api.deleteSong).mock.invocationCallOrder[0]
    const envoi = vi.mocked(api.importSong).mock.invocationCallOrder[0]
    expect(suppression).toBeLessThan(envoi)
  })

  it("ne supprime rien si le sélecteur est refermé sans choisir", async () => {
    afficherLeChantEnEchec()
    const input = entreeFichier()
    vi.spyOn(input, 'click').mockImplementation(() => {})

    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }))
    // `cancel` remonte, comme le fait le navigateur en refermant le sélecteur.
    fireEvent(input, new Event('cancel', { bubbles: true }))

    // Un import lancé plus tard, lui, ne doit pas hériter du réessai abandonné.
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'autre.mp3', { type: 'audio/mpeg' })] },
    })

    await waitFor(() => expect(api.importSong).toHaveBeenCalled())
    expect(api.deleteSong).not.toHaveBeenCalled()
  })
})
