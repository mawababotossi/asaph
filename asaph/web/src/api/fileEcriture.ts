/**
 * Les écritures qui n'ont pas pu partir, gardées pour plus tard.
 *
 * Une fois le culte préchargé, JOUER n'a plus besoin du serveur pour produire
 * du son — mais il continue d'*écrire* : un fader qu'on bouge, une section
 * qu'on étire, un repère qu'on déplace. Sans file d'attente, ces gestes
 * disparaissent silencieusement dès que le serveur s'arrête, et personne ne
 * l'apprend avant le dimanche suivant, en retrouvant un mixage d'il y a
 * quinze jours.
 *
 * **`localStorage` plutôt qu'IndexedDB**, contrairement à ce que prévoyait le
 * plan. Trois raisons, dans cet ordre :
 *
 * 1. l'écriture est *synchrone*, donc terminée avant que le processus meure —
 *    c'est le même argument qui a décidé du format de `persistence.ts`, et une
 *    transaction IndexedDB non validée au moment du crash ne sert à rien ;
 * 2. ce qui transite ici est du JSON de quelques centaines d'octets. Les
 *    imports de fichiers ne passent pas par la file : un `File` ne se rejoue
 *    pas, et le serveur est de toute façon indispensable pour les traiter ;
 * 3. tout est testable sans dépendance supplémentaire, là qu'IndexedDB
 *    obligerait à embarquer une implémentation de laboratoire.
 *
 * **La fusion des écritures est le point de conception important.** Un fader
 * bougé pendant trois minutes produit des dizaines de `PUT` sur la même
 * adresse ; les rejouer tous serait absurde, et le dernier gagnerait de toute
 * façon. Les `PUT` sont donc fusionnés par adresse. Les `POST` et les `DELETE`
 * ne le sont jamais : deux créations ne sont pas la même création.
 */

export const CLE_FILE = 'asaph.ecritures'

/**
 * Nombre maximal d'écritures gardées.
 *
 * Une file qui grossit sans limite finit par remplir le quota et faire échouer
 * l'enregistrement de la session — c'est-à-dire par sacrifier la reprise après
 * crash pour sauver un réglage de fader. Au-delà, les plus anciennes partent.
 */
export const TAILLE_MAX = 200

export interface Ecriture {
  methode: string
  /** Chemin relatif à l'API, tel que le client l'utilise. */
  url: string
  corps: string | null
  /** Millisecondes epoch du dépôt. Sert à dire « en attente depuis 10 min ». */
  depose: number
}

/** Ce dont la file a besoin d'un stockage. `localStorage` en est un. */
export interface StockageLike {
  getItem: (cle: string) => string | null
  setItem: (cle: string, valeur: string) => void
  removeItem: (cle: string) => void
}

function stockageParDefaut(): StockageLike | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Une panne de réseau, par opposition à un refus du serveur.
 *
 * La distinction décide de tout : un serveur qui répond 400 a *reçu* la
 * demande et l'a rejetée — la rejouer la ferait rejeter à l'identique, pour
 * toujours. Seul le cas « personne n'a répondu » mérite d'être gardé.
 *
 * `fetch` signale ce cas par un `TypeError`, ce qui est peu spécifique ; on
 * s'appuie donc aussi sur le fait qu'un échec applicatif d'Asaph porte un
 * message venu du serveur, alors qu'une panne réseau n'en a pas.
 */
export function estUnePanneReseau(erreur: unknown): boolean {
  if (erreur instanceof TypeError) return true
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  return false
}

export class FileEcriture {
  private readonly stockage: StockageLike | null

  constructor(stockage: StockageLike | null = stockageParDefaut()) {
    this.stockage = stockage
  }

  /** Les écritures en attente, dans l'ordre où elles devront repartir. */
  lire(): Ecriture[] {
    let brut: string | null
    try {
      brut = this.stockage?.getItem(CLE_FILE) ?? null
    } catch {
      return []
    }
    if (!brut) return []

    try {
      const donnees: unknown = JSON.parse(brut)
      return Array.isArray(donnees) ? donnees.filter(estUneEcriture) : []
    } catch {
      return []
    }
  }

  taille(): number {
    return this.lire().length
  }

  /**
   * Met une écriture de côté.
   *
   * Un `PUT` remplace celui qui visait déjà la même adresse : c'est la même
   * intention, exprimée plus récemment.
   */
  deposer(ecriture: Omit<Ecriture, 'depose'>, maintenant: number = Date.now()): void {
    const complete: Ecriture = { ...ecriture, depose: maintenant }
    const file = this.lire()

    const remplacable =
      complete.methode === 'PUT'
        ? file.findIndex((e) => e.methode === 'PUT' && e.url === complete.url)
        : -1

    if (remplacable >= 0) file[remplacable] = complete
    else file.push(complete)

    this.ecrire(file.length > TAILLE_MAX ? file.slice(file.length - TAILLE_MAX) : file)
  }

  /**
   * Renvoie les écritures en attente, dans l'ordre.
   *
   * S'arrête à la première qui échoue et garde la suite : l'ordre porte du
   * sens — une section créée puis modifiée ne se rejoue pas à l'envers — et
   * insister sur un serveur toujours absent ne ferait que perdre du temps.
   *
   * `envoyer` rend vrai quand l'écriture est passée. Une écriture *refusée*
   * par le serveur — 404 sur un chant supprimé entre-temps — doit rendre vrai
   * elle aussi : elle est traitée, définitivement, et la garder bloquerait la
   * file pour toujours.
   */
  async rejouer(
    envoyer: (ecriture: Ecriture) => Promise<boolean>,
  ): Promise<{ rejouees: number; restantes: number }> {
    const file = this.lire()
    let rejouees = 0

    for (const ecriture of file) {
      if (!(await envoyer(ecriture))) break
      rejouees += 1
    }

    const restantes = file.slice(rejouees)
    if (rejouees > 0) this.ecrire(restantes)
    return { rejouees, restantes: restantes.length }
  }

  vider(): void {
    try {
      this.stockage?.removeItem(CLE_FILE)
    } catch {
      // Rien à faire, et rien à dire : la file est un confort.
    }
  }

  private ecrire(file: Ecriture[]): void {
    try {
      if (file.length === 0) this.stockage?.removeItem(CLE_FILE)
      else this.stockage?.setItem(CLE_FILE, JSON.stringify(file))
    } catch {
      // Quota dépassé : on préfère perdre un réglage de fader qu'empêcher
      // l'enregistrement de la session, qui vit dans le même stockage.
    }
  }
}

function estUneEcriture(donnee: unknown): donnee is Ecriture {
  if (typeof donnee !== 'object' || donnee === null) return false
  const e = donnee as Record<string, unknown>
  return (
    typeof e.methode === 'string' &&
    typeof e.url === 'string' &&
    typeof e.depose === 'number' &&
    (e.corps === null || typeof e.corps === 'string')
  )
}
