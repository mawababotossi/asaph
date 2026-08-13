/**
 * Le poste principal, vu du téléphone.
 *
 * Cette tranche fait deux choses et pas une de plus : elle exécute les gestes
 * qui arrivent, et elle publie de quoi savoir où l'on en est. Le son ne passe
 * jamais par là — c'est ce qui fait qu'une télécommande qui disparaît
 * n'interrompt rien.
 *
 * `executerAction` est aussi le point d'entrée de la pédale MIDI. Les deux
 * chemins d'entrée sans écran mènent donc au même code, et une action ajoutée
 * ici se retrouve pilotable des deux façons sans rien d'autre à écrire.
 *
 * Le lien est ouvert par `App.tsx`, pas par l'écran JOUER : la télécommande
 * doit fonctionner depuis les deux écrans, et le budget fermé du Lot 3 interdit
 * de faire grossir l'écran de scène pour une raison pareille.
 */

import type { StateCreator } from 'zustand'

import { MidiController } from '../audio/MidiController'
import type { EntreeMidi, EtatMidi, SignatureMidi } from '../audio/MidiController'
import { RemoteLink } from '../audio/RemoteLink'
import type { EtatLien } from '../audio/RemoteLink'
import { estUneAction } from '../audio/telecommande'
import type { ActionTelecommande, EtatPublie } from '../audio/telecommande'
import { api } from '../api/client'
import { chantVoisin, etapeVoisine, indexBloc, sectionVoisine } from './navigation'
import type { RootStore } from './playerStore'
import { blocDeSection } from './songDataSlice'

export interface RemoteSlice {
  /** État du fil vers le relais, côté poste principal. */
  remoteEtat: EtatLien
  remoteRaison: string | null
  /** Code d'appairage courant, tel que le serveur le donne. */
  remoteCode: string | null
  /** Combien de téléphones sont appairés, au dernier point connu. */
  remoteTelecommandes: number
  /** Dernier geste reçu, pour que l'interface puisse en accuser réception. */
  remoteDerniereAction: ActionTelecommande | null

  // -- Pédale MIDI --
  midiEtat: EtatMidi
  midiEntrees: EntreeMidi[]
  /** Signature MIDI → geste. Persisté dans les réglages. */
  midiMappings: Record<SignatureMidi, ActionTelecommande>
  /** Geste en cours d'apprentissage, ou `null`. */
  midiApprentissage: ActionTelecommande | null
  /**
   * Le contrôleur vivant, quand il y en a un.
   *
   * Souligné comme le reste de l'état interne du store : ce n'est ni
   * sérialisable ni destiné à l'affichage, seulement à ce que l'apprentissage
   * et l'oubli parlent au même appareil que l'écoute.
   */
  _midiControleur: MidiController | null

  /** Ouvre le fil du poste principal. Rend la fonction qui le referme. */
  connectRemote: () => () => void
  /** Exécute un geste, d'où qu'il vienne — téléphone, pédale, ou bouton. */
  executerAction: (action: ActionTelecommande) => void
  fetchRemoteCode: () => Promise<void>
  rotateRemoteCode: () => Promise<void>

  /** Branche le MIDI. Rend la fonction qui le débranche. */
  connectMidi: () => () => void
  /** Attend le prochain appui pour l'assigner à `action`. */
  apprendreMidi: (action: ActionTelecommande) => void
  annulerApprentissageMidi: () => void
  oublierMidi: (action: ActionTelecommande) => Promise<void>
}

/**
 * Relit le mapping enregistré, en refusant tout ce qui ne se comprend plus.
 *
 * Le réglage est une chaîne libre en base : elle peut venir d'une version
 * antérieure, d'un import de bibliothèque, ou d'une action renommée. Un mapping
 * à moitié valide vaut mieux qu'un écran de réglages qui plante.
 */
function lireMappings(brut: string): Record<SignatureMidi, ActionTelecommande> {
  if (!brut) return {}
  try {
    const donnees: unknown = JSON.parse(brut)
    if (typeof donnees !== 'object' || donnees === null) return {}
    const propres: Record<SignatureMidi, ActionTelecommande> = {}
    for (const [signature, action] of Object.entries(donnees)) {
      if (estUneAction(action)) propres[signature] = action
    }
    return propres
  } catch {
    return {}
  }
}

