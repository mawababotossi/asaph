/**
 * Origin Private File System en mémoire.
 *
 * Reproduit la part de l'API réellement utilisée par `OpfsCache` :
 * répertoires imbriqués, fichiers, flux d'écriture, énumération, suppression
 * récursive. Volontairement pas `move()` — le repli par recopie est le chemin
 * le plus fragile des deux, c'est donc celui que les tests doivent emprunter.
 *
 * `opfsIndisponible()` fabrique une racine qui refuse d'être ouverte, et
 * `enEchec` fait échouer toute écriture : c'est ce qui permet de vérifier que
 * le cache dégrade en silence au lieu de faire échouer un chargement.
 */

class FakeFile {
  // Pas de propriété de paramètre : `erasableSyntaxOnly` l'interdit dans ce
  // projet, la déclaration et l'affectation restent donc séparées.
  contenu: Uint8Array

  constructor(contenu: Uint8Array) {
    this.contenu = contenu
  }

  get size(): number {
    return this.contenu.byteLength
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    // Copie : le cache ne doit jamais dépendre d'un partage de mémoire avec
    // le stockage, que l'OPFS réel ne lui offre pas.
    return this.contenu.slice().buffer
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(this.contenu)
  }
}

class FakeFileHandle {
  readonly kind = 'file' as const

  readonly name: string
  private readonly dossier: FakeDirectoryHandle

  constructor(name: string, dossier: FakeDirectoryHandle) {
    this.name = name
    this.dossier = dossier
  }

  async getFile(): Promise<FakeFile> {
    const fichier = this.dossier.fichiers.get(this.name)
    if (!fichier) throw new DOMException('NotFoundError', 'NotFoundError')
    return fichier
  }

  async createWritable(): Promise<{
    write: (data: ArrayBuffer | string) => Promise<void>
    close: () => Promise<void>
    abort: () => Promise<void>
  }> {
    if (this.dossier.enEchec) throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    let tampon = new Uint8Array(0)
    const dossier = this.dossier
    const nom = this.name
    // Le fichier apparaît vide dès l'ouverture, comme sur un vrai OPFS : c'est
    // ce qui rend visible l'écriture interrompue que le cache doit ignorer.
    dossier.fichiers.set(nom, new FakeFile(tampon))
    return {
      async write(data) {
        const octets =
          typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
        const fusion = new Uint8Array(tampon.byteLength + octets.byteLength)
        fusion.set(tampon)
        fusion.set(octets, tampon.byteLength)
        tampon = fusion
      },
      async close() {
        dossier.fichiers.set(nom, new FakeFile(tampon))
      },
      async abort() {
        dossier.fichiers.delete(nom)
      },
    }
  }
}

export class FakeDirectoryHandle {
  readonly kind = 'directory' as const
  readonly fichiers = new Map<string, FakeFile>()
  readonly dossiers = new Map<string, FakeDirectoryHandle>()
  /** Force l'échec de toute écriture, pour éprouver la dégradation silencieuse. */
  enEchec = false

  readonly name: string

  constructor(name = '') {
    this.name = name
  }

  async getDirectoryHandle(
    nom: string,
    options: { create?: boolean } = {},
  ): Promise<FakeDirectoryHandle> {
    const existant = this.dossiers.get(nom)
    if (existant) return existant
    if (!options.create) throw new DOMException('NotFoundError', 'NotFoundError')
    const cree = new FakeDirectoryHandle(nom)
    cree.enEchec = this.enEchec
    this.dossiers.set(nom, cree)
    return cree
  }

  async getFileHandle(
    nom: string,
    options: { create?: boolean } = {},
  ): Promise<FakeFileHandle> {
    if (!this.fichiers.has(nom)) {
      if (!options.create) throw new DOMException('NotFoundError', 'NotFoundError')
      if (this.enEchec) throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      this.fichiers.set(nom, new FakeFile(new Uint8Array(0)))
    }
    return new FakeFileHandle(nom, this)
  }

  async removeEntry(nom: string, options: { recursive?: boolean } = {}): Promise<void> {
    if (this.fichiers.delete(nom)) return
    const dossier = this.dossiers.get(nom)
    if (!dossier) throw new DOMException('NotFoundError', 'NotFoundError')
    if (!options.recursive && (dossier.fichiers.size > 0 || dossier.dossiers.size > 0)) {
      throw new DOMException('InvalidModificationError', 'InvalidModificationError')
    }
    this.dossiers.delete(nom)
  }

  async *entries(): AsyncGenerator<[string, FakeDirectoryHandle | FakeFileHandle]> {
    for (const [nom] of this.fichiers) yield [nom, new FakeFileHandle(nom, this)]
    for (const [nom, dossier] of this.dossiers) yield [nom, dossier]
  }
}

/** Racine vide, prête à l'emploi. */
export function fakeOpfs(): FakeDirectoryHandle {
  return new FakeDirectoryHandle()
}

/** Racine qui refuse d'être ouverte : navigateur sans OPFS. */
export function opfsIndisponible(): () => Promise<FileSystemDirectoryHandle> {
  return () => {
    throw new TypeError("navigator.storage n'existe pas")
  }
}

/** Adapte une racine factice à la signature attendue par `OpfsCache`. */
export function racine(dossier: FakeDirectoryHandle): () => Promise<FileSystemDirectoryHandle> {
  return async () => dossier as unknown as FileSystemDirectoryHandle
}
