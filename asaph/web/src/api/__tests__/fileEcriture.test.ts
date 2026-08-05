/**
 * La file d'écriture : ce qui survit à un serveur arrêté.
 *
 * Deux comportements décident de son utilité, et ce sont ceux qu'on ne verra
 * jamais en développement : la fusion des `PUT` — sans quoi trois minutes de
 * fader produiraient des centaines de renvois — et l'arrêt au premier échec,
 * qui préserve l'ordre entre une création et la modification qui la suit.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CLE_FILE,
  FileEcriture,
  TAILLE_MAX,
  estUnePanneReseau,
} from '../fileEcriture'
import type { Ecriture, StockageLike } from '../fileEcriture'

class StockageFactice implements StockageLike {
  readonly contenu = new Map<string, string>()
  echoue = false

  getItem = (cle: string): string | null => {
    if (this.echoue) throw new Error('indisponible')
    return this.contenu.get(cle) ?? null
  }

  setItem = (cle: string, valeur: string): void => {
    if (this.echoue) throw new Error('quota dépassé')
    this.contenu.set(cle, valeur)
  }

  removeItem = (cle: string): void => {
    if (this.echoue) throw new Error('indisponible')
    this.contenu.delete(cle)
  }
}

const mixer = (songId: string) => ({
  methode: 'PUT',
  url: `/songs/${songId}/mixer`,
  corps: '{"masterVolume":80}',
})

// ---------------------------------------------------------------------------
// Reconnaissance d'une panne réseau
// ---------------------------------------------------------------------------

describe('estUnePanneReseau', () => {
  it('reconnaît l’échec de `fetch`', () => {
    expect(estUnePanneReseau(new TypeError('Failed to fetch'))).toBe(true)
  })

  it('ne prend pas un refus du serveur pour une panne', () => {
    // Une erreur applicative rejouée serait rejetée à l'identique, pour
    // toujours : c'est le seul moyen de bloquer la file définitivement.
    expect(estUnePanneReseau(new Error('Chant introuvable'))).toBe(false)
  })

  it('croit le navigateur quand il se déclare hors ligne', () => {
    vi.stubGlobal('navigator', { onLine: false })

    expect(estUnePanneReseau(new Error('peu importe'))).toBe(true)

    vi.unstubAllGlobals()
  })
})

// ---------------------------------------------------------------------------
// Dépôt
// ---------------------------------------------------------------------------

describe('FileEcriture — dépôt', () => {
  let stockage: StockageFactice
  let file: FileEcriture

  beforeEach(() => {
    stockage = new StockageFactice()
    file = new FileEcriture(stockage)
  })

  it('part vide', () => {
    expect(file.lire()).toEqual([])
    expect(file.taille()).toBe(0)
  })

  it('garde ce qu’on lui donne, dans l’ordre', () => {
    file.deposer(mixer('a'), 1)
    file.deposer({ methode: 'DELETE', url: '/songs/a/cues/c1', corps: null }, 2)

    expect(file.lire().map((e) => e.url)).toEqual(['/songs/a/mixer', '/songs/a/cues/c1'])
    expect(file.lire()[0].depose).toBe(1)
  })

  it('fusionne deux PUT sur la même adresse', () => {
    // Un fader bougé pendant trois minutes produit des dizaines de PUT : les
    // rejouer tous serait absurde, et le dernier gagnerait de toute façon.
    file.deposer({ ...mixer('a'), corps: '{"masterVolume":50}' }, 1)
    file.deposer({ ...mixer('a'), corps: '{"masterVolume":80}' }, 2)

    expect(file.taille()).toBe(1)
    expect(file.lire()[0].corps).toBe('{"masterVolume":80}')
  })

  it('ne fusionne pas deux PUT sur des adresses différentes', () => {
    file.deposer(mixer('a'), 1)
    file.deposer(mixer('b'), 2)

    expect(file.taille()).toBe(2)
  })

  it('ne fusionne jamais un POST ni un DELETE', () => {
    // Deux créations ne sont pas la même création.
    file.deposer({ methode: 'POST', url: '/songs/a/cues', corps: '{}' }, 1)
    file.deposer({ methode: 'POST', url: '/songs/a/cues', corps: '{}' }, 2)
    file.deposer({ methode: 'DELETE', url: '/songs/a/sections/s1', corps: null }, 3)
    file.deposer({ methode: 'DELETE', url: '/songs/a/sections/s1', corps: null }, 4)

    expect(file.taille()).toBe(4)
  })

  it('garde la place du PUT fusionné plutôt que de le remettre à la fin', () => {
    file.deposer(mixer('a'), 1)
    file.deposer({ methode: 'DELETE', url: '/songs/a/cues/c1', corps: null }, 2)
    file.deposer({ ...mixer('a'), corps: '{"masterVolume":90}' }, 3)

    expect(file.lire().map((e) => e.url)).toEqual(['/songs/a/mixer', '/songs/a/cues/c1'])
  })

  it('abandonne les plus anciennes au-delà du plafond', () => {
    // Une file sans limite finit par remplir le quota et sacrifier la reprise
    // après crash, qui vit dans le même stockage.
    for (let i = 0; i < TAILLE_MAX + 10; i += 1) {
      file.deposer({ methode: 'POST', url: `/songs/${i}/cues`, corps: null }, i)
    }

    const gardees = file.lire()
    expect(gardees).toHaveLength(TAILLE_MAX)
    expect(gardees[0].url).toBe('/songs/10/cues')
  })

  it('se vide sur demande', () => {
    file.deposer(mixer('a'), 1)

    file.vider()

    expect(file.taille()).toBe(0)
  })

  it('efface la clé plutôt que d’y laisser un tableau vide', async () => {
    file.deposer(mixer('a'), 1)
    await file.rejouer(async () => true)

    expect(stockage.contenu.has(CLE_FILE)).toBe(false)
  })

  it('ignore un contenu illisible', () => {
    stockage.contenu.set(CLE_FILE, 'pas du json')

    expect(file.lire()).toEqual([])
  })

  it('écarte les entrées mal formées sans jeter les autres', () => {
    stockage.contenu.set(
      CLE_FILE,
      JSON.stringify([{ ...mixer('a'), depose: 1 }, { methode: 'PUT' }, null]),
    )

    expect(file.lire()).toHaveLength(1)
  })

  it('survit à un stockage qui lève', () => {
    stockage.echoue = true

    expect(() => file.deposer(mixer('a'), 1)).not.toThrow()
    expect(file.lire()).toEqual([])
  })

  it('survit à l’absence de stockage', () => {
    const sansStockage = new FileEcriture(null)

    expect(() => sansStockage.deposer(mixer('a'), 1)).not.toThrow()
    expect(sansStockage.taille()).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Rejeu
// ---------------------------------------------------------------------------

describe('FileEcriture — rejeu', () => {
  let file: FileEcriture

  beforeEach(() => {
    file = new FileEcriture(new StockageFactice())
  })

  it('renvoie tout et se vide quand ça passe', async () => {
    file.deposer(mixer('a'), 1)
    file.deposer(mixer('b'), 2)
    const envoyees: Ecriture[] = []

    const bilan = await file.rejouer(async (e) => {
      envoyees.push(e)
      return true
    })

    expect(bilan).toEqual({ rejouees: 2, restantes: 0 })
    expect(envoyees.map((e) => e.url)).toEqual(['/songs/a/mixer', '/songs/b/mixer'])
    expect(file.taille()).toBe(0)
  })

  it('s’arrête à la première qui échoue et garde la suite', async () => {
    // L'ordre porte du sens : une section créée puis modifiée ne se rejoue pas
    // à l'envers.
    file.deposer({ methode: 'POST', url: '/a', corps: null }, 1)
    file.deposer({ methode: 'PUT', url: '/b', corps: null }, 2)
    file.deposer({ methode: 'PUT', url: '/c', corps: null }, 3)

    const bilan = await file.rejouer(async (e) => e.url === '/a')

    expect(bilan).toEqual({ rejouees: 1, restantes: 2 })
    expect(file.lire().map((e) => e.url)).toEqual(['/b', '/c'])
  })

  it('ne touche à rien quand la toute première échoue', async () => {
    file.deposer(mixer('a'), 1)

    const bilan = await file.rejouer(async () => false)

    expect(bilan).toEqual({ rejouees: 0, restantes: 1 })
    expect(file.taille()).toBe(1)
  })

  it('ne fait rien sur une file vide', async () => {
    const envoyer = vi.fn()

    expect(await file.rejouer(envoyer)).toEqual({ rejouees: 0, restantes: 0 })
    expect(envoyer).not.toHaveBeenCalled()
  })
})
