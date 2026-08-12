/**
 * La télécommande : quatre boutons et de quoi savoir qu'ils servent à quelque chose.
 *
 * Aucun cadriciel. Ce n'est pas de l'austérité : la page est servie à un
 * téléphone qui vient de scanner un QR code, souvent sur le Wi-Fi partagé d'une
 * salle, parfois un Android de 2019 — et React seul y coûterait plus que le
 * budget entier fixé pour cette page. Quatre boutons et une WebSocket ne
 * réclament pas de rendu réactif ; ils réclament de s'afficher tout de suite.
 *
 * Deux partis pris méritent d'être dits.
 *
 * Chaque appui est confirmé ou dénoncé. L'accusé de réception vient du poste
 * principal, pas du serveur : quand la pastille passe au vert, le geste a
 * vraiment été exécuté. S'il ne revient pas, la touche vire à l'orange. C'est
 * la seule façon de distinguer « fait » de « le fil a l'air ouvert », et sans
 * elle on ré-appuie — deux fois — au mauvais moment.
 *
 * Rien n'est mis en file d'attente. Une commande émise hors connexion est
 * refusée à l'écran, pas gardée pour plus tard : « section suivante » rejouée
 * dix secondes après le retour du Wi-Fi tomberait au milieu d'un couplet, et
 * personne ne l'aurait demandée à ce moment-là.
 */

import { RemoteLink } from '../audio/RemoteLink'
import type { EtatLien } from '../audio/RemoteLink'
import { ETAT_VIDE, LIBELLES } from '../audio/telecommande'
import type { ActionTelecommande, EtatPublie } from '../audio/telecommande'

/** Les quatre gestes de la scène. L'ordre est celui de la grille, lu en Z. */
const TOUCHES: ActionTelecommande[] = [
  'section_suivante',
  'doux_plein',
  'boucle',
  'pad',
]

/** Les bascules dont l'état vient du poste. `section_suivante` n'en est pas une. */
const BASCULES: Partial<Record<ActionTelecommande, keyof EtatPublie>> = {
  doux_plein: 'doux',
  boucle: 'boucle',
  pad: 'pad',
}

const CLE_CODE = 'asaph.telecommande.code'

/** Durée d'affichage de la confirmation sur une touche, en millisecondes. */
const RETOUR_MS = 600

const MESSAGES: Record<EtatLien, string | null> = {
  connexion: 'Connexion au poste…',
  connecte: null,
  perdu: 'Connexion perdue — reprise en cours',
  refuse: null, // porté par la raison du serveur
}

export interface OptionsTelecommande {
  /** Fabrique du lien — remplacée dans les tests. */
  creerLien?: (code: string, rappels: RappelsLien) => RemoteLink
  stockage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** Recherche de l'URL courante (`?c=1234`). */
  parametres?: URLSearchParams
  vibrer?: (ms: number) => void
}

export interface RappelsLien {
  onEtat: (etat: EtatLien, raison?: string) => void
  onMessage: (message: { type: string; [champ: string]: unknown }) => void
  onLatence: (ms: number) => void
  onNonConfirmee: (id: string, action: ActionTelecommande) => void
}

function element<K extends keyof HTMLElementTagNameMap>(
  balise: K,
  classe?: string,
  texte?: string,
): HTMLElementTagNameMap[K] {
  const noeud = document.createElement(balise)
  if (classe) noeud.className = classe
  if (texte !== undefined) noeud.textContent = texte
  return noeud
}

function stockageDisponible(
  fourni?: OptionsTelecommande['stockage'],
): OptionsTelecommande['stockage'] | null {
  if (fourni) return fourni
  try {
    // Safari en navigation privée lève à la lecture. Retenir le code est un
    // confort, pas une condition de fonctionnement.
    localStorage.getItem(CLE_CODE)
    return localStorage
  } catch {
    return null
  }
}

/**
 * Empêche l'écran de s'éteindre tant que la page est visible.
 *
 * Une télécommande dont l'écran s'éteint au bout de trente secondes n'est pas
 * une télécommande. L'API n'existe pas partout ; son absence ne coûte qu'un
 * réveil de plus.
 */
function tenirLEcranAllume(): () => void {
  type Verrou = { release: () => Promise<void> }
  const api = (navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<Verrou> }
  }).wakeLock
  if (!api) return () => {}

  let verrou: Verrou | null = null
  let abandonne = false

  const demander = () => {
    if (abandonne || document.visibilityState !== 'visible') return
    void api.request('screen').then(
      (obtenu) => {
        if (abandonne) void obtenu.release()
        else verrou = obtenu
      },
      () => {},
    )
  }

  // Le verrou est perdu dès que la page passe en arrière-plan : le reprendre au
  // retour est ce qui le rend utile sur toute la durée d'un culte.
  document.addEventListener('visibilitychange', demander)
  demander()

  return () => {
    abandonne = true
    document.removeEventListener('visibilitychange', demander)
    void verrou?.release()
  }
}

