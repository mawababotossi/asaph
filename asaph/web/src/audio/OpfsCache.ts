/**
 * Cache disque des stems, sur l'Origin Private File System.
 *
 * Un chant rechargé ne doit rien redemander au réseau. L'OPFS est le seul
 * stockage du navigateur qui accepte des centaines de mégaoctets sans quota
 * ridicule ni sérialisation en base64, et dont l'écriture est un vrai flux.
 *
 * Deux principes tiennent tout le fichier :
 *
 * 1. **L'indisponibilité n'est jamais une erreur.** Pas d'OPFS, quota refusé,
 *    écriture qui échoue : le moteur repart sur le réseau et personne n'est
 *    prévenu. Un cache qui casse la lecture est pire que pas de cache — et
 *    c'est dimanche matin.
 * 2. **Le chant est l'unité.** On met en cache, on évince et on compte par
 *    chant, jamais par stem : un chant à moitié caché n'accélère rien, il
 *    occupe seulement de la place.
 *
 * L'ordre d'éviction vient d'un index tenu à la main (`index.json`) : l'OPFS
 * expose `lastModified`, qui date de l'écriture, pas du dernier usage. Sans
 * cet index, un chant joué tous les dimanches depuis six mois serait évincé
 * avant un chant importé la semaine dernière et jamais rejoué.
 */

/** Répertoire racine du cache, sous la racine OPFS de l'origine. */
const CACHE_DIR = 'stems'

/** Index des derniers accès, à la racine du cache. */
const INDEX_FILE = 'index.json'

/**
 * Part du quota que le cache s'autorise.
 *
 * Le reste appartient à la base des chants, aux packs de pads et à ce que le
 * navigateur voudra bien garder par ailleurs. Un cache qui remplit le quota
 * fait échouer les écritures des autres, pas les siennes.
 */
const QUOTA_SHARE = 0.5

/** Quota supposé quand le navigateur refuse de l'estimer, en octets. */
const QUOTA_INCONNU = 2 * 1024 * 1024 * 1024

type Index = Record<string, number>

export interface CacheUsage {
  /** Octets occupés par le cache des stems. */
  used: number
  /** Octets que le cache s'autorise au total. */
  budget: number
  /** Chants présents, du plus anciennement utilisé au plus récent. */
  songs: string[]
}

/**
 * Racine OPFS injectable — c'est la seule couture de ce fichier.
 *
 * Les tests fournissent une implémentation en mémoire ; en production, la
 * fonction résout `navigator.storage.getDirectory()`.
 */
export type RootResolver = () => Promise<FileSystemDirectoryHandle>

function rootParDefaut(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory()
}

export class OpfsCache {
  private readonly resolveRoot: RootResolver
  private racine: Promise<FileSystemDirectoryHandle | null> | null = null
  /** Sérialise les écritures de l'index : deux `put` concurrents le perdraient. */
  private ecritureIndex: Promise<void> = Promise.resolve()

  constructor(resolveRoot: RootResolver = rootParDefaut) {
    this.resolveRoot = resolveRoot
  }

  /**
   * Le cache est-il utilisable ?
   *
   * Répond `false` sans jamais lever : c'est une question, pas une tentative.
   */
  async available(): Promise<boolean> {
    return (await this.dossierCache()) !== null
  }

  /** Contenu d'un stem, ou `null` s'il n'est pas en cache. */
  async get(songId: string, stem: string, codec: string): Promise<ArrayBuffer | null> {
    const dossier = await this.dossierChant(songId, { create: false })
    if (!dossier) return null

    try {
      const handle = await dossier.getFileHandle(nomFichier(stem, codec))
      const fichier = await handle.getFile()
      // Un fichier vide est le résidu d'une écriture interrompue : le traiter
      // comme un défaut de cache, sinon Tone décoderait zéro octet.
      if (fichier.size === 0) return null
      void this.toucher(songId)
      return await fichier.arrayBuffer()
    } catch {
      return null
    }
  }

