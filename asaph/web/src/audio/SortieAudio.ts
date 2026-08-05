/**
 * Où sort le son, et ce qu'il faut faire quand ça change.
 *
 * Deux pannes distinctes se cachent derrière « on n'entend plus rien », et
 * elles n'ont pas la même parade :
 *
 * 1. **Le périphérique change.** Le casque est débranché, la sortie HDMI
 *    disparaît, quelqu'un connecte une enceinte Bluetooth. Le navigateur
 *    rebascule tout seul sur la sortie par défaut et la lecture continue — ce
 *    qu'il ne fait pas, c'est le dire. On le dit à sa place.
 * 2. **Le contexte audio s'endort.** `suspended` après une mise en veille,
 *    `interrupted` sur iOS après un appel téléphonique. Là le Transport tourne
 *    toujours, la position avance, et il n'y a aucun son. C'est la panne
 *    silencieuse par excellence, et la parade est de le réveiller.
 *
 * Ce module ne touche pas à Tone.js : il reçoit un contexte injecté, réduit à
 * ce qu'il lui faut. C'est ce qui permet de le tester sans navigateur, et ce
 * qui garde `AudioEngine` seul propriétaire du vrai contexte.
 */

/** Ce que le module a besoin de savoir d'un `AudioContext`. */
export interface ContexteLike {
  readonly state: string
  resume: () => Promise<void>
  addEventListener: (type: string, handler: () => void) => void
  removeEventListener: (type: string, handler: () => void) => void
  /** Identifiant de la sortie choisie (Chromium récent). Absent ailleurs. */
  readonly sinkId?: string
}

/** Ce que le module a besoin de savoir de `navigator.mediaDevices`. */
export interface PeripheriquesLike {
  enumerateDevices: () => Promise<MediaDeviceInfo[]>
  addEventListener: (type: string, handler: () => void) => void
  removeEventListener: (type: string, handler: () => void) => void
}

export type EtatSortie =
  /** Le son sort. */
  | 'active'
  /** Le contexte dort et n'a pas voulu se réveiller. */
  | 'suspendue'
  /** Le contexte est fermé : plus rien ne sortira sans recharger. */
  | 'perdue'
  /** Pas de contexte audio du tout — aucun chant n'a encore été chargé. */
  | 'inconnue'

export interface Sortie {
  etat: EtatSortie
  /**
   * Nom du périphérique, ou `null`.
   *
   * `null` n'est pas une panne : sans permission microphone, le navigateur
   * renvoie des libellés vides pour protéger la vie privée. Le pré-vol dit
   * alors « sortie active, nom indisponible », ce qui est la vérité.
   */
  nom: string | null
  /** Nombre de sorties audio visibles. Zéro sur une machine sans carte son. */
  nombre: number
}

export const SORTIE_INCONNUE: Sortie = { etat: 'inconnue', nom: null, nombre: 0 }

export interface OptionsSurveillance {
  /** Le contexte du moment, ou `null` s'il n'y en a pas encore. */
  contexte: () => ContexteLike | null
  peripheriques?: PeripheriquesLike | null
  /** Appelé à chaque changement constaté, jamais pour redire la même chose. */
  onChange: (sortie: Sortie) => void
  /**
   * Appelé quand le contexte s'était endormi et qu'on vient de le réveiller.
   *
   * Distinct de `onChange` parce que ce n'est pas un état mais un évènement :
   * l'interface doit pouvoir le signaler une fois et l'oublier, plutôt que
   * d'afficher un bandeau permanent sur une situation redevenue normale.
   */
  onReveil?: () => void
}

function peripheriquesParDefaut(): PeripheriquesLike | null {
  if (typeof navigator === 'undefined') return null
  const md = navigator.mediaDevices as unknown as PeripheriquesLike | undefined
  return md && typeof md.enumerateDevices === 'function' ? md : null
}

/**
 * Le nom de la sortie utilisée, au mieux de ce que le navigateur veut dire.
 *
 * Ordre de préférence : le périphérique désigné par `sinkId`, puis celui que le
 * système déclare par défaut, puis le premier de la liste. Un libellé vide est
 * ramené à `null` — mieux vaut ne rien afficher qu'afficher une chaîne vide
 * dans une case intitulée « sortie audio ».
 */
