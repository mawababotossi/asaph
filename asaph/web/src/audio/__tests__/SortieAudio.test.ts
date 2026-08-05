/**
 * La sortie audio, et les deux façons dont elle disparaît.
 *
 * Ces tests décrivent des situations de scène : un casque débranché en plein
 * chant, un contexte endormi par une mise en veille, une machine sans carte
 * son. Aucun ne vérifie de son — ils vérifient qu'on le **remarque**, ce qui
 * est précisément ce que le navigateur ne fait pas tout seul.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SORTIE_INCONNUE,
  lireSortie,
  surveillerLaSortie,
} from '../SortieAudio'
import type { ContexteLike, PeripheriquesLike, Sortie } from '../SortieAudio'

// ---------------------------------------------------------------------------
// Doublures
// ---------------------------------------------------------------------------

class ContexteFactice implements ContexteLike {
  state = 'running'
  sinkId?: string
  resumeCalls = 0
  refuse = false
  private readonly abonnes = new Set<() => void>()

  resume = async (): Promise<void> => {
    this.resumeCalls += 1
    if (this.refuse) throw new Error('refusé')
    this.passerA('running')
  }

  addEventListener = (type: string, handler: () => void): void => {
    if (type === 'statechange') this.abonnes.add(handler)
  }

  removeEventListener = (_type: string, handler: () => void): void => {
    this.abonnes.delete(handler)
  }

  passerA(etat: string): void {
    this.state = etat
    this.abonnes.forEach((h) => h())
  }

  get abonnements(): number {
    return this.abonnes.size
  }
}

function appareil(deviceId: string, label: string, kind = 'audiooutput'): MediaDeviceInfo {
  return { deviceId, label, kind, groupId: 'g', toJSON: () => ({}) } as MediaDeviceInfo
}

class PeripheriquesFactices implements PeripheriquesLike {
  liste: MediaDeviceInfo[] = []
  echoue = false
  private readonly abonnes = new Set<() => void>()

  enumerateDevices = async (): Promise<MediaDeviceInfo[]> => {
    if (this.echoue) throw new Error('permission refusée')
    return this.liste
  }

  addEventListener = (type: string, handler: () => void): void => {
    if (type === 'devicechange') this.abonnes.add(handler)
  }

  removeEventListener = (_type: string, handler: () => void): void => {
    this.abonnes.delete(handler)
  }

  debrancher(): void {
    this.abonnes.forEach((h) => h())
  }

  get abonnements(): number {
    return this.abonnes.size
  }
}

/** Laisse tourner les promesses lancées par les gestionnaires d'évènements. */
const respirer = () => new Promise((resolve) => setTimeout(resolve, 0))

// ---------------------------------------------------------------------------
// Lecture ponctuelle
// ---------------------------------------------------------------------------

