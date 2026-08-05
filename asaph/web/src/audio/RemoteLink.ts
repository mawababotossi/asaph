/**
 * Le fil entre le poste principal et le téléphone.
 *
 * Une seule classe pour les deux bouts : le poste publie son état et accuse
 * réception, la télécommande envoie des gestes et mesure combien de temps ils
 * mettent à revenir. Ce qui change entre les deux tient dans un paramètre.
 *
 * Trois choses la distinguent d'un `new WebSocket(...)` posé dans un composant.
 *
 * Elle reconnecte — mais pas toujours. Un lien coupé se rattrape ; un code
 * refusé ne se rattrapera jamais, et réessayer trente fois par minute
 * n'apprendrait rien à personne tout en donnant l'impression que ça va finir
 * par marcher.
 *
 * Elle sait ce que devient chaque commande. Une action non confirmée au bout de
 * deux secondes est signalée : c'est la seule façon de distinguer « le poste a
 * reçu » de « le fil a l'air ouvert mais ne mène nulle part », et le critère du
 * lot dit qu'aucune action ne doit se perdre en silence.
 *
 * Elle ne connaît ni React, ni Zustand, ni le DOM au-delà de `WebSocket` — ce
 * qui la rend utilisable telle quelle par la page `/remote`, qui n'embarque
 * aucun cadriciel.
 */

import type { ActionTelecommande, EtatPublie } from './telecommande'

export type RoleLien = 'hote' | 'telecommande'

/**
 * - `connexion` : on essaie, on n'y est pas encore.
 * - `connecte` : le fil est ouvert.
 * - `perdu` : coupé, on retente.
 * - `refuse` : le serveur a dit non. On ne retentera pas.
 */
export type EtatLien = 'connexion' | 'connecte' | 'perdu' | 'refuse'

/** Ce que le serveur envoie. Le champ `type` décide de la suite. */
export interface MessageEntrant {
  v?: number
  type: string
  [champ: string]: unknown
}

/** Le strict nécessaire d'une `WebSocket` — pour pouvoir en fabriquer une fausse. */
export interface SocketLike {
  readyState: number
  send(donnees: string): void
  close(code?: number, raison?: string): void
  onopen: ((evenement: unknown) => void) | null
  onclose: ((evenement: { code: number; reason: string }) => void) | null
  onmessage: ((evenement: { data: string }) => void) | null
  onerror: ((evenement: unknown) => void) | null
}

export interface OptionsLien {
  role: RoleLien
  /**
   * Le code d'appairage, ou de quoi le relire.
   *
   * La fonction sert au poste principal : renouveler le code laisse les
   * connexions en place, mais la suivante — après une coupure, un réveil de
   * machine — doit présenter le nouveau, pas celui d'il y a une heure.
   */
  code: string | (() => string)
  /** Origine du serveur (`ws://192.168.1.42:8000`). Déduite de la page sinon. */
  origine?: string
  /** Fabrique de socket — remplacée dans les tests. */
  fabrique?: (url: string) => SocketLike
  onEtat?: (etat: EtatLien, raison?: string) => void
  onMessage?: (message: MessageEntrant) => void
  /** Aller-retour complet d'une commande, en millisecondes. */
  onLatence?: (ms: number) => void
  /** Une commande partie sans jamais revenir. */
  onNonConfirmee?: (id: string, action: ActionTelecommande) => void
  maintenant?: () => number
}

/**
 * Attentes successives avant de retenter, en millisecondes.
 *
 * Court au début : la coupure la plus fréquente est le téléphone qui se
 * verrouille et se rallume, et l'utilisateur regarde l'écran en attendant. Long
 * ensuite : si ça ne revient pas en dix secondes, c'est le Wi-Fi de la salle, et
 * marteler le serveur ne le fera pas revenir plus vite.
 */
export const DELAIS_RECONNEXION = [400, 800, 1600, 3200, 6000] as const

/** Silence toléré avant d'envoyer un ping, en millisecondes. */
export const PING_MS = 20_000

/**
 * Délai au-delà duquel une commande est déclarée non confirmée.
 *
 * Deux secondes : très au-dessus des 150 ms visées, très en dessous du temps
 * qu'on mettrait à ré-appuyer par réflexe.
 */
export const DELAI_ACCUSE_MS = 2000

/** Codes de fermeture après lesquels retenter n'a aucun sens. */
const DEFINITIFS = new Set([4000, 4001, 4002])

interface Attente {
  action: ActionTelecommande
  depart: number
  minuteur: ReturnType<typeof setTimeout>
}

export class RemoteLink {
  private readonly options: OptionsLien
  private socket: SocketLike | null = null
  private _etat: EtatLien = 'connexion'
  private tentatives = 0
  private ferme = false
  private reconnexion: ReturnType<typeof setTimeout> | null = null
  private battement: ReturnType<typeof setInterval> | null = null
  private readonly attentes = new Map<string, Attente>()
  private compteur = 0

  constructor(options: OptionsLien) {
    this.options = options
  }

  get etat(): EtatLien {
    return this._etat
  }

  /** Nombre de commandes parties dont on attend encore la confirmation. */
  get enAttente(): number {
    return this.attentes.size
  }

  ouvrir(): void {
    this.ferme = false
    this.connecter()
  }

