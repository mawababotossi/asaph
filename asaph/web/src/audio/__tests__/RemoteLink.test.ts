/**
 * Le fil de la télécommande, éprouvé sur une socket de laboratoire.
 *
 * Ce qui compte n'est pas le cas où tout marche — il tient en trois lignes —
 * mais les trois manières dont un lien réseau ment. Il se coupe et revient : on
 * doit reconnecter. Il est refusé : on ne doit surtout pas insister. Il reste
 * ouvert sans rien transmettre : c'est le pire, parce qu'aucune erreur ne le
 * dit, et c'est exactement ce que le délai de confirmation attrape.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DELAI_ACCUSE_MS,
  DELAIS_RECONNEXION,
  PING_MS,
  RemoteLink,
} from '../RemoteLink'
import type { OptionsLien, SocketLike } from '../RemoteLink'
import { ETAT_VIDE } from '../telecommande'

class FausseSocket implements SocketLike {
  static instances: FausseSocket[] = []

  readyState = 0
  readonly url: string
  readonly envoyes: string[] = []
  fermeture: { code?: number; raison?: string } | null = null

  onopen: ((e: unknown) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null

  // Champ déclaré puis affecté : `erasableSyntaxOnly` interdit la propriété
  // de constructeur abrégée (TS1294).
  constructor(url: string) {
    this.url = url
    FausseSocket.instances.push(this)
  }

  send(donnees: string): void {
    this.envoyes.push(donnees)
  }

  close(code?: number, raison?: string): void {
    this.fermeture = { code, raison }
  }

  // -- Pilotage depuis le test --

  ouvrir(): void {
    this.readyState = 1
    this.onopen?.({})
  }

  recevoir(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  recevoirBrut(donnees: string): void {
    this.onmessage?.({ data: donnees })
  }

  couper(code = 1006, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }

  get charges(): Record<string, unknown>[] {
    return this.envoyes.map((e) => JSON.parse(e))
  }
}

const derniere = () => FausseSocket.instances.at(-1)!

function lien(options: Partial<OptionsLien> = {}) {
  return new RemoteLink({
    role: 'telecommande',
    code: '1234',
    origine: 'ws://poste:8000',
    fabrique: (url) => new FausseSocket(url),
    ...options,
  })
}

beforeEach(() => {
  FausseSocket.instances = []
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ouverture', () => {
  it('demande le rôle et le code dans l’URL', () => {
    lien().ouvrir()

    expect(derniere().url).toBe(
      'ws://poste:8000/api/remote/ws?role=telecommande&code=1234',
    )
  })

  it('annonce l’état à chaque étape', () => {
    const etats: string[] = []
    const l = lien({ onEtat: (etat) => etats.push(etat) })

    // L'état de départ est déjà `connexion` : le lien ne notifie que les
    // changements, et l'interface lit `etat` pour son affichage initial.
    expect(l.etat).toBe('connexion')

    l.ouvrir()
    derniere().ouvrir()

    expect(etats).toEqual(['connecte'])
    expect(l.etat).toBe('connecte')
  })

  it('renonce sur un navigateur sans WebSocket au lieu de boucler', () => {
    const etats: [string, string | undefined][] = []
    // `fabrique` renvoyant null est ce que fait la vraie classe quand
    // `WebSocket` n'existe pas : un refus définitif, sans reconnexion, parce
    // qu'aucune tentative ne fera apparaître l'API.
    const l = new RemoteLink({
      role: 'telecommande',
      code: '1234',
      origine: 'ws://poste:8000',
      fabrique: () => null as unknown as SocketLike,
      onEtat: (etat, raison) => etats.push([etat, raison]),
    })
    l.ouvrir()
    vi.advanceTimersByTime(60_000)

    expect(l.etat).toBe('refuse')
    expect(etats).toEqual([['refuse', 'Ce navigateur ne sait pas ouvrir de WebSocket']])
  })
})

describe('envoi de gestes', () => {
  it('ne prétend pas transmettre avant que le fil soit ouvert', () => {
    const l = lien()
    l.ouvrir()

    expect(l.envoyer('section_suivante')).toBeNull()
    expect(derniere().envoyes).toEqual([])
  })

  it('envoie une commande identifiée', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()

    const id = l.envoyer('boucle')

    expect(id).not.toBeNull()
    expect(derniere().charges[0]).toEqual({ type: 'commande', id, action: 'boucle' })
  })

  it('mesure l’aller-retour complet', () => {
    let horloge = 1000
    const latences: number[] = []
    const l = lien({ maintenant: () => horloge, onLatence: (ms) => latences.push(ms) })
    l.ouvrir()
    derniere().ouvrir()

    const id = l.envoyer('pad')
    horloge = 1087
    derniere().recevoir({ type: 'accuse', id })

    expect(latences).toEqual([87])
    expect(l.enAttente).toBe(0)
  })

  it('signale une commande partie sans jamais revenir', () => {
    // Le fil paraît ouvert, rien n'arrive. Sans ce délai, l'appui semble
    // simplement ne pas avoir été pris en compte, et on ré-appuie.
    const perdues: string[] = []
    const l = lien({ onNonConfirmee: (_id, action) => perdues.push(action) })
    l.ouvrir()
    derniere().ouvrir()

    l.envoyer('section_suivante')
    vi.advanceTimersByTime(DELAI_ACCUSE_MS)

    expect(perdues).toEqual(['section_suivante'])
    expect(l.enAttente).toBe(0)
  })

  it('un refus explicite clôt l’attente sans compter de latence', () => {
    const latences: number[] = []
    const perdues: string[] = []
    const l = lien({
      onLatence: (ms) => latences.push(ms),
      onNonConfirmee: (_id, action) => perdues.push(action),
    })
    l.ouvrir()
    derniere().ouvrir()

    const id = l.envoyer('pad')
    derniere().recevoir({ type: 'refus', id, raison: 'Poste principal absent' })
    vi.advanceTimersByTime(DELAI_ACCUSE_MS * 2)

    expect(latences).toEqual([])
    expect(perdues).toEqual([])
  })

  it('transmet les messages entrants tels quels', () => {
    const recus: unknown[] = []
    const l = lien({ onMessage: (m) => recus.push(m) })
    l.ouvrir()
    derniere().ouvrir()

    derniere().recevoir({ v: 1, type: 'etat', chant: 'Amazing Grace' })

    expect(recus).toEqual([{ v: 1, type: 'etat', chant: 'Amazing Grace' }])
  })

  it('ignore une trame illisible', () => {
    const recus: unknown[] = []
    const l = lien({ onMessage: (m) => recus.push(m) })
    l.ouvrir()
    derniere().ouvrir()

    derniere().recevoirBrut('{tronqué')
    derniere().recevoirBrut('"une chaîne"')
    derniere().recevoir({ type: 'poste', present: true })

    expect(recus).toEqual([{ type: 'poste', present: true }])
  })
})

describe('reconnexion', () => {
  it('retente après une coupure, de plus en plus lentement', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()

    derniere().couper()
    expect(l.etat).toBe('perdu')
    expect(FausseSocket.instances).toHaveLength(1)

    vi.advanceTimersByTime(DELAIS_RECONNEXION[0])
    expect(FausseSocket.instances).toHaveLength(2)

    derniere().couper()
    vi.advanceTimersByTime(DELAIS_RECONNEXION[0])
    expect(FausseSocket.instances).toHaveLength(2)
    vi.advanceTimersByTime(DELAIS_RECONNEXION[1] - DELAIS_RECONNEXION[0])
    expect(FausseSocket.instances).toHaveLength(3)
  })

  it('repart de zéro après une reconnexion réussie', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()
    derniere().couper()
    vi.advanceTimersByTime(DELAIS_RECONNEXION[0])
    derniere().ouvrir()

    derniere().couper()
    vi.advanceTimersByTime(DELAIS_RECONNEXION[0])

    expect(FausseSocket.instances).toHaveLength(3)
    expect(l.etat).toBe('perdu')
  })

  it.each([
    [4000, 'Rôle inconnu'],
    [4001, "Code d'appairage invalide"],
    [4002, 'Un autre poste a pris la main'],
  ])('n’insiste jamais après un refus %i', (code, raison) => {
    const etats: [string, string | undefined][] = []
    const l = lien({ onEtat: (etat, r) => etats.push([etat, r]) })
    l.ouvrir()
    derniere().ouvrir()

    derniere().couper(code, raison)
    vi.advanceTimersByTime(60_000)

    expect(l.etat).toBe('refuse')
    expect(etats.at(-1)).toEqual(['refuse', raison])
    expect(FausseSocket.instances).toHaveLength(1)
  })

  it('fermer volontairement ne déclenche aucune reconnexion', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()

    l.fermer()
    derniere().couper()
    vi.advanceTimersByTime(60_000)

    expect(FausseSocket.instances).toHaveLength(1)
    expect(derniere().fermeture).not.toBeNull()
  })

  it('oublie les commandes en attente en se fermant', () => {
    const perdues: string[] = []
    const l = lien({ onNonConfirmee: (_id, action) => perdues.push(action) })
    l.ouvrir()
    derniere().ouvrir()
    l.envoyer('pad')

    l.fermer()
    vi.advanceTimersByTime(DELAI_ACCUSE_MS * 2)

    expect(perdues).toEqual([])
    expect(l.enAttente).toBe(0)
  })
})

describe('maintien du fil', () => {
  it('la télécommande envoie un ping dans le silence', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()

    vi.advanceTimersByTime(PING_MS)

    expect(derniere().charges.map((c) => c.type)).toEqual(['ping'])
  })

  it('le poste principal n’en a pas besoin', () => {
    // Il parle à localhost : aucun routeur entre les deux pour fermer une
    // connexion inactive.
    const l = lien({ role: 'hote' })
    l.ouvrir()
    derniere().ouvrir()

    vi.advanceTimersByTime(PING_MS * 3)

    expect(derniere().envoyes).toEqual([])
  })

  it('le battement s’arrête avec la connexion', () => {
    const l = lien()
    l.ouvrir()
    derniere().ouvrir()
    derniere().couper()

    vi.advanceTimersByTime(PING_MS * 2)

    expect(derniere().envoyes).toEqual([])
  })
})

describe('côté poste principal', () => {
  it('publie son état et accuse réception', () => {
    const l = lien({ role: 'hote' })
    l.ouvrir()
    derniere().ouvrir()

    l.publier({ ...ETAT_VIDE, chant: '10 000 Reasons', lecture: true })
    l.accuser('c4')

    expect(derniere().charges).toEqual([
      { type: 'etat', ...ETAT_VIDE, chant: '10 000 Reasons', lecture: true },
      { type: 'accuse', id: 'c4' },
    ])
  })

  it('ne publie rien quand le fil est coupé', () => {
    const l = lien({ role: 'hote' })
    l.ouvrir()
    derniere().ouvrir()
    derniere().couper()

    l.publier(ETAT_VIDE)

    expect(derniere().envoyes).toEqual([])
  })
})