describe('lireSortie', () => {
  let peripheriques: PeripheriquesFactices

  beforeEach(() => {
    peripheriques = new PeripheriquesFactices()
  })

  it('nomme la sortie désignée par sinkId quand le navigateur la donne', async () => {
    peripheriques.liste = [
      appareil('default', 'Haut-parleurs internes'),
      appareil('usb-1', 'Focusrite Scarlett'),
    ]
    const contexte = new ContexteFactice()
    contexte.sinkId = 'usb-1'

    expect(await lireSortie(contexte, peripheriques)).toEqual({
      etat: 'active',
      nom: 'Focusrite Scarlett',
      nombre: 2,
    })
  })

  it('retombe sur le périphérique par défaut sans sinkId', async () => {
    peripheriques.liste = [appareil('usb-1', 'Focusrite'), appareil('default', 'Interne')]

    const sortie = await lireSortie(new ContexteFactice(), peripheriques)

    expect(sortie.nom).toBe('Interne')
  })

  it('prend le premier périphérique quand aucun ne se dit par défaut', async () => {
    peripheriques.liste = [appareil('a', 'HDMI'), appareil('b', 'Casque')]

    expect((await lireSortie(new ContexteFactice(), peripheriques)).nom).toBe('HDMI')
  })

  it('ignore les entrées : une sortie audio n’est pas un micro', async () => {
    peripheriques.liste = [
      appareil('mic', 'Micro USB', 'audioinput'),
      appareil('default', 'Enceintes'),
    ]

    const sortie = await lireSortie(new ContexteFactice(), peripheriques)

    expect(sortie).toEqual({ etat: 'active', nom: 'Enceintes', nombre: 1 })
  })

  it('rend un nom nul plutôt qu’une chaîne vide sans permission', async () => {
    // Sans permission microphone, le navigateur renvoie des libellés vides.
    // Ce n'est pas une panne, et l'afficher tel quel donnerait une case
    // « sortie audio » vide, donc inquiétante pour rien.
    peripheriques.liste = [appareil('default', '')]

    const sortie = await lireSortie(new ContexteFactice(), peripheriques)

    expect(sortie).toEqual({ etat: 'active', nom: null, nombre: 1 })
  })

  it('survit à une énumération refusée', async () => {
    peripheriques.echoue = true

    expect(await lireSortie(new ContexteFactice(), peripheriques)).toEqual({
      etat: 'active',
      nom: null,
      nombre: 0,
    })
  })

  it('compte zéro sortie sur une machine sans carte son', async () => {
    expect((await lireSortie(new ContexteFactice(), peripheriques)).nombre).toBe(0)
  })

  it('dit « inconnue » tant qu’aucun contexte n’existe', async () => {
    peripheriques.liste = [appareil('default', 'Enceintes')]

    expect((await lireSortie(null, peripheriques)).etat).toBe('inconnue')
  })

  it('traduit chaque état de contexte', async () => {
    const contexte = new ContexteFactice()
    const etats: Record<string, string> = {
      running: 'active',
      suspended: 'suspendue',
      interrupted: 'suspendue',
      closed: 'perdue',
    }

    for (const [brut, attendu] of Object.entries(etats)) {
      contexte.state = brut
      expect((await lireSortie(contexte, peripheriques)).etat).toBe(attendu)
    }
  })

  it('fonctionne sans API de périphériques du tout', async () => {
    expect(await lireSortie(new ContexteFactice(), null)).toEqual({
      etat: 'active',
      nom: null,
      nombre: 0,
    })
  })
})

// ---------------------------------------------------------------------------
// Surveillance
// ---------------------------------------------------------------------------

