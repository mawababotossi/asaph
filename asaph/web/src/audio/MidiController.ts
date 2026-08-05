/**
 * La pédale sous le pied.
 *
 * Un pédalier MIDI envoie trois octets et n'a aucune idée de ce qu'ils veulent
 * dire. Deux modèles de la même marque n'émettent pas la même chose ; certains
 * envoient une note, d'autres un contrôleur continu, et à peu près tous en
 * profitent pour émettre aussi au relâchement. D'où les deux règles de ce
 * fichier, qui sont tout ce qu'il fait vraiment.
 *
 * On identifie un geste par une signature (`note:1:36`) plutôt que par un
 * numéro : c'est ce qui permet à l'apprentissage — « appuyez sur la pédale à
 * assigner » — de marcher avec n'importe quel matériel, sans table de
 * correspondance par modèle qu'il faudrait tenir à jour.
 *
 * On ne déclenche qu'à l'appui. Un pédalier qui émet aussi au relâchement
 * ferait sinon deux sauts de section par coup de pied — défaut qu'on ne
 * remarque qu'en jouant, et qu'on n'a pas envie de remarquer là.
 *
 * Ni React, ni Zustand, ni le store : c'est la tranche `remoteSlice` qui relie
 * les signatures aux gestes, et elle le fait avec le même `executerAction` que
 * le téléphone.
 */

import type { ActionTelecommande } from './telecommande'

/** `note:<canal>:<numéro>` ou `cc:<canal>:<numéro>`. Les canaux comptent de 1. */
export type SignatureMidi = string

export type EtatMidi = 'inconnu' | 'actif' | 'non_supporte' | 'refuse'

export interface EntreeMidi {
  id: string
  nom: string
}

/** Le strict nécessaire d'une entrée Web MIDI — de quoi en fabriquer une fausse. */
export interface EntreeMidiLike {
  id: string
  name?: string | null
  manufacturer?: string | null
  onmidimessage: ((evenement: { data: Uint8Array | number[] }) => void) | null
}

export interface AccesMidiLike {
  inputs: { values(): Iterable<EntreeMidiLike> }
  onstatechange: ((evenement: unknown) => void) | null
}

export interface OptionsMidi {
  /** Ce qu'on fait d'un geste reconnu. */
  onAction?: (action: ActionTelecommande, signature: SignatureMidi) => void
  /** La liste des appareils, à chaque branchement ou débranchement. */
  onEntrees?: (entrees: EntreeMidi[]) => void
  /** Demande d'accès — remplacée dans les tests. */
  demanderAcces?: () => Promise<AccesMidiLike>
}

/** Seuil au-dessus duquel un contrôleur continu vaut « appuyé ». */
const SEUIL_CC = 64

const NOTE_ON = 0x90
const NOTE_OFF = 0x80
const CONTROLE = 0xb0

/**
 * Traduit trois octets MIDI en signature, ou `null` si ce n'est pas un appui.
 *
 * Exporté parce que c'est la seule vraie logique du fichier, et que la tester
 * sans matériel vaut mieux que de la tester avec.
 */
export function signatureDeLAppui(donnees: Uint8Array | number[]): SignatureMidi | null {
  if (donnees.length < 3) return null

  const statut = donnees[0] & 0xf0
  const canal = (donnees[0] & 0x0f) + 1
  const numero = donnees[1]
  const valeur = donnees[2]

  if (statut === NOTE_ON) {
    // Vélocité nulle : la façon standard d'écrire un relâchement.
    return valeur > 0 ? `note:${canal}:${numero}` : null
  }
  if (statut === NOTE_OFF) return null
  if (statut === CONTROLE) {
    return valeur >= SEUIL_CC ? `cc:${canal}:${numero}` : null
  }
  return null
}

export class MidiController {
  private readonly options: OptionsMidi
  private acces: AccesMidiLike | null = null
  private mappings: Record<SignatureMidi, ActionTelecommande> = {}
  private apprenant: ((signature: SignatureMidi) => void) | null = null
  private branchees: EntreeMidiLike[] = []

  constructor(options: OptionsMidi = {}) {
    this.options = options
  }

  /**
   * Demande l'accès et se met à l'écoute.
   *
   * Le résultat est un diagnostic, pas un booléen : « Safari ne sait pas faire »
   * et « vous avez refusé la permission » appellent des phrases différentes à
   * l'écran, et l'une des deux se corrige d'un clic.
   */
  async demarrer(): Promise<EtatMidi> {
    const promesse = this.options.demanderAcces
      ? this.options.demanderAcces()
      : // Safari ne fournit pas l'API du tout : c'est une absence, pas un refus,
        // et la phrase à afficher n'est pas la même.
        typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator
        ? (navigator.requestMIDIAccess({
            sysex: false,
          }) as unknown as Promise<AccesMidiLike>)
        : null

    if (promesse === null) return 'non_supporte'

    let acces: AccesMidiLike
    try {
      acces = await promesse
    } catch {
      // Permission refusée, ou contexte non sécurisé (http:// sur une autre
      // machine que localhost). Les deux se présentent pareil.
      return 'refuse'
    }

    this.acces = acces
    acces.onstatechange = () => this.rebrancher()
    this.rebrancher()
    return 'actif'
  }

  arreter(): void {
    for (const entree of this.branchees) entree.onmidimessage = null
    this.branchees = []
    if (this.acces) this.acces.onstatechange = null
    this.acces = null
    this.apprenant = null
  }

  setMappings(mappings: Record<SignatureMidi, ActionTelecommande>): void {
    this.mappings = { ...mappings }
  }

  /**
   * Entre en apprentissage : la prochaine signature part au rappel.
   *
   * Rien n'est déclenché pendant ce temps — appuyer sur la pédale qu'on est en
   * train d'assigner ne doit pas faire sauter une section.
   */
  apprendre(rappel: (signature: SignatureMidi) => void): void {
    this.apprenant = rappel
  }

  /** Sort de l'apprentissage : les appuis redeviennent des gestes. */
  annulerApprentissage(): void {
    this.apprenant = null
  }

  /** Vrai tant qu'on attend un appui à assigner. */
  get enApprentissage(): boolean {
    return this.apprenant !== null
  }

  private rebrancher(): void {
    for (const entree of this.branchees) entree.onmidimessage = null
    this.branchees = this.acces ? [...this.acces.inputs.values()] : []

    for (const entree of this.branchees) {
      entree.onmidimessage = (evenement) => this.recevoir(evenement.data)
    }

    this.options.onEntrees?.(
      this.branchees.map((entree) => ({
        id: entree.id,
        nom: entree.name || entree.manufacturer || 'Appareil MIDI',
      })),
    )
  }

  private recevoir(donnees: Uint8Array | number[]): void {
    const signature = signatureDeLAppui(donnees)
    if (signature === null) return

    if (this.apprenant) {
      const rappel = this.apprenant
      this.apprenant = null
      rappel(signature)
      return
    }

    const action = this.mappings[signature]
    if (action) this.options.onAction?.(action, signature)
  }
}