/**
 * L'état que le téléphone affiche : un titre, une section, quatre bascules, et
 * les paroles de la section en cours.
 *
 * Ni la position dans le chant ni les niveaux du mixage n'y figurent. Publier
 * la position obligerait à émettre soixante fois par seconde sur le Wi-Fi de la
 * salle, pour une information qu'on lit sur le grand écran.
 *
 * Les paroles, elles, ne coûtent rien de plus : elles ne changent qu'au
 * changement de section, et `publier` compare une empreinte avant d'émettre.
 */
function photographier(state: RootStore): EtatPublie {
  const section = state.currentSongSections.find((s) => s.id === state.activeSectionId)
  const bloc = blocDeSection(state.currentSongLyrics, state.activeSectionId)
  const lignes = bloc?.lines.map((ligne) => ligne.text).filter((texte) => texte.trim()) ?? []
  return {
    chant: state.currentSongTitle || null,
    section: section?.label ?? null,
    lecture: state.isPlaying,
    doux: state.activePreset === 'soft',
    boucle: state.isLooping,
    pad: state.padEnabled,
    paroles: lignes.length > 0 ? lignes : null,
  }
}

export const createRemoteSlice: StateCreator<RootStore, [], [], RemoteSlice> = (
  set,
  get,
  store,
) => ({
  remoteEtat: 'connexion',
  remoteRaison: null,
  remoteCode: null,
  remoteTelecommandes: 0,
  remoteDerniereAction: null,

  midiEtat: 'inconnu',
  midiEntrees: [],
  midiMappings: {},
  midiApprentissage: null,
  _midiControleur: null,

  fetchRemoteCode: async () => {
    try {
      const appairage = await api.getRemotePairing()
      set({
        remoteCode: appairage.code,
        remoteTelecommandes: appairage.telecommandes,
      })
    } catch {
      // Un serveur qui ne répond pas se voit déjà ailleurs ; ne pas doubler
      // l'alerte pour une fonction dont la plupart des cultes se passent.
      set({ remoteCode: null })
    }
  },

  rotateRemoteCode: async () => {
    const { code } = await api.rotateRemoteCode()
    set({ remoteCode: code })
  },

  connectRemote: () => {
    let lien: RemoteLink | null = null
    let desabonner: (() => void) | null = null
    let abandonne = false

    void (async () => {
      await get().fetchRemoteCode()
      const code = get().remoteCode
      if (abandonne || code === null) return

      let publiee = ''
      const publier = () => {
        const etat = photographier(get())
        const empreinte = JSON.stringify(etat)
        if (empreinte === publiee) return
        publiee = empreinte
        lien?.publier(etat)
      }

      lien = new RemoteLink({
        role: 'hote',
        // Une fonction, pas la valeur : le code peut être renouvelé pendant que
        // le fil est ouvert, et c'est la reconnexion suivante qui en pâtirait.
        code: () => get().remoteCode ?? '',
        onEtat: (etat, raison) => {
          set({ remoteEtat: etat, remoteRaison: raison ?? null })
          // Le relais ne garde rien d'un poste parti : à chaque retour, il faut
          // lui redire où l'on en est, même si rien n'a bougé entre-temps.
          if (etat === 'connecte') {
            publiee = ''
            publier()
          }
        },
        onMessage: (message) => {
          if (message.type !== 'commande') return
          const action = message.action
          if (!estUneAction(action)) return
          get().executerAction(action)
          if (typeof message.id === 'string') lien?.accuser(message.id)
        },
      })
      lien.ouvrir()

      desabonner = store.subscribe(publier)
    })()

    return () => {
      abandonne = true
      desabonner?.()
      lien?.fermer()
      set({ remoteEtat: 'connexion', remoteRaison: null })
    }
  },

  executerAction: (action) => {
    const state = get()
    set({ remoteDerniereAction: action })

    switch (action) {
      case 'lecture':
        void state.togglePlay()
        break

      case 'section_suivante':
      case 'section_precedente': {
        const pas = action === 'section_suivante' ? 1 : -1

        // Avec un programme en scène, « la section d'à côté » est l'étape d'à
        // côté du déroulé — y compris quand elle appartient au chant suivant,
        // puisque c'est précisément ce que le programme annonce comme la suite.
        const etapes = state.etapesEnScene()
        if (etapes.length > 0) {
          const voisine = etapeVoisine(etapes, state.etapeCouranteId, pas)
          if (voisine) state.allerAEtape(voisine.etape.id)
          break
        }

        const cible = sectionVoisine(state.currentSongSections, state.activeSectionId, pas)
        // `queueSection` et non un saut brut : le mode de navigation choisi dans
        // les réglages décide seul du moment, exactement comme au clavier.
        if (cible) state.queueSection(cible.id)
        break
      }

      case 'doux_plein':
        state.applyDynamicPreset(state.activePreset === 'soft' ? null : 'soft')
        break

      case 'boucle':
        state.toggleLoop()
        break

      case 'pad':
        state.togglePad()
        break

      case 'priere':
        state.togglePrayerMode()
        break

      case 'chant_suivant': {
        const blocs = state.blocsEnScene()
        if (blocs.length > 0) {
          const rang = indexBloc(blocs, state.etapeCouranteId)
          const apres = rang >= 0 ? blocs[rang + 1] : blocs[0]
          if (apres) state.allerAEtape(apres.etapes[0].etape.id)
          break
        }

        const suivant = chantVoisin(state.songs, state.currentSongId, 1)
        if (suivant) void state.loadSong(suivant)
        break
      }
    }
  },

  // -- Pédale MIDI -------------------------------------------------------

  connectMidi: () => {
    const controleur = new MidiController({
      onAction: (action) => get().executerAction(action),
      onEntrees: (entrees) => set({ midiEntrees: entrees }),
    })
    let vivant = true
    let desabonner: (() => void) | null = null

    void controleur.demarrer().then((etat) => {
      if (!vivant) {
        controleur.arreter()
        return
      }
      set({ midiEtat: etat, _midiControleur: etat === 'actif' ? controleur : null })
      if (etat !== 'actif') return

      // Les réglages arrivent du serveur après coup : lire le mapping une seule
      // fois ici le trouverait vide au premier lancement, et la pédale
      // resterait muette jusqu'au rechargement de la page.
      let dernier: string | null = null
      const appliquer = () => {
        const brut = get().settings.midi_mappings
        if (brut === dernier) return
        dernier = brut
        const mappings = lireMappings(brut)
        controleur.setMappings(mappings)
        set({ midiMappings: mappings })
      }
      appliquer()
      desabonner = store.subscribe(appliquer)
    })

    return () => {
      vivant = false
      desabonner?.()
      controleur.arreter()
      set({ _midiControleur: null, midiApprentissage: null, midiEtat: 'inconnu' })
    }
  },

  apprendreMidi: (action) => {
    const controleur = get()._midiControleur
    if (!controleur) return
    set({ midiApprentissage: action })

    controleur.apprendre((signature) => {
      // Une signature ne sert qu'un geste : réassigner la même pédale déplace
      // l'affectation au lieu d'en empiler deux, sans quoi un appui ferait deux
      // choses et personne ne saurait laquelle retirer.
      const mappings: Record<SignatureMidi, ActionTelecommande> = {}
      for (const [cle, valeur] of Object.entries(get().midiMappings)) {
        if (cle !== signature && valeur !== action) mappings[cle] = valeur
      }
      mappings[signature] = action

      controleur.setMappings(mappings)
      set({ midiMappings: mappings, midiApprentissage: null })
      void get().updateSetting('midi_mappings', JSON.stringify(mappings))
    })
  },

  annulerApprentissageMidi: () => {
    get()._midiControleur?.annulerApprentissage()
    set({ midiApprentissage: null })
  },

  oublierMidi: async (action) => {
    const mappings = Object.fromEntries(
      Object.entries(get().midiMappings).filter(([, valeur]) => valeur !== action),
    ) as Record<SignatureMidi, ActionTelecommande>

    get()._midiControleur?.setMappings(mappings)
    set({ midiMappings: mappings })
    await get().updateSetting('midi_mappings', JSON.stringify(mappings))
  },
})