describe('surveillerLaSortie', () => {
  let contexte: ContexteFactice
  let peripheriques: PeripheriquesFactices
  let vues: Sortie[]
  let reveils: number

  beforeEach(() => {
    contexte = new ContexteFactice()
    peripheriques = new PeripheriquesFactices()
    peripheriques.liste = [appareil('default', 'Enceintes')]
    vues = []
    reveils = 0
  })

  const surveiller = (contexteCourant: () => ContexteLike | null = () => contexte) =>
    surveillerLaSortie({
      contexte: contexteCourant,
      peripheriques,
      onChange: (s) => vues.push(s),
      onReveil: () => {
        reveils += 1
      },
    })

  it('annonce la sortie au démarrage', async () => {
    const surveillance = surveiller()
    await respirer()

    expect(vues).toEqual([{ etat: 'active', nom: 'Enceintes', nombre: 1 }])
    surveillance.arreter()
  })

  it('ne redit pas deux fois la même chose', async () => {
    const surveillance = surveiller()
    await respirer()
    peripheriques.debrancher()
    await respirer()

    expect(vues).toHaveLength(1)
    surveillance.arreter()
  })

  it('signale le changement de périphérique', async () => {
    const surveillance = surveiller()
    await respirer()

    peripheriques.liste = [appareil('default', 'Casque Sennheiser')]
    peripheriques.debrancher()
    await respirer()

    expect(vues.map((v) => v.nom)).toEqual(['Enceintes', 'Casque Sennheiser'])
    surveillance.arreter()
  })

  it('réveille un contexte endormi et le dit', async () => {
    const surveillance = surveiller()
    await respirer()

    contexte.passerA('suspended')
    await respirer()

    expect(contexte.resumeCalls).toBe(1)
    expect(reveils).toBe(1)
    // Le contexte est reparti : l'état final annoncé reste « active », et
    // aucun bandeau de panne ne doit rester affiché.
    expect(vues.at(-1)?.etat).toBe('active')
    surveillance.arreter()
  })

  it('réveille aussi un contexte interrompu — le cas iOS', async () => {
    const surveillance = surveiller()
    await respirer()

    contexte.passerA('interrupted')
    await respirer()

    expect(contexte.resumeCalls).toBe(1)
    surveillance.arreter()
  })

  it('annonce « suspendue » quand le réveil est refusé', async () => {
    contexte.refuse = true
    const surveillance = surveiller()
    await respirer()

    contexte.passerA('suspended')
    await respirer()

    expect(vues.at(-1)?.etat).toBe('suspendue')
    expect(reveils).toBe(0)
    surveillance.arreter()
  })

  it('tente le réveil quand le casque est débranché', async () => {
    // Selon la plateforme, débrancher endort le contexte ou non. Tenter dans
    // les deux cas coûte un appel sans effet et évite de deviner.
    const surveillance = surveiller()
    await respirer()

    contexte.state = 'suspended'
    peripheriques.debrancher()
    await respirer()

    expect(contexte.resumeCalls).toBe(1)
    expect(vues.at(-1)?.etat).toBe('active')
    surveillance.arreter()
  })

  it('annonce « perdue » sur un contexte fermé sans tenter de le réveiller', async () => {
    const surveillance = surveiller()
    await respirer()

    contexte.passerA('closed')
    await respirer()

    expect(contexte.resumeCalls).toBe(0)
    expect(vues.at(-1)?.etat).toBe('perdue')
    surveillance.arreter()
  })

  it('s’attache au contexte né après le démarrage', async () => {
    // Tone ne crée son contexte qu'au premier son : sans `rattacher`, la
    // surveillance resterait branchée sur rien pour toute la session.
    let courant: ContexteLike | null = null
    const surveillance = surveiller(() => courant)
    await respirer()

    // Le périphérique est déjà nommable — c'est le contexte qui manque.
    expect(vues.at(-1)).toEqual({ etat: 'inconnue', nom: 'Enceintes', nombre: 1 })
    expect(SORTIE_INCONNUE.etat).toBe('inconnue')

    courant = contexte
    surveillance.rattacher()
    await respirer()

    expect(vues.at(-1)?.etat).toBe('active')

    contexte.passerA('suspended')
    await respirer()

    expect(contexte.resumeCalls).toBe(1)
    surveillance.arreter()
  })

  it('ne s’abonne pas deux fois au même contexte', async () => {
    const surveillance = surveiller()
    surveillance.rattacher()
    surveillance.rattacher()
    await respirer()

    expect(contexte.abonnements).toBe(1)
    surveillance.arreter()
  })

  it('coupe tous ses abonnements à l’arrêt', async () => {
    const surveillance = surveiller()
    await respirer()

    surveillance.arreter()

    expect(contexte.abonnements).toBe(0)
    expect(peripheriques.abonnements).toBe(0)
  })

  it('ne publie plus rien après l’arrêt', async () => {
    const surveillance = surveiller()
    await respirer()
    surveillance.arreter()

    peripheriques.liste = [appareil('default', 'Autre chose')]
    peripheriques.debrancher()
    await respirer()

    expect(vues).toHaveLength(1)
  })

  it('rattacher après l’arrêt ne réveille rien', async () => {
    const surveillance = surveiller()
    await respirer()
    surveillance.arreter()

    surveillance.rattacher()
    await respirer()

    expect(contexte.abonnements).toBe(0)
  })

  it('fonctionne sans API de périphériques', async () => {
    const surveillance = surveillerLaSortie({
      contexte: () => contexte,
      peripheriques: null,
      onChange: (s) => vues.push(s),
    })
    await respirer()

    expect(vues.at(-1)).toEqual({ etat: 'active', nom: null, nombre: 0 })
    surveillance.arreter()
  })

  it('n’exige pas de rappel de réveil', async () => {
    const surveillance = surveillerLaSortie({
      contexte: () => contexte,
      peripheriques,
      onChange: (s) => vues.push(s),
    })
    await respirer()

    expect(() => contexte.passerA('suspended')).not.toThrow()
    await respirer()
    surveillance.arreter()
  })

  it('utilise `navigator.mediaDevices` quand rien n’est injecté', async () => {
    const natif = new PeripheriquesFactices()
    natif.liste = [appareil('default', 'Sortie système')]
    vi.stubGlobal('navigator', { mediaDevices: natif })

    const surveillance = surveillerLaSortie({
      contexte: () => contexte,
      onChange: (s) => vues.push(s),
    })
    await respirer()

    expect(vues.at(-1)?.nom).toBe('Sortie système')
    surveillance.arreter()
    vi.unstubAllGlobals()
  })
})
