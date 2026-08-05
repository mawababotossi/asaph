/**
 * Le pré-vol, côté mesures.
 *
 * Le jugement est testé ailleurs, sans navigateur. Ici on vérifie ce que la
 * tranche fait *autour* : mener les trois mesures de front, survivre à un
 * serveur muet, ne pas prendre le premier constat de sortie audio pour un
 * débranchement, et remettre la question du son en suspens quand on relance
 * le test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { Meter, rawContext } from '../../test/mocks/tone'
import { makeSong } from '../../test/factories'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import type { PreflightServeur } from '../../types'

const getPreflight = vi.fn()

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(cible, prop: string) {
      if (prop === 'getPreflight') return getPreflight
      if (!(prop in cible)) cible[prop] = vi.fn().mockResolvedValue(undefined)
      return cible[prop]
    },
  }),
}))

function reponseServeur(surcharges: Partial<PreflightServeur> = {}): PreflightServeur {
  return {
    version: '0.3.0',
    disque: { libre: 50 * 1024 ** 3, total: 500 * 1024 ** 3, chemin: '/data' },
    chants: [],
    ...surcharges,
  }
}

/** Laisse tourner les promesses en vol. */
const respirer = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('preflightSlice', () => {
  let store: UseBoundStore<StoreApi<RootStore>>

  beforeEach(() => {
    getPreflight.mockReset().mockResolvedValue(reponseServeur())
    store = createRootStore()
  })

  afterEach(() => {
    store.getState().arreterLeTestSon()
    vi.unstubAllGlobals()
  })

  // -------------------------------------------------------------------------
  // Lancement
  // -------------------------------------------------------------------------

  describe('lancerLePrevol', () => {
    it('rend le verdict en plus de le poser dans l’état', async () => {
      // Le bouton « lancer le culte » doit pouvoir décider tout de suite s'il
      // s'interpose : attendre le prochain rendu serait une course.
      const rendu = await store.getState().lancerLePrevol()

      expect(rendu).toHaveLength(8)
      expect(store.getState().prevol).toEqual(rendu)
    })

    it('horodate le pré-vol', async () => {
      expect(store.getState().prevolFaitLe).toBeNull()

      await store.getState().lancerLePrevol()

      expect(store.getState().prevolFaitLe).toBeGreaterThan(0)
    })

    it('retombe l’indicateur d’avancement à la fin', async () => {
      await store.getState().lancerLePrevol()

      expect(store.getState().prevolEnCours).toBe(false)
    })

    it('survit à un serveur injoignable', async () => {
      getPreflight.mockRejectedValue(new Error('réseau coupé'))

      const rendu = await store.getState().lancerLePrevol()

      expect(rendu.find((v) => v.id === 'fichiers')?.gravite).toBe('inconnu')
      expect(rendu.find((v) => v.id === 'disque')?.gravite).toBe('inconnu')
    })

    it('remonte les stems manquants signalés par le serveur', async () => {
      store.setState({ songs: [makeSong({ id: 'song-1', title: 'Cornerstone' })] })
      getPreflight.mockResolvedValue(
        reponseServeur({
          chants: [
            {
              id: 'song-1',
              titre: 'Cornerstone',
              statut: 'ready',
              stems: ['vocals', 'bass'],
              manquants: ['bass'],
            },
          ],
        }),
      )

      const rendu = await store.getState().lancerLePrevol()
      const fichiers = rendu.find((v) => v.id === 'fichiers')

      expect(fichiers?.gravite).toBe('probleme')
      expect(fichiers?.detail).toContain('Cornerstone')
    })

    it('survit à un cache qui refuse de répondre', async () => {
      store.setState({ songs: [makeSong()] })
      vi.spyOn(store.getState().audioEngine, 'cacheCoverage').mockRejectedValue(
        new Error('OPFS indisponible'),
      )

      const rendu = await store.getState().lancerLePrevol()

      expect(rendu.find((v) => v.id === 'cache')?.gravite).toBe('inconnu')
    })

    it('ne compte que les chants réellement jouables', async () => {
      const couverture = vi
        .spyOn(store.getState().audioEngine, 'cacheCoverage')
        .mockResolvedValue({ presents: 0, total: 0 })
      store.setState({
        songs: [
          makeSong({ id: 'pret' }),
          makeSong({ id: 'en-cours', status: 'separating' }),
          makeSong({ id: 'sans-stems', stems: [] }),
        ],
      })

      await store.getState().lancerLePrevol()

      expect(couverture).toHaveBeenCalledWith([expect.objectContaining({ id: 'pret' })])
    })

    it('n’interroge pas la batterie quand le navigateur ne la donne pas', async () => {
      const rendu = await store.getState().lancerLePrevol()

      expect(rendu.find((v) => v.id === 'batterie')?.gravite).toBe('inconnu')
    })

    it('lit la batterie quand elle est disponible', async () => {
      vi.stubGlobal('navigator', {
        getBattery: async () => ({ level: 0.3, charging: false }),
      })

      const rendu = await store.getState().lancerLePrevol()
      const batterie = rendu.find((v) => v.id === 'batterie')

      expect(batterie?.gravite).toBe('attention')
      expect(batterie?.detail).toContain('30 %')
    })

    it('traite un `getBattery` qui rejette comme une absence', async () => {
      vi.stubGlobal('navigator', {
        getBattery: async () => {
          throw new Error('refusé')
        },
      })

      const rendu = await store.getState().lancerLePrevol()

      expect(rendu.find((v) => v.id === 'batterie')?.gravite).toBe('inconnu')
    })
  })

  // -------------------------------------------------------------------------
  // Surveillance de la sortie
  // -------------------------------------------------------------------------

  describe('surveillerLaSortieAudio', () => {
    it('ne prend pas le premier constat pour un débranchement', async () => {
      const arreter = store.getState().surveillerLaSortieAudio()
      await respirer()

      expect(store.getState().sortieAlerte).toBeNull()
      arreter()
    })

    it('annonce le réveil d’un contexte endormi', async () => {
      store.setState({ isReady: true })
      const arreter = store.getState().surveillerLaSortieAudio()
      await respirer()

      rawContext.passerA('suspended')
      await respirer()

      expect(store.getState().sortieAlerte).toContain('endormi')
      arreter()
    })

    it('s’attache au contexte dès que le premier chant est prêt', async () => {
      // Tone ne crée son contexte qu'au premier son : sans ce rattrapage, un
      // endormissement en plein culte passerait totalement inaperçu.
      const arreter = store.getState().surveillerLaSortieAudio()
      await respirer()

      store.setState({ isReady: true })
      await respirer()

      rawContext.passerA('suspended')
      await respirer()

      expect(rawContext.resumeCalls).toBe(1)
      arreter()
    })

    it('efface l’alerte à la demande', async () => {
      store.setState({ isReady: true })
      const arreter = store.getState().surveillerLaSortieAudio()
      await respirer()
      rawContext.passerA('suspended')
      await respirer()

      store.getState().effacerAlerteSortie()

      expect(store.getState().sortieAlerte).toBeNull()
      arreter()
    })

    it('coupe tout à l’arrêt', async () => {
      store.setState({ isReady: true })
      const arreter = store.getState().surveillerLaSortieAudio()
      await respirer()
      arreter()

      rawContext.passerA('suspended')
      await respirer()

      expect(rawContext.resumeCalls).toBe(0)
    })
  })

  // -------------------------------------------------------------------------
  // Test de son
  // -------------------------------------------------------------------------

  describe('test de son', () => {
    it('publie le niveau pendant le test', async () => {
      vi.useFakeTimers()
      Meter.niveau = -15
      await store.getState().demarrerLeTestSon()

      vi.advanceTimersByTime(100)

      expect(store.getState().testSonNiveau).toBe(-15)
      expect(store.getState().testSonEnCours).toBe(true)
      store.getState().arreterLeTestSon()
      vi.useRealTimers()
    })

    it('conclut et retombe au repos à la fin', async () => {
      vi.useFakeTimers()
      Meter.niveau = -15
      await store.getState().demarrerLeTestSon()

      vi.advanceTimersByTime(3000)

      expect(store.getState().testSonEnCours).toBe(false)
      expect(store.getState().testSonResultat).toEqual({ maxDb: -15, duSignal: true })
      expect(store.getState().testSonNiveau).toBe(-Infinity)
      vi.useRealTimers()
    })

    it('remet la question en suspens quand on relance le test', async () => {
      // La réponse précédente portait sur un autre essai, souvent sur une
      // autre sortie audio : la garder serait la reporter à tort.
      store.setState({ sonEntendu: true })

      await store.getState().demarrerLeTestSon()

      expect(store.getState().sonEntendu).toBeNull()
      expect(store.getState().testSonResultat).toBeNull()
      store.getState().arreterLeTestSon()
    })

    it('rejuge le pré-vol dès que quelqu’un répond', async () => {
      store.setState({ testSonResultat: { maxDb: -12, duSignal: true } })

      store.getState().declarerSonEntendu(true)
      await respirer()

      expect(store.getState().prevol.find((v) => v.id === 'son')?.gravite).toBe('ok')
    })

    it('distingue une panne en aval quand personne n’a entendu', async () => {
      store.setState({ testSonResultat: { maxDb: -12, duSignal: true } })

      store.getState().declarerSonEntendu(false)
      await respirer()

      const son = store.getState().prevol.find((v) => v.id === 'son')
      expect(son?.gravite).toBe('probleme')
      expect(son?.detail).toContain('en aval')
    })
  })

  // -------------------------------------------------------------------------
  // Préchargement
  // -------------------------------------------------------------------------

  describe('toutPrecharger', () => {
    it('précharge les chants jouables et rejuge ensuite', async () => {
      const prefetch = vi
        .spyOn(store.getState().audioEngine, 'prefetch')
        .mockResolvedValue({ fetched: 3, cached: 0, failed: 0, evicted: [] })
      vi.spyOn(store.getState().audioEngine, 'cacheCoverage').mockResolvedValue({
        presents: 6,
        total: 6,
      })
      store.setState({ songs: [makeSong()] })

      await store.getState().toutPrecharger()

      expect(prefetch).toHaveBeenCalledOnce()
      expect(store.getState().prevol.find((v) => v.id === 'cache')?.gravite).toBe('ok')
    })

    it('publie l’avancement puis le retire', async () => {
      const avancements: (number | null)[] = []
      vi.spyOn(store.getState().audioEngine, 'prefetch').mockImplementation(
        async (_chants, options) => {
          options?.onProgress?.(0.5)
          return { fetched: 1, cached: 0, failed: 0, evicted: [] }
        },
      )
      store.setState({ songs: [makeSong()] })
      const desabonner = store.subscribe((s) => avancements.push(s.preloadProgress))

      await store.getState().toutPrecharger()
      desabonner()

      expect(avancements).toContain(0.5)
      expect(store.getState().preloadProgress).toBeNull()
    })

    it('ne fait rien quand un préchargement tourne déjà', async () => {
      const prefetch = vi.spyOn(store.getState().audioEngine, 'prefetch')
      store.setState({ songs: [makeSong()], preloadProgress: 0.2 })

      await store.getState().toutPrecharger()

      expect(prefetch).not.toHaveBeenCalled()
    })

    it('ne fait rien sans chant jouable', async () => {
      const prefetch = vi.spyOn(store.getState().audioEngine, 'prefetch')
      store.setState({ songs: [makeSong({ status: 'separating' })] })

      await store.getState().toutPrecharger()

      expect(prefetch).not.toHaveBeenCalled()
    })

    it('libère l’avancement même si le préchargement échoue', async () => {
      vi.spyOn(store.getState().audioEngine, 'prefetch').mockRejectedValue(
        new Error('quota dépassé'),
      )
      store.setState({ songs: [makeSong()] })

      await expect(store.getState().toutPrecharger()).rejects.toThrow()

      expect(store.getState().preloadProgress).toBeNull()
    })
  })
})