// ---------------------------------------------------------------------------
// Écran d'appairage
// ---------------------------------------------------------------------------

function ecranAppairage(
  racine: HTMLElement,
  message: string | null,
  onCode: (code: string) => void,
): () => void {
  racine.replaceChildren()

  const vue = element('form', 'appairage')
  const titre = element('h1', undefined, 'Télécommande Asaph')
  const explication = element(
    'p',
    undefined,
    'Entrez le code affiché sur le poste, dans PRÉPARER, panneau Télécommande.',
  )
  const champ = element('input')
  champ.type = 'text'
  champ.inputMode = 'numeric'
  champ.autocomplete = 'off'
  champ.maxLength = 4
  champ.setAttribute('aria-label', "Code d'appairage")
  const erreur = element('p', 'erreur', message ?? '')
  const valider = element('button', undefined, 'Connecter')
  valider.type = 'submit'

  vue.append(titre, explication, champ, erreur, valider)
  racine.append(vue)
  champ.focus()

  const soumettre = (e: Event) => {
    e.preventDefault()
    const code = champ.value.trim()
    if (!/^\d{4}$/.test(code)) {
      erreur.textContent = 'Le code fait quatre chiffres.'
      return
    }
    onCode(code)
  }

  vue.addEventListener('submit', soumettre)
  return () => vue.removeEventListener('submit', soumettre)
}

// ---------------------------------------------------------------------------
// Écran de commande
// ---------------------------------------------------------------------------

interface Commande {
  vue: HTMLElement
  montrerEtat: (etat: EtatPublie) => void
  montrerLien: (etat: EtatLien, raison?: string) => void
  montrerLatence: (ms: number) => void
  retour: (action: ActionTelecommande, ok: boolean) => void
  detruire: () => void
}

function ecranCommande(
  racine: HTMLElement,
  onGeste: (action: ActionTelecommande) => void,
): Commande {
  racine.replaceChildren()

  const vue = element('div', 'ecran')
  const entete = element('header', 'entete')
  const chant = element('div', 'chant', '—')
  const section = element('div', 'section', '')
  entete.append(chant, section)

  const bandeau = element('div', 'bandeau')
  bandeau.hidden = true
  bandeau.setAttribute('role', 'status')

  // Les paroles de la section en cours. Zone de lecture seule, sans le moindre
  // bouton : la télécommande garde ses quatre touches, elle n'en gagne pas une
  // cinquième pour afficher ou masquer le texte. Quand il n'y en a pas, la zone
  // disparaît et la page redevient celle d'avant le Lot 10.
  const paroles = element('section', 'paroles')
  paroles.hidden = true
  paroles.setAttribute('aria-live', 'polite')

  const grille = element('main', 'grille')
  const touches = new Map<ActionTelecommande, HTMLButtonElement>()
  const minuteurs = new Map<ActionTelecommande, ReturnType<typeof setTimeout>>()

  for (const action of TOUCHES) {
    const bouton = element('button', 'touche')
    bouton.type = 'button'
    bouton.dataset.action = action
    bouton.append(
      element('span', undefined, LIBELLES[action]),
      element('span', 'mention', ''),
    )
    bouton.addEventListener('click', () => onGeste(action))
    grille.append(bouton)
    touches.set(action, bouton)
  }

  const pied = element('footer', 'pied')
  const pastille = element('span', 'pastille')
  const etatLien = element('span', undefined, '')
  const gauche = element('span')
  gauche.append(pastille, etatLien)
  const latence = element('span', undefined, '')
  pied.append(gauche, latence)

  vue.append(entete, bandeau, paroles, grille, pied)
  racine.append(vue)

  const mention = (bouton: HTMLButtonElement, texte: string) => {
    const zone = bouton.querySelector('.mention')
    if (zone) zone.textContent = texte
  }

  return {
    vue,

    montrerEtat: (etat) => {
      chant.textContent = etat.chant ?? '—'
      section.textContent = etat.section ?? ''

      const lignes = etat.paroles ?? []
      paroles.hidden = lignes.length === 0
      paroles.replaceChildren(...lignes.map((ligne) => element('p', undefined, ligne)))

      for (const [action, champ] of Object.entries(BASCULES) as [
        ActionTelecommande,
        keyof EtatPublie,
      ][]) {
        const bouton = touches.get(action)
        if (!bouton) continue
        const actif = Boolean(etat[champ])
        bouton.dataset.on = actif ? '1' : '0'
        mention(bouton, actif ? 'actif' : '')
      }
    },

    montrerLien: (etat, raison) => {
      pastille.dataset.etat = etat
      const texte = etat === 'refuse' ? (raison ?? 'Refusé') : (MESSAGES[etat] ?? 'Connecté')
      etatLien.textContent = texte
      const alerte = etat === 'perdu' || etat === 'refuse'
      bandeau.hidden = !alerte
      bandeau.textContent = alerte ? texte : ''
    },

    montrerLatence: (ms) => {
      latence.textContent = `${Math.round(ms)} ms`
    },

    retour: (action, ok) => {
      const bouton = touches.get(action)
      if (!bouton) return
      clearTimeout(minuteurs.get(action))
      bouton.dataset.retour = ok ? 'ok' : 'ko'
      if (!ok) mention(bouton, 'non transmis')
      minuteurs.set(
        action,
        setTimeout(() => {
          delete bouton.dataset.retour
          if (!ok) mention(bouton, bouton.dataset.on === '1' ? 'actif' : '')
        }, RETOUR_MS),
      )
    },

    detruire: () => {
      for (const minuteur of minuteurs.values()) clearTimeout(minuteur)
      minuteurs.clear()
      vue.remove()
    },
  }
}

