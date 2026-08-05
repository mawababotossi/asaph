/**
 * Tests du cache disque des stems.
 *
 * Deux exigences dominent, et chaque test sert l'une ou l'autre : le cache ne
 * doit **jamais** faire échouer un chargement, et il ne doit jamais rendre un
 * contenu partiel — mieux vaut un défaut de cache qu'un fichier tronqué qui se
 * fera passer pour de l'audio.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { OpfsCache } from '../OpfsCache'
import { FakeDirectoryHandle, fakeOpfs, opfsIndisponible, racine } from '../../test/mocks/opfs'

const octets = (taille: number, remplissage = 7): ArrayBuffer =>
  new Uint8Array(taille).fill(remplissage).buffer

/** Quota annoncé par le navigateur, en octets. Le cache s'en autorise la moitié. */
function simulerQuota(quota: number | null): void {
  const storage = quota === null ? undefined : { estimate: async () => ({ quota, usage: 0 }) }
  Object.defineProperty(navigator, 'storage', {
    value: storage,
    configurable: true,
    writable: true,
  })
}

let opfs: FakeDirectoryHandle
let cache: OpfsCache

beforeEach(() => {
  opfs = fakeOpfs()
  cache = new OpfsCache(racine(opfs))
  simulerQuota(1_000_000)
})

describe('disponibilité', () => {
  it('se déclare utilisable quand l’OPFS répond', async () => {
    await expect(cache.available()).resolves.toBe(true)
  })

  it('se déclare inutilisable sans OPFS, sans jamais lever', async () => {
    const sansOpfs = new OpfsCache(opfsIndisponible())

    await expect(sansOpfs.available()).resolves.toBe(false)
    // Et toutes les opérations restent inoffensives.
    await expect(sansOpfs.get('a', 'vocals', 'opus')).resolves.toBeNull()
    await expect(sansOpfs.put('a', 'vocals', 'opus', octets(10))).resolves.toBeUndefined()
    await expect(sansOpfs.has('a', 'vocals', 'opus')).resolves.toBe(false)
    await expect(sansOpfs.evict()).resolves.toEqual([])
    await expect(sansOpfs.clear()).resolves.toBeUndefined()
  })

  it('ne sonde l’OPFS qu’une fois, même après un échec', async () => {
    const resolveur = vi.fn(async () => {
      throw new TypeError('non')
    })
    const boiteux = new OpfsCache(resolveur)

    await boiteux.available()
    await boiteux.available()
    await boiteux.get('a', 'vocals', 'opus')

    expect(resolveur).toHaveBeenCalledTimes(1)
  })
})

describe('lecture et écriture', () => {
  it('rend exactement ce qui a été écrit', async () => {
    await cache.put('chant', 'drums', 'opus', octets(2048, 3))

    const lu = await cache.get('chant', 'drums', 'opus')
    expect(lu).not.toBeNull()
    expect(new Uint8Array(lu!)).toEqual(new Uint8Array(2048).fill(3))
  })

  it('répond null pour un stem absent, un chant absent, ou un autre codec', async () => {
    await cache.put('chant', 'drums', 'opus', octets(16))

    await expect(cache.get('chant', 'bass', 'opus')).resolves.toBeNull()
    await expect(cache.get('autre', 'drums', 'opus')).resolves.toBeNull()
    await expect(cache.get('chant', 'drums', 'ogg')).resolves.toBeNull()
  })

  it('ne crée rien en lecture — un défaut de cache ne doit pas peupler l’index', async () => {
    await cache.get('inconnu', 'drums', 'opus')

    const stems = await opfs.getDirectoryHandle('stems', { create: true })
    expect(stems.dossiers.has('inconnu')).toBe(false)
  })

  it('has() distingue présent et absent sans lire le contenu', async () => {
    await cache.put('chant', 'piano', 'opus', octets(32))

    await expect(cache.has('chant', 'piano', 'opus')).resolves.toBe(true)
    await expect(cache.has('chant', 'guitar', 'opus')).resolves.toBe(false)
  })

  it('ne laisse aucun fichier temporaire derrière lui', async () => {
    await cache.put('chant', 'other', 'opus', octets(64))

    const stems = await opfs.getDirectoryHandle('stems', { create: true })
    const dossier = await stems.getDirectoryHandle('chant')
    expect([...dossier.fichiers.keys()]).toEqual(['other.opus'])
  })

  it('traite un fichier vide comme un défaut de cache', async () => {
    // Résidu typique d'une écriture interrompue : le flux a ouvert le fichier
    // puis l'onglet s'est fermé. Le décoder produirait une erreur audio.
    const stems = await opfs.getDirectoryHandle('stems', { create: true })
    const dossier = await stems.getDirectoryHandle('interrompu', { create: true })
    await dossier.getFileHandle('vocals.opus', { create: true })

    await expect(cache.get('interrompu', 'vocals', 'opus')).resolves.toBeNull()
    await expect(cache.has('interrompu', 'vocals', 'opus')).resolves.toBe(false)
  })

  it('avale un échec d’écriture sans le propager ni laisser de trace', async () => {
    opfs.enEchec = true

    await expect(cache.put('chant', 'bass', 'opus', octets(128))).resolves.toBeUndefined()
    await expect(cache.get('chant', 'bass', 'opus')).resolves.toBeNull()
  })
})

