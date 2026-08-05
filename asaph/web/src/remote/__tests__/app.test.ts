/**
 * La page que tient le musicien.
 *
 * Elle n'a pas de logique métier — le poste principal fait tout — et c'est
 * précisément pour cela que ces tests portent tous sur la même question :
 * est-ce que l'écran dit la vérité ? Un bouton qui paraît avoir marché alors
 * que rien n'est parti est le seul défaut vraiment coûteux ici, parce qu'on ne
 * le découvre qu'en ne l'entendant pas.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { demarrer } from '../app'
import type { RappelsLien } from '../app'
import type { RemoteLink } from '../../audio/RemoteLink'
import { ETAT_VIDE } from '../../audio/telecommande'
import type { ActionTelecommande } from '../../audio/telecommande'

class LienFactice {
  readonly envoyes: ActionTelecommande[] = []
  ouvert = false
  ferme = false
  /** Ce que rendra le prochain `envoyer` : un identifiant, ou rien. */
  transmet = true

  private compteur = 0

  ouvrir(): void {
    this.ouvert = true
  }

  fermer(): void {
    this.ferme = true
  }

  envoyer(action: ActionTelecommande): string | null {
    if (!this.transmet) return null
    this.envoyes.push(action)
    return `c${++this.compteur}`
  }
}

let racine: HTMLElement
let lien: LienFactice
let rappels: RappelsLien
let stockage: Map<string, string>
let demonter: () => void

function monter(recherche = '') {
  demonter = demarrer(racine, {
    parametres: new URLSearchParams(recherche),
    vibrer: () => {},
    stockage: {
      getItem: (cle) => stockage.get(cle) ?? null,
      setItem: (cle, valeur) => void stockage.set(cle, valeur),
      removeItem: (cle) => void stockage.delete(cle),
    },
    creerLien: (_code, r) => {
      rappels = r
      return lien as unknown as RemoteLink
    },
  })
}

const touche = (action: ActionTelecommande) =>
  racine.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!

const texte = (selecteur: string) =>
  racine.querySelector(selecteur)?.textContent ?? null

beforeEach(() => {
  vi.useFakeTimers()
  racine = document.createElement('div')
  document.body.append(racine)
  lien = new LienFactice()
  stockage = new Map()
  demonter = () => {}
})

afterEach(() => {
  demonter()
  racine.remove()
  vi.useRealTimers()
})

describe('appairage', () => {
  it('réclame un code quand on arrive les mains vides', () => {
    monter()

    expect(racine.querySelector('.appairage')).not.toBeNull()
    expect(racine.querySelector('.grille')).toBeNull()
  })

  it('passe directement aux boutons quand le QR porte le code', () => {
    monter('?c=4821')

    expect(racine.querySelector('.grille')).not.toBeNull()
    expect(lien.ouvert).toBe(true)
    expect(stockage.get('asaph.telecommande.code')).toBe('4821')
  })

  it('se souvient du code d’une fois sur l’autre', () => {
    // Recharger la page au milieu d'un culte ne doit pas obliger à retrouver le
    // poste pour relire le code.
    stockage.set('asaph.telecommande.code', '1234')

    monter()

    expect(racine.querySelector('.grille')).not.toBeNull()
  })

  it('refuse un code qui n’a pas la bonne forme', () => {
    monter()
    const champ = racine.querySelector('input')!
    champ.value = '12'

    racine.querySelector('form')!.dispatchEvent(new Event('submit'))

    expect(racine.querySelector('.grille')).toBeNull()
    expect(texte('.erreur')).toContain('quatre chiffres')
  })

  it('accepte un code valide et l’enregistre', () => {
    monter()
    const champ = racine.querySelector('input')!
    champ.value = '4821'

    racine.querySelector('form')!.dispatchEvent(new Event('submit'))

    expect(racine.querySelector('.grille')).not.toBeNull()
    expect(stockage.get('asaph.telecommande.code')).toBe('4821')
  })
})