// ---------------------------------------------------------------------------
// Assemblage
// ---------------------------------------------------------------------------

/** Monte la télécommande dans `racine`. Rend la fonction qui l'enlève. */
export function demarrer(racine: HTMLElement, options: OptionsTelecommande = {}): () => void {
  const stockage = stockageDisponible(options.stockage)
  const parametres =
    options.parametres ??
    new URLSearchParams(typeof location !== 'undefined' ? location.search : '')
  const vibrer =
    options.vibrer ??
    ((ms: number) => {
      // Un retour tactile vaut mieux qu'un retour visuel quand on ne regarde
      // pas l'écran — et la plupart des navigateurs de bureau l'ignorent.
      navigator.vibrate?.(ms)
    })

  let demonter: () => void = () => {}
  const relacherEcran = tenirLEcranAllume()

  const versAppairage = (message: string | null) => {
    demonter()
    demonter = ecranAppairage(racine, message, (code) => {
      stockage?.setItem(CLE_CODE, code)
      versCommande(code)
    })
  }

  const versCommande = (code: string) => {
    demonter()

    let dernierEtat: EtatPublie = ETAT_VIDE
    const enVol = new Map<string, ActionTelecommande>()

    const vue = ecranCommande(racine, (action) => {
      vibrer(15)
      const id = lien.envoyer(action)
      if (id === null) {
        vue.retour(action, false)
        return
      }
      enVol.set(id, action)
    })
    vue.montrerEtat(dernierEtat)
    vue.montrerLien('connexion')

    const rappels: RappelsLien = {
      onEtat: (etat, raison) => {
        vue.montrerLien(etat, raison)
        if (etat === 'refuse') {
          stockage?.removeItem(CLE_CODE)
          versAppairage(raison ?? 'Connexion refusée')
        }
      },
      onMessage: (message) => {
        if (message.type === 'etat') {
          dernierEtat = { ...ETAT_VIDE, ...(message as Partial<EtatPublie>) }
          vue.montrerEtat(dernierEtat)
        } else if (message.type === 'accuse' && typeof message.id === 'string') {
          const action = enVol.get(message.id)
          if (action) {
            enVol.delete(message.id)
            vue.retour(action, true)
          }
        } else if (message.type === 'refus' && typeof message.id === 'string') {
          const action = enVol.get(message.id)
          if (action) {
            enVol.delete(message.id)
            vue.retour(action, false)
          }
        }
      },
      onLatence: (ms) => vue.montrerLatence(ms),
      onNonConfirmee: (id, action) => {
        enVol.delete(id)
        vue.retour(action, false)
      },
    }

    const lien =
      options.creerLien?.(code, rappels) ??
      new RemoteLink({ role: 'telecommande', code, ...rappels })
    lien.ouvrir()

    demonter = () => {
      lien.fermer()
      vue.detruire()
    }
  }

  const code = parametres.get('c') ?? stockage?.getItem(CLE_CODE) ?? null
  if (code && /^\d{4}$/.test(code)) {
    stockage?.setItem(CLE_CODE, code)
    versCommande(code)
  } else {
    versAppairage(null)
  }

  return () => {
    demonter()
    relacherEcran()
    racine.replaceChildren()
  }
}