  fermer(): void {
    this.ferme = true
    this.annulerReconnexion()
    this.arreterBattement()
    for (const attente of this.attentes.values()) clearTimeout(attente.minuteur)
    this.attentes.clear()
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  // -- Télécommande ------------------------------------------------------

  /**
   * Envoie un geste. Renvoie son identifiant, ou `null` si le fil est coupé.
   *
   * `null` n'est pas un détail d'implémentation : c'est ce que l'interface
   * traduit en « non transmis ». Mettre la commande en file pour la rejouer au
   * retour serait pire — « section suivante » arrivée dix secondes trop tard
   * s'entend, et personne ne l'a demandée à ce moment-là.
   */
  envoyer(action: ActionTelecommande): string | null {
    const id = `c${++this.compteur}`
    if (!this.transmettre({ type: 'commande', id, action })) return null

    const depart = this.maintenant()
    this.attentes.set(id, {
      action,
      depart,
      minuteur: setTimeout(() => {
        this.attentes.delete(id)
        this.options.onNonConfirmee?.(id, action)
      }, DELAI_ACCUSE_MS),
    })
    return id
  }

  // -- Poste principal ---------------------------------------------------

  publier(etat: EtatPublie): void {
    this.transmettre({ type: 'etat', ...etat })
  }

  accuser(id: string): void {
    this.transmettre({ type: 'accuse', id })
  }

  // -- Mécanique ---------------------------------------------------------

  private maintenant(): number {
    return this.options.maintenant?.() ?? Date.now()
  }

  private url(): string {
    const origine =
      this.options.origine ??
      (typeof location !== 'undefined'
        ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`
        : 'ws://localhost')
    const code = this.options.code
    const parametres = new URLSearchParams({
      role: this.options.role,
      code: typeof code === 'function' ? code() : code,
    })
    return `${origine}/api/remote/ws?${parametres}`
  }

  private fabriquer(url: string): SocketLike | null {
    if (this.options.fabrique) return this.options.fabrique(url)
    if (typeof WebSocket === 'undefined') return null
    return new WebSocket(url) as unknown as SocketLike
  }

  private connecter(): void {
    this.annulerReconnexion()
    this.changerEtat(this.tentatives === 0 ? 'connexion' : 'perdu')

    const socket = this.fabriquer(this.url())
    if (socket === null) {
      this.changerEtat('refuse', "Ce navigateur ne sait pas ouvrir de WebSocket")
      return
    }
    this.socket = socket

    socket.onopen = () => {
      this.tentatives = 0
      this.changerEtat('connecte')
      this.demarrerBattement()
    }

    socket.onmessage = (evenement) => {
      let message: MessageEntrant
      try {
        message = JSON.parse(evenement.data)
      } catch {
        // Une trame tronquée par une reconnexion : la perdre est sans
        // conséquence, le prochain état porte tout.
        return
      }
      if (!message || typeof message.type !== 'string') return
      this.recevoir(message)
    }

    socket.onerror = () => {
      // `onclose` suit toujours : c'est là qu'on décide de retenter ou non.
    }

    socket.onclose = (evenement) => {
      this.arreterBattement()
      if (this.socket === socket) this.socket = null
      if (this.ferme) return

      if (DEFINITIFS.has(evenement.code)) {
        this.changerEtat('refuse', evenement.reason || 'Connexion refusée')
        return
      }
      this.changerEtat('perdu')
      this.programmerReconnexion()
    }
  }

  private recevoir(message: MessageEntrant): void {
    if (message.type === 'accuse' && typeof message.id === 'string') {
      const attente = this.attentes.get(message.id)
      if (attente) {
        clearTimeout(attente.minuteur)
        this.attentes.delete(message.id)
        this.options.onLatence?.(this.maintenant() - attente.depart)
      }
    }

    if (message.type === 'refus' && typeof message.id === 'string') {
      const attente = this.attentes.get(message.id)
      if (attente) {
        clearTimeout(attente.minuteur)
        this.attentes.delete(message.id)
      }
    }

    this.options.onMessage?.(message)
  }

  private transmettre(charge: Record<string, unknown>): boolean {
    const socket = this.socket
    if (socket === null || this._etat !== 'connecte') return false
    try {
      socket.send(JSON.stringify(charge))
      return true
    } catch {
      return false
    }
  }

  private changerEtat(etat: EtatLien, raison?: string): void {
    if (this._etat === etat && raison === undefined) return
    this._etat = etat
    this.options.onEtat?.(etat, raison)
  }

  private programmerReconnexion(): void {
    const delai =
      DELAIS_RECONNEXION[Math.min(this.tentatives, DELAIS_RECONNEXION.length - 1)]
    this.tentatives += 1
    this.reconnexion = setTimeout(() => {
      this.reconnexion = null
      if (!this.ferme) this.connecter()
    }, delai)
  }

  private annulerReconnexion(): void {
    if (this.reconnexion !== null) {
      clearTimeout(this.reconnexion)
      this.reconnexion = null
    }
  }

  private demarrerBattement(): void {
    this.arreterBattement()
    if (this.options.role !== 'telecommande') return
    // Un téléphone passe par le Wi-Fi de la salle, parfois par un routeur qui
    // ferme les connexions inactives sans le dire. Vingt secondes de trafic
    // suffisent à ne jamais le découvrir en plein culte.
    this.battement = setInterval(() => {
      this.transmettre({ type: 'ping', id: `p${++this.compteur}` })
    }, PING_MS)
  }

  private arreterBattement(): void {
    if (this.battement !== null) {
      clearInterval(this.battement)
      this.battement = null
    }
  }
}