describe('les quatre touches', () => {
  beforeEach(() => monter('?c=4821'))

  it('propose exactement les gestes de scène', () => {
    const actions = [...racine.querySelectorAll('[data-action]')].map(
      (b) => (b as HTMLElement).dataset.action,
    )

    expect(actions).toEqual(['section_suivante', 'doux_plein', 'boucle', 'pad'])
  })

  it('envoie le geste au poste', () => {
    touche('boucle').click()

    expect(lien.envoyes).toEqual(['boucle'])
  })

  it('confirme quand le poste accuse réception', () => {
    touche('pad').click()

    rappels.onMessage({ type: 'accuse', id: 'c1' })

    expect(touche('pad').dataset.retour).toBe('ok')
  })

  it('dénonce un geste qui n’est jamais revenu', () => {
    touche('section_suivante').click()

    rappels.onNonConfirmee('c1', 'section_suivante')

    expect(touche('section_suivante').dataset.retour).toBe('ko')
    expect(touche('section_suivante').textContent).toContain('non transmis')
  })

  it('dénonce aussi un refus explicite du serveur', () => {
    touche('boucle').click()

    rappels.onMessage({ type: 'refus', id: 'c1', raison: 'Poste principal absent' })

    expect(touche('boucle').dataset.retour).toBe('ko')
  })

  it('dit tout de suite qu’un appui hors connexion n’est pas parti', () => {
    // Ni file d'attente, ni rejeu : « section suivante » remise dix secondes
    // plus tard tomberait au milieu d'un couplet.
    lien.transmet = false

    touche('pad').click()

    expect(lien.envoyes).toEqual([])
    expect(touche('pad').dataset.retour).toBe('ko')
  })

  it('efface la confirmation après un instant', () => {
    touche('pad').click()
    rappels.onMessage({ type: 'accuse', id: 'c1' })

    vi.advanceTimersByTime(1000)

    expect(touche('pad').dataset.retour).toBeUndefined()
  })
})

describe('ce que la page affiche du culte', () => {
  beforeEach(() => monter('?c=4821'))

  it('montre le chant et la section', () => {
    rappels.onMessage({ type: 'etat', ...ETAT_VIDE, chant: 'Amazing Grace', section: 'Pont' })

    expect(texte('.chant')).toBe('Amazing Grace')
    expect(texte('.section')).toBe('Pont')
  })

  it('allume les bascules enclenchées sur le poste', () => {
    rappels.onMessage({ type: 'etat', ...ETAT_VIDE, boucle: true, pad: false })

    expect(touche('boucle').dataset.on).toBe('1')
    expect(touche('pad').dataset.on).toBe('0')
    // « Section suivante » n'est pas une bascule : rien à allumer.
    expect(touche('section_suivante').dataset.on).toBeUndefined()
  })

  it('affiche la latence mesurée', () => {
    rappels.onLatence(87.4)

    expect(racine.querySelector('.pied')!.textContent).toContain('87 ms')
  })

  it('lève un bandeau quand le fil tombe', () => {
    rappels.onEtat('perdu')

    const bandeau = racine.querySelector<HTMLElement>('.bandeau')!
    expect(bandeau.hidden).toBe(false)
    expect(bandeau.textContent).toContain('Connexion perdue')
  })

  it('range le bandeau quand le fil revient', () => {
    rappels.onEtat('perdu')
    rappels.onEtat('connecte')

    expect(racine.querySelector<HTMLElement>('.bandeau')!.hidden).toBe(true)
  })

  it('renvoie à l’appairage sur un code refusé, et oublie celui qui ne marche pas', () => {
    rappels.onEtat('refuse', "Code d'appairage invalide")

    expect(racine.querySelector('.appairage')).not.toBeNull()
    expect(texte('.erreur')).toBe("Code d'appairage invalide")
    expect(stockage.has('asaph.telecommande.code')).toBe(false)
    expect(lien.ferme).toBe(true)
  })
})

describe('démontage', () => {
  it('referme le fil et vide la page', () => {
    monter('?c=4821')

    demonter()

    expect(lien.ferme).toBe(true)
    expect(racine.children).toHaveLength(0)
  })
})
