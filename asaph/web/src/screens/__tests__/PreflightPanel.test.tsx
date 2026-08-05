/**
 * Le pré-vol et la porte de reprise, montés pour de vrai.
 *
 * Ce que ces tests vérifient n'est pas l'agencement des pixels mais deux
 * promesses : le pré-vol dit ce qui ne va pas *et* ce qu'il faut faire, et la
 * reprise après crash propose au lieu d'imposer. Le reste — couleurs,
 * espacements — n'a pas à être figé dans une assertion.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RepriseGate } from '../../components/RepriseGate'
import { usePlayerStore } from '../../store/playerStore'
import {
  CLE_SESSION,
  VERSION_SESSION,
  enregistrerLaSession,
  lireLaSession,
} from '../../store/persistence'
import { makeSong } from '../../test/factories'
import { PreflightPanel } from '../prepare/PreflightPanel'

const getPreflight = vi.fn()
const naviguerVers = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(cible, prop: string) {
      if (prop === 'getPreflight') return getPreflight
      if (!(prop in cible)) cible[prop] = vi.fn().mockResolvedValue(undefined)
      return cible[prop]
    },
  }),
  rejouerAuRetourDuReseau: () => () => {},
}))

vi.mock('wouter', () => ({
  useLocation: () => ['/', naviguerVers],
}))

const CHANT = makeSong({ id: 'song-1', title: '10 000 Reasons' })

function reponse(manquants: string[] = []) {
  return {
    version: '0.3.0',
    disque: { libre: 50 * 1024 ** 3, total: 500 * 1024 ** 3, chemin: '/data' },
    chants: [
      {
        id: CHANT.id,
        titre: CHANT.title,
        statut: 'ready',
        stems: CHANT.stems,
        manquants,
      },
    ],
  }
}

beforeEach(() => {
  getPreflight.mockReset().mockResolvedValue(reponse())
  naviguerVers.mockReset()
  localStorage.clear()
  usePlayerStore.setState({
    songs: [CHANT],
    prevol: [],
    prevolEnCours: false,
    preloadProgress: null,
    testSonResultat: null,
    sonEntendu: null,
    currentSongId: null,
  })
  vi.spyOn(usePlayerStore.getState().audioEngine, 'cacheCoverage').mockResolvedValue({
    presents: 6,
    total: 6,
  })
})

// ---------------------------------------------------------------------------
// Panneau de pré-vol
// ---------------------------------------------------------------------------

describe('PreflightPanel', () => {
  it('mesure de lui-même à l’ouverture', async () => {
    render(<PreflightPanel onClose={() => {}} />)

    await waitFor(() => expect(getPreflight).toHaveBeenCalled())
    expect(await screen.findByText('Chants prêts')).toBeInTheDocument()
  })

  it('affiche les huit vérifications', async () => {
    render(<PreflightPanel onClose={() => {}} />)

    await screen.findByText('Chants prêts')
    for (const libelle of [
      'Chants prêts',
      'Fichiers sur le disque',
      'Chants en cache local',
      'Sortie audio',
      'Test de son',
      'Espace disque',
      'Batterie',
      'Télécommande',
    ]) {
      expect(screen.getByText(libelle)).toBeInTheDocument()
    }
  })

  it('nomme le chant amputé et ce qu’il faut en faire', async () => {
    // Le critère d'acceptation du lot, vu depuis l'interface.
    getPreflight.mockResolvedValue(reponse(['bass']))
    render(<PreflightPanel onClose={() => {}} />)

    expect(await screen.findByText(/10 000 Reasons \(bass\)/)).toBeInTheDocument()
    expect(screen.getByText(/Réimportez ces chants/)).toBeInTheDocument()
  })

  it('propose de précharger quand le cache est incomplet', async () => {
    vi.spyOn(usePlayerStore.getState().audioEngine, 'cacheCoverage').mockResolvedValue({
      presents: 2,
      total: 6,
    })
    const prefetch = vi
      .spyOn(usePlayerStore.getState().audioEngine, 'prefetch')
      .mockResolvedValue({ fetched: 4, cached: 2, failed: 0, evicted: [] })
    render(<PreflightPanel onClose={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: /Tout précharger/ }))

    expect(prefetch).toHaveBeenCalledOnce()
  })

  it('laisse toujours partir sur scène, même au rouge', async () => {
    // À 10 h 25 c'est l'humain qui décide : un logiciel qui refuse de démarrer
    // est pire que le problème qu'il croit prévenir.
    getPreflight.mockResolvedValue(reponse(['bass']))
    const lancer = vi.fn()
    render(<PreflightPanel onClose={() => {}} onLancer={lancer} />)

    fireEvent.click(await screen.findByRole('button', { name: /Lancer quand même/ }))

    expect(lancer).toHaveBeenCalledOnce()
  })

  it('n’offre pas de bouton de lancement quand il est ouvert à la main', async () => {
    render(<PreflightPanel onClose={() => {}} />)

    await screen.findByText('Chants prêts')
    expect(screen.queryByRole('button', { name: /Lancer/ })).not.toBeInTheDocument()
  })

  it('se ferme sur Échap', async () => {
    const fermer = vi.fn()
    render(<PreflightPanel onClose={fermer} />)

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(fermer).toHaveBeenCalled()
  })

  it('propose de tester le son, puis demande si on l’a entendu', async () => {
    render(<PreflightPanel onClose={() => {}} />)
    await screen.findByText('Test de son')

    expect(screen.getByRole('button', { name: /Tester le son/ })).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Niveau de sortie' })).toBeInTheDocument()

    usePlayerStore.setState({ testSonResultat: { maxDb: -12, duSignal: true } })

    expect(await screen.findByText(/entendu dans la salle/)).toBeInTheDocument()
  })

  it('tire la conclusion de la réponse humaine', async () => {
    render(<PreflightPanel onClose={() => {}} />)
    await screen.findByText('Test de son')
    usePlayerStore.setState({ testSonResultat: { maxDb: -12, duSignal: true } })

    fireEvent.click(await screen.findByRole('button', { name: 'Non' }))

    expect(await screen.findByText(/la panne est en aval/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Porte de reprise
// ---------------------------------------------------------------------------

describe('RepriseGate', () => {
  const enfant = <div>écran normal</div>

  it('laisse passer quand rien n’a été enregistré', () => {
    render(<RepriseGate>{enfant}</RepriseGate>)

    expect(screen.getByText('écran normal')).toBeInTheDocument()
  })

  it('propose de reprendre le chant et sa position', () => {
    enregistrerLaSession({
      v: VERSION_SESSION,
      horodatage: Date.now() - 120_000,
      songId: CHANT.id,
      titre: CHANT.title,
      position: 134,
      stems: {},
      masterVolume: 80,
    })

    render(<RepriseGate>{enfant}</RepriseGate>)

    expect(screen.getByText(/Reprendre 10 000 Reasons à 2:14/)).toBeInTheDocument()
    expect(screen.getByText(/il y a 2 minutes/)).toBeInTheDocument()
    expect(screen.queryByText('écran normal')).not.toBeInTheDocument()
  })

  it('laisse passer quand le chant enregistré n’existe plus', () => {
    enregistrerLaSession({
      v: VERSION_SESSION,
      horodatage: Date.now(),
      songId: 'chant-supprime',
      titre: 'Disparu',
      position: 10,
      stems: {},
      masterVolume: 80,
    })

    render(<RepriseGate>{enfant}</RepriseGate>)

    expect(screen.getByText('écran normal')).toBeInTheDocument()
  })

  it('efface la session et laisse passer quand on recommence', async () => {
    enregistrerLaSession({
      v: VERSION_SESSION,
      horodatage: Date.now(),
      songId: CHANT.id,
      titre: CHANT.title,
      position: 42,
      stems: {},
      masterVolume: 80,
    })
    render(<RepriseGate>{enfant}</RepriseGate>)

    fireEvent.click(screen.getByRole('button', { name: 'Recommencer' }))

    expect(screen.getByText('écran normal')).toBeInTheDocument()
    expect(lireLaSession(Date.now())).toBeNull()
    expect(localStorage.getItem(CLE_SESSION)).toBeNull()
  })

  it('recharge le chant, retrouve la position et va sur scène', async () => {
    vi.spyOn(usePlayerStore.getState().audioEngine, 'load').mockResolvedValue({
      duration: 300,
      stems: [...CHANT.stems],
      pending: [],
    })
    enregistrerLaSession({
      v: VERSION_SESSION,
      horodatage: Date.now(),
      songId: CHANT.id,
      titre: CHANT.title,
      position: 134,
      stems: {},
      masterVolume: 80,
    })
    render(<RepriseGate>{enfant}</RepriseGate>)

    fireEvent.click(screen.getByRole('button', { name: 'Reprendre' }))

    await waitFor(() => expect(naviguerVers).toHaveBeenCalledWith('/play'))
    expect(usePlayerStore.getState().currentSongId).toBe(CHANT.id)
    expect(usePlayerStore.getState().currentTime).toBeCloseTo(134, 3)
    // Reprendre n'est pas repartir : personne n'a demandé que le son revienne.
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })
})