export async function lireSortie(
  contexte: ContexteLike | null,
  peripheriques: PeripheriquesLike | null = peripheriquesParDefaut(),
): Promise<Sortie> {
  const etat = etatDuContexte(contexte)
  if (!peripheriques) return { etat, nom: null, nombre: 0 }

  let sorties: MediaDeviceInfo[]
  try {
    sorties = (await peripheriques.enumerateDevices()).filter(
      (appareil) => appareil.kind === 'audiooutput',
    )
  } catch {
    return { etat, nom: null, nombre: 0 }
  }

  const sinkId = contexte?.sinkId
  const choisi =
    (sinkId ? sorties.find((s) => s.deviceId === sinkId) : undefined) ??
    sorties.find((s) => s.deviceId === 'default') ??
    sorties[0]

  return { etat, nom: choisi?.label || null, nombre: sorties.length }
}

function etatDuContexte(contexte: ContexteLike | null): EtatSortie {
  if (!contexte) return 'inconnue'
  if (contexte.state === 'running') return 'active'
  if (contexte.state === 'closed') return 'perdue'
  return 'suspendue'
}

function memeSortie(a: Sortie, b: Sortie): boolean {
  return a.etat === b.etat && a.nom === b.nom && a.nombre === b.nombre
}

export interface Surveillance {
  /**
   * À rappeler quand un contexte audio a pu naître.
   *
   * Tone ne crée le sien qu'au premier son : au démarrage de l'application il
   * n'y a rien à écouter, et sans ce rattrapage la surveillance resterait
   * branchée sur `null` pour toujours — elle ne verrait jamais un seul
   * endormissement, ce qui est exactement la panne qu'elle doit attraper.
   */
  rattacher: () => void
  arreter: () => void
}

/** Surveille la sortie et réveille le contexte endormi. */
export function surveillerLaSortie(options: OptionsSurveillance): Surveillance {
  const peripheriques =
    options.peripheriques === undefined ? peripheriquesParDefaut() : options.peripheriques

  let dernier: Sortie = SORTIE_INCONNUE
  let arrete = false
  /** Contexte déjà écouté, pour ne pas s'abonner deux fois au même. */
  let ecoute: ContexteLike | null = null

  const publier = async (): Promise<void> => {
    if (arrete) return
    const sortie = await lireSortie(options.contexte(), peripheriques)
    if (arrete || memeSortie(sortie, dernier)) return
    dernier = sortie
    options.onChange(sortie)
  }

  /**
   * Tente de réveiller un contexte endormi.
   *
   * `resume()` peut être refusé quand aucun geste utilisateur ne l'autorise —
   * c'est le cas au tout premier chargement, avant que quiconque ait cliqué.
   * Le refus n'est pas une erreur à remonter : il laisse simplement l'état à
   * « suspendue », ce que le pré-vol sait déjà afficher.
   */
  const reveiller = async (contexte: ContexteLike): Promise<void> => {
    const dormait = contexte.state !== 'running'
    try {
      await contexte.resume()
    } catch {
      return
    }
    if (dormait && contexte.state === 'running') options.onReveil?.()
  }

  const surChangementDetat = () => {
    const contexte = options.contexte()
    if (contexte && (contexte.state === 'suspended' || contexte.state === 'interrupted')) {
      void reveiller(contexte).then(publier)
      return
    }
    void publier()
  }

  const surChangementDePeripherique = () => {
    const contexte = options.contexte()
    // Débrancher le casque endort le contexte sur certaines plateformes et le
    // laisse tourner sur d'autres. Tenter le réveil dans les deux cas coûte un
    // appel sans effet, et évite d'avoir à deviner sur laquelle on tourne.
    if (contexte) void reveiller(contexte).then(publier)
    else void publier()
  }

  const rattacher = () => {
    if (arrete) return
    const contexte = options.contexte()
    if (contexte && contexte !== ecoute) {
      ecoute?.removeEventListener('statechange', surChangementDetat)
      contexte.addEventListener('statechange', surChangementDetat)
      ecoute = contexte
    }
    void publier()
  }

  peripheriques?.addEventListener('devicechange', surChangementDePeripherique)
  rattacher()

  return {
    rattacher,
    arreter: () => {
      arrete = true
      peripheriques?.removeEventListener('devicechange', surChangementDePeripherique)
      ecoute?.removeEventListener('statechange', surChangementDetat)
      ecoute = null
    },
  }
}
