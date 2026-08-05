/**
 * La pédale, sans pédale.
 *
 * Trois octets suffisent à décrire tout ce qu'un pédalier sait dire, et c'est
 * une chance : les cas qui comptent sont ceux qu'on ne peut pas essayer sans
 * matériel — un pédalier qui parle en contrôleur continu plutôt qu'en note, un
 * autre qui émet aussi au relâchement, un troisième qu'on débranche en plein
 * culte.
 */

import { describe, expect, it, vi } from 'vitest'

import { MidiController, signatureDeLAppui } from '../MidiController'
import type { AccesMidiLike, EntreeMidiLike } from '../MidiController'
import type { ActionTelecommande } from '../telecommande'

class EntreeFactice implements EntreeMidiLike {
  readonly id: string
  readonly name: string | null
  onmidimessage: ((e: { data: Uint8Array | number[] }) => void) | null = null

  constructor(id: string, name: string | null = null) {
    this.id = id
    this.name = name
  }

  emettre(...octets: number[]): void {
    this.onmidimessage?.({ data: octets })
  }
}

class AccesFactice implements AccesMidiLike {
  entrees: EntreeFactice[]
  onstatechange: ((e: unknown) => void) | null = null

  constructor(...entrees: EntreeFactice[]) {
    this.entrees = entrees
  }

  get inputs() {
    return { values: () => this.entrees.values() }
  }

  /** Simule un branchement ou un débranchement à chaud. */
  changer(...entrees: EntreeFactice[]): void {
    this.entrees = entrees
    this.onstatechange?.({})
  }
}

async function brancher(acces: AccesFactice, onAction = vi.fn()) {
  const controleur = new MidiController({
    onAction,
    demanderAcces: async () => acces,
  })
  const etat = await controleur.demarrer()
  return { controleur, etat, onAction }
}

describe('lecture des octets', () => {
  it.each([
    ['note enfoncée', [0x90, 36, 100], 'note:1:36'],
    ['note sur le canal 10', [0x99, 38, 64], 'note:10:38'],
    ['contrôleur au maximum', [0xb0, 64, 127], 'cc:1:64'],
    ['contrôleur juste au seuil', [0xb2, 80, 64], 'cc:3:80'],
  ])('%s → %s', (_nom, octets, attendu) => {
    expect(signatureDeLAppui(octets)).toBe(attendu)
  })

  it.each([
    ['relâchement explicite', [0x80, 36, 0]],
    ['note à vélocité nulle', [0x90, 36, 0]],
    ['contrôleur retombé', [0xb0, 64, 0]],
    ['horloge et autres messages système', [0xf8]],
    ['message tronqué', [0x90, 36]],
  ])('ignore : %s', (_nom, octets) => {
    expect(signatureDeLAppui(octets)).toBeNull()
  })

  it('ne déclenche pas deux fois par coup de pied', () => {
    // Le défaut qu'on ne verrait qu'en jouant : appui puis relâchement, deux
    // sections sautées.
    const appui = signatureDeLAppui([0x90, 36, 100])
    const relache = signatureDeLAppui([0x90, 36, 0])

    expect([appui, relache]).toEqual(['note:1:36', null])
  })
})