  /**
   * Écrit un stem en cache. Silencieuse en cas d'échec.
   *
   * L'écriture passe par un fichier temporaire renommé à la fin : une
   * interruption — onglet fermé, quota atteint en cours de route — laisserait
   * sinon un fichier tronqué que rien ne distingue d'un fichier valide.
   */
  async put(songId: string, stem: string, codec: string, data: ArrayBuffer): Promise<void> {
    const dossier = await this.dossierChant(songId, { create: true })
    if (!dossier) return

    const definitif = nomFichier(stem, codec)
    const temporaire = `${definitif}.part`

    try {
      const handle = await dossier.getFileHandle(temporaire, { create: true })
      const flux = await handle.createWritable()
      try {
        await flux.write(data)
        await flux.close()
      } catch (erreur) {
        await flux.abort?.().catch(() => {})
        throw erreur
      }
      await this.renommer(dossier, temporaire, definitif, data)
      await this.toucher(songId)
    } catch {
      await dossier.removeEntry(temporaire).catch(() => {})
    }
  }

  /** Ce stem est-il déjà en cache ? Ne compte pas comme un accès. */
  async has(songId: string, stem: string, codec: string): Promise<boolean> {
    const dossier = await this.dossierChant(songId, { create: false })
    if (!dossier) return false
    try {
      const handle = await dossier.getFileHandle(nomFichier(stem, codec))
      return (await handle.getFile()).size > 0
    } catch {
      return false
    }
  }

  /** Occupation courante, budget, et chants du plus ancien au plus récent. */
  async usage(): Promise<CacheUsage> {
    const budget = await this.budget()
    const cache = await this.dossierCache()
    if (!cache) return { used: 0, budget, songs: [] }

    const index = await this.lireIndex()
    let used = 0
    const chants: string[] = []

    for await (const [nom, handle] of entrees(cache)) {
      if (handle.kind !== 'directory') continue
      chants.push(nom)
      used += await tailleDossier(handle as FileSystemDirectoryHandle)
    }

    chants.sort((a, b) => (index[a] ?? 0) - (index[b] ?? 0))
    return { used, budget, songs: chants }
  }

  /**
   * Ramène le cache sous son budget en évinçant les chants les moins récemment
   * utilisés.
   *
   * `garder` protège les chants du culte à venir : ce sont précisément ceux
   * qu'on vient de précharger, et les évincer pour faire de la place à
   * eux-mêmes serait une boucle absurde.
   *
   * @returns les identifiants évincés.
   */
  async evict(garder: readonly string[] = []): Promise<string[]> {
    const cache = await this.dossierCache()
    if (!cache) return []

    const { used, budget, songs } = await this.usage()
    if (used <= budget) return []

    const protege = new Set(garder)
    const index = await this.lireIndex()
    let restant = used
    const evinces: string[] = []

    for (const songId of songs) {
      if (restant <= budget) break
      if (protege.has(songId)) continue

      try {
        const dossier = await cache.getDirectoryHandle(songId)
        const taille = await tailleDossier(dossier)
        await cache.removeEntry(songId, { recursive: true })
        restant -= taille
        delete index[songId]
        evinces.push(songId)
      } catch {
        // Un dossier qu'on ne sait pas supprimer ne doit pas arrêter la purge.
      }
    }

    if (evinces.length > 0) await this.ecrireIndex(index)
    return evinces
  }

  /** Supprime tout le cache. Utilisé par le réglage « vider le cache ». */
  async clear(): Promise<void> {
    const racine = await this.opfs()
    if (!racine) return
    await racine.removeEntry(CACHE_DIR, { recursive: true }).catch(() => {})
    this.racine = null
  }

  // -------------------------------------------------------------------------

  /** Budget en octets : une part du quota annoncé par le navigateur. */
  private async budget(): Promise<number> {
    try {
      const estimation = await navigator.storage?.estimate?.()
      const quota = estimation?.quota ?? QUOTA_INCONNU
      return Math.floor(quota * QUOTA_SHARE)
    } catch {
      return Math.floor(QUOTA_INCONNU * QUOTA_SHARE)
    }
  }