describe('éviction', () => {
  /** Écrit `taille` octets pour un chant, à une date d'accès contrôlée. */
  async function ecrire(songId: string, taille: number, instant: number): Promise<void> {
    vi.setSystemTime(instant)
    await cache.put(songId, 'vocals', 'opus', octets(taille))
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('ne touche à rien tant que le budget n’est pas dépassé', async () => {
    simulerQuota(1_000_000) // budget : 500 000 octets
    await ecrire('a', 1000, 1000)

    await expect(cache.evict()).resolves.toEqual([])
    await expect(cache.has('a', 'vocals', 'opus')).resolves.toBe(true)
  })

  it('évince le chant le moins récemment utilisé en premier', async () => {
    simulerQuota(20_000) // budget : 10 000 octets
    await ecrire('vieux', 6000, 1000)
    await ecrire('recent', 6000, 5000)

    const evinces = await cache.evict()

    expect(evinces).toEqual(['vieux'])
    await expect(cache.has('vieux', 'vocals', 'opus')).resolves.toBe(false)
    await expect(cache.has('recent', 'vocals', 'opus')).resolves.toBe(true)
  })

  it('compte la lecture comme un usage : un chant relu ne part plus en premier', async () => {
    simulerQuota(20_000)
    await ecrire('a', 6000, 1000)
    await ecrire('b', 6000, 2000)

    // « a » est rejoué : c'est « b » qui devient le plus ancien.
    vi.setSystemTime(9000)
    await cache.get('a', 'vocals', 'opus')

    await expect(cache.evict()).resolves.toEqual(['b'])
    await expect(cache.has('a', 'vocals', 'opus')).resolves.toBe(true)
  })

  it('épargne les chants protégés, même les plus anciens', async () => {
    simulerQuota(20_000)
    await ecrire('dimanche', 6000, 1000)
    await ecrire('autre', 6000, 5000)

    // « dimanche » est au culte à venir : l'évincer pour faire de la place au
    // préchargement de ce même culte serait absurde.
    const evinces = await cache.evict(['dimanche'])

    expect(evinces).toEqual(['autre'])
    await expect(cache.has('dimanche', 'vocals', 'opus')).resolves.toBe(true)
  })

  it('s’arrête dès que le budget est tenu, sans vider le cache', async () => {
    simulerQuota(20_000)
    await ecrire('a', 5000, 1000)
    await ecrire('b', 5000, 2000)
    await ecrire('c', 5000, 3000)

    const evinces = await cache.evict()

    expect(evinces).toEqual(['a'])
    await expect(cache.has('b', 'vocals', 'opus')).resolves.toBe(true)
    await expect(cache.has('c', 'vocals', 'opus')).resolves.toBe(true)
  })

  it('rapporte l’occupation et l’ordre d’ancienneté', async () => {
    simulerQuota(1_000_000)
    await ecrire('a', 1000, 3000)
    await ecrire('b', 2000, 1000)

    const { used, budget, songs } = await cache.usage()

    // 3000 octets d'audio, plus l'index qui vit dans le même dossier.
    expect(used).toBeGreaterThanOrEqual(3000)
    expect(budget).toBe(500_000)
    expect(songs).toEqual(['b', 'a'])
  })

  it('retombe sur un quota supposé quand le navigateur n’en annonce aucun', async () => {
    simulerQuota(null)

    const { budget } = await cache.usage()

    expect(budget).toBe(1024 * 1024 * 1024)
  })
})

describe('clear', () => {
  it('supprime tout, et le cache reste utilisable ensuite', async () => {
    await cache.put('a', 'vocals', 'opus', octets(100))
    await cache.put('b', 'drums', 'opus', octets(100))

    await cache.clear()

    await expect(cache.get('a', 'vocals', 'opus')).resolves.toBeNull()
    await expect(cache.get('b', 'drums', 'opus')).resolves.toBeNull()

    await cache.put('c', 'bass', 'opus', octets(50))
    await expect(cache.has('c', 'bass', 'opus')).resolves.toBe(true)
  })
})