describe('accès au matériel', () => {
  it('distingue « pas supporté » de « refusé »', async () => {
    const sansApi = new MidiController({ demanderAcces: () => null as never })
    const refuse = new MidiController({
      demanderAcces: () => Promise.reject(new Error('permission refusée')),
    })

    expect(await sansApi.demarrer()).toBe('non_supporte')
    expect(await refuse.demarrer()).toBe('refuse')
  })

  it('liste les appareils branchés', async () => {
    const entrees: { nom: string }[][] = []
    const controleur = new MidiController({
      onEntrees: (liste) => entrees.push(liste),
      demanderAcces: async () =>
        new AccesFactice(new EntreeFactice('a', 'FCB1010'), new EntreeFactice('b')),
    })

    await controleur.demarrer()

    expect(entrees.at(-1)?.map((e) => e.nom)).toEqual(['FCB1010', 'Appareil MIDI'])
  })

  it('suit un branchement à chaud', async () => {
    const acces = new AccesFactice()
    const { controleur, onAction } = await brancher(acces)
    controleur.setMappings({ 'note:1:36': 'boucle' })

    const tardive = new EntreeFactice('tard')
    acces.changer(tardive)
    tardive.emettre(0x90, 36, 100)

    expect(onAction).toHaveBeenCalledWith('boucle', 'note:1:36')
  })

  it('lâche une entrée débranchée', async () => {
    const partante = new EntreeFactice('a')
    const acces = new AccesFactice(partante)
    const { controleur, onAction } = await brancher(acces)
    controleur.setMappings({ 'note:1:36': 'boucle' })

    acces.changer()
    partante.emettre(0x90, 36, 100)

    expect(onAction).not.toHaveBeenCalled()
  })
})

describe('déclenchement', () => {
  it('n’exécute que ce qui est assigné', async () => {
    const entree = new EntreeFactice('a')
    const { controleur, onAction } = await brancher(new AccesFactice(entree))
    controleur.setMappings({ 'note:1:36': 'section_suivante' })

    entree.emettre(0x90, 36, 100)
    entree.emettre(0x90, 37, 100)

    expect(onAction.mock.calls).toEqual([['section_suivante', 'note:1:36']])
  })

  it('arrêter coupe l’écoute', async () => {
    const entree = new EntreeFactice('a')
    const { controleur, onAction } = await brancher(new AccesFactice(entree))
    controleur.setMappings({ 'note:1:36': 'pad' })

    controleur.arreter()
    entree.emettre(0x90, 36, 100)

    expect(onAction).not.toHaveBeenCalled()
  })
})

describe('apprentissage', () => {
  it('capte le prochain appui sans le jouer', async () => {
    // Assigner « prière » à une pédale ne doit pas déclencher la prière.
    const entree = new EntreeFactice('a')
    const { controleur, onAction } = await brancher(new AccesFactice(entree))
    controleur.setMappings({ 'note:1:36': 'boucle' })
    const apprises: string[] = []

    controleur.apprendre((signature) => apprises.push(signature))
    entree.emettre(0x90, 36, 100)

    expect(apprises).toEqual(['note:1:36'])
    expect(onAction).not.toHaveBeenCalled()
  })

  it('ne capte qu’un appui à la fois', async () => {
    const entree = new EntreeFactice('a')
    const { controleur } = await brancher(new AccesFactice(entree))
    const apprises: string[] = []

    controleur.apprendre((s) => apprises.push(s))
    entree.emettre(0x90, 36, 100)
    entree.emettre(0x90, 40, 100)

    expect(apprises).toEqual(['note:1:36'])
    expect(controleur.enApprentissage).toBe(false)
  })

  it('ignore un relâchement pendant l’apprentissage', async () => {
    // Sans cela, le pédalier assignerait la pédale au moment où on lève le pied.
    const entree = new EntreeFactice('a')
    const { controleur } = await brancher(new AccesFactice(entree))
    const apprises: string[] = []

    controleur.apprendre((s) => apprises.push(s))
    entree.emettre(0x80, 36, 0)

    expect(apprises).toEqual([])
    expect(controleur.enApprentissage).toBe(true)
  })

  it('annuler rend la pédale à son geste', async () => {
    const entree = new EntreeFactice('a')
    const { controleur, onAction } = await brancher(new AccesFactice(entree))
    const mappings: Record<string, ActionTelecommande> = { 'note:1:36': 'pad' }
    controleur.setMappings(mappings)

    controleur.apprendre(() => {})
    controleur.annulerApprentissage()
    entree.emettre(0x90, 36, 100)

    expect(onAction).toHaveBeenCalledWith('pad', 'note:1:36')
  })
})