  private opfs(): Promise<FileSystemDirectoryHandle | null> {
    // Mémorisée, y compris son échec : sonder l'OPFS à chaque stem coûterait
    // une promesse par fichier pour toujours la même réponse.
    //
    // Le `try` est dans la fonction asynchrone, pas dans un `.catch()` : sur un
    // navigateur sans OPFS, `navigator.storage` est indéfini et l'appel lève
    // **avant** de renvoyer une promesse — un `.catch()` ne verrait rien passer.
    this.racine ??= (async () => {
      try {
        return await this.resolveRoot()
      } catch {
        return null
      }
    })()
    return this.racine
  }

  private async dossierCache(): Promise<FileSystemDirectoryHandle | null> {
    const racine = await this.opfs()
    if (!racine) return null
    try {
      return await racine.getDirectoryHandle(CACHE_DIR, { create: true })
    } catch {
      return null
    }
  }

  private async dossierChant(
    songId: string,
    { create }: { create: boolean },
  ): Promise<FileSystemDirectoryHandle | null> {
    const cache = await this.dossierCache()
    if (!cache) return null
    try {
      return await cache.getDirectoryHandle(songId, { create })
    } catch {
      return null
    }
  }

  /**
   * Renomme le fichier temporaire.
   *
   * `move()` n'est implémenté que par Chromium ; ailleurs on réécrit sous le
   * nom définitif, ce qui coûte une copie mais reste atomique du point de vue
   * du lecteur — le `.part` n'est supprimé qu'une fois l'autre fichier complet.
   */
  private async renommer(
    dossier: FileSystemDirectoryHandle,
    temporaire: string,
    definitif: string,
    data: ArrayBuffer,
  ): Promise<void> {
    const handle = await dossier.getFileHandle(temporaire)
    const deplacable = handle as FileSystemFileHandle & {
      move?: (nom: string) => Promise<void>
    }

    if (typeof deplacable.move === 'function') {
      await deplacable.move(definitif)
      return
    }

    const cible = await dossier.getFileHandle(definitif, { create: true })
    const flux = await cible.createWritable()
    await flux.write(data)
    await flux.close()
    await dossier.removeEntry(temporaire).catch(() => {})
  }

  private async lireIndex(): Promise<Index> {
    const cache = await this.dossierCache()
    if (!cache) return {}
    try {
      const handle = await cache.getFileHandle(INDEX_FILE)
      const texte = await (await handle.getFile()).text()
      const brut: unknown = JSON.parse(texte)
      if (!brut || typeof brut !== 'object') return {}
      return Object.fromEntries(
        Object.entries(brut as Record<string, unknown>).filter(
          ([, valeur]) => typeof valeur === 'number',
        ),
      ) as Index
    } catch {
      return {}
    }
  }

  private async ecrireIndex(index: Index): Promise<void> {
    const cache = await this.dossierCache()
    if (!cache) return
    try {
      const handle = await cache.getFileHandle(INDEX_FILE, { create: true })
      const flux = await handle.createWritable()
      await flux.write(JSON.stringify(index))
      await flux.close()
    } catch {
      // L'index n'est qu'un ordre de préférence : le perdre dégrade l'éviction,
      // il ne rend pas le cache faux.
    }
  }

  /** Note l'accès à un chant. Les écritures sont mises à la queue leu leu. */
  private toucher(songId: string): Promise<void> {
    this.ecritureIndex = this.ecritureIndex.then(async () => {
      const index = await this.lireIndex()
      index[songId] = Date.now()
      await this.ecrireIndex(index)
    })
    return this.ecritureIndex
  }
}

function nomFichier(stem: string, codec: string): string {
  return `${stem}.${codec}`
}

/** `entries()` n'est pas typé par TypeScript sur `FileSystemDirectoryHandle`. */
function entrees(
  dossier: FileSystemDirectoryHandle,
): AsyncIterable<[string, FileSystemHandle]> {
  return (dossier as unknown as {
    entries: () => AsyncIterable<[string, FileSystemHandle]>
  }).entries()
}

async function tailleDossier(dossier: FileSystemDirectoryHandle): Promise<number> {
  let total = 0
  try {
    for await (const [, handle] of entrees(dossier)) {
      if (handle.kind !== 'file') continue
      total += (await (handle as FileSystemFileHandle).getFile()).size
    }
  } catch {
    return total
  }
  return total
}

/** Cache partagé par l'application. Les tests instancient le leur. */
export const opfsCache = new OpfsCache()
