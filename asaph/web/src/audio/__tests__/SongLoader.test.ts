/**
 * Tests du chargeur de stems, côté cache disque.
 *
 * Ce qui se vérifie ici : le réseau n'est sollicité qu'une fois par stem, et
 * chacun des trois chemins de dégradation — pas d'OPFS, écriture impossible,
 * téléchargement en échec — laisse le chargement aboutir.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { OpfsCache } from '../OpfsCache'
import { loadStemSubset, resetCodecNegocie } from '../SongLoader'
import { FakeDirectoryHandle, fakeOpfs, opfsIndisponible, racine } from '../../test/mocks/opfs'
import * as Tone from '../../test/mocks/tone'

const STEMS = ['drums', 'bass']

/** URLs réellement remises à Tone par le dernier conteneur créé. */
function urlsRemises(): Record<string, string> {
  const conteneurs = toneConteneurs()
  return conteneurs[conteneurs.length - 1].urls
}

function toneConteneurs(): Tone.Players[] {
  return Tone.toneRegistry().instances('Players') as unknown as Tone.Players[]
}

let opfs: FakeDirectoryHandle
let cache: OpfsCache
let fetchSimule: ReturnType<typeof vi.fn>

beforeEach(() => {
  Tone.resetToneMock()
  resetCodecNegocie()
  opfs = fakeOpfs()
  cache = new OpfsCache(racine(opfs))

  fetchSimule = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
  }))
  vi.stubGlobal('fetch', fetchSimule)
  // jsdom n'implémente pas les objets URL : sans ça, le chargeur ne pourrait
  // pas fabriquer d'URL locale à partir d'un Blob.
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn((blob: Blob) => `blob:${blob.size}`),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetCodecNegocie()
})

describe('sans cache utilisable', () => {
  it('remet à Tone les URLs du serveur, exactement comme avant le Lot 4', async () => {
    await loadStemSubset('chant', STEMS, { cache: new OpfsCache(opfsIndisponible()) })

    expect(urlsRemises()).toEqual({
      drums: '/api/songs/chant/stems/drums.ogg',
      bass: '/api/songs/chant/stems/bass.ogg',
    })
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('fait de même quand aucun cache n’est fourni', async () => {
    await loadStemSubset('chant', STEMS)

    expect(urlsRemises().drums).toBe('/api/songs/chant/stems/drums.ogg')
    expect(fetchSimule).not.toHaveBeenCalled()
  })
})

describe('avec cache', () => {
  it('télécharge une fois, puis sert le cache au chargement suivant', async () => {
    await loadStemSubset('chant', STEMS, { cache })
    expect(fetchSimule).toHaveBeenCalledTimes(2)
    // Les stems partent à Tone sous forme d'URLs locales, pas distantes.
    expect(Object.values(urlsRemises()).every((url) => url.startsWith('blob:'))).toBe(true)

    // L'écriture en cache n'est pas attendue par le chargement : on lui laisse
    // le temps d'aboutir avant de conclure quoi que ce soit.
    await attendreEcritures()
    fetchSimule.mockClear()

    await loadStemSubset('chant', STEMS, { cache })

    expect(fetchSimule).not.toHaveBeenCalled()
    await expect(cache.has('chant', 'drums', 'ogg')).resolves.toBe(true)
  })

  it('libère les URLs locales une fois les buffers décodés', async () => {
    await loadStemSubset('chant', STEMS, { cache })

    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  })

  it('se rabat sur l’URL du serveur quand le téléchargement échoue', async () => {
    fetchSimule.mockRejectedValue(new TypeError('réseau coupé'))
    const avertissement = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await loadStemSubset('chant', STEMS, { cache })

    // Tone reçoit les URLs distantes : c'est lui qui portera l'échec, avec son
    // propre traitement d'erreur, plutôt que le cache.
    expect(urlsRemises().drums).toBe('/api/songs/chant/stems/drums.ogg')
    avertissement.mockRestore()
  })

  it('charge normalement quand l’écriture en cache est impossible', async () => {
    opfs.enEchec = true

    const conteneur = await loadStemSubset('chant', STEMS, { cache })

    expect(conteneur).toBeDefined()
    expect(fetchSimule).toHaveBeenCalledTimes(2)
    await expect(cache.has('chant', 'drums', 'ogg')).resolves.toBe(false)
  })

  it('refuse de charger une liste vide plutôt que de créer un conteneur mort', async () => {
    await expect(loadStemSubset('chant', [], { cache })).rejects.toThrow(/aucun stem/)
    expect(Tone.toneRegistry().created('Players')).toBe(0)
  })
})

/** Laisse aboutir les écritures en cache, volontairement non attendues. */
async function attendreEcritures(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}
