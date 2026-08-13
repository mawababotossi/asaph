/**
 * Le pré-vol, côté mesures : aller chercher les sept réponses.
 *
 * Le jugement vit dans `preflight.ts`, qui est pur. Ici on interroge le
 * serveur, on compte le cache, on lit la batterie, on écoute la sortie audio —
 * bref, tout ce qui a besoin d'un navigateur et ne peut donc pas être jugé.
 *
 * La surveillance de la sortie audio n'est pas déclenchée par le panneau de
 * pré-vol : elle tourne pendant tout le culte, branchée depuis `App.tsx`. Un
 * casque débranché à 10 h 40 ne se remarque pas dans un écran de préparation
 * qui n'est plus affiché.
 */

import type { StateCreator } from 'zustand'

import { surveillerLaSortie } from '../audio/SortieAudio'
import type { Sortie } from '../audio/SortieAudio'
import { SORTIE_INCONNUE } from '../audio/SortieAudio'
import { TestSon } from '../audio/TestSon'
import type { ResultatTestSon } from '../audio/TestSon'
import { api } from '../api/client'
import type { SongAssets, StemName } from '../audio/types'
import type { PreflightServeur } from '../types'
import { construirePrevol } from './preflight'
import type { Batterie, CouvertureCache, Verification } from './preflight'
import type { RootStore } from './playerStore'

export interface PreflightSlice {
  /** Le dernier pré-vol, dans l'ordre d'affichage. Vide tant qu'il n'a pas tourné. */
  prevol: Verification[]
  prevolEnCours: boolean
  /** Horodatage du dernier pré-vol, pour dire « il y a 10 minutes ». */
  prevolFaitLe: number | null

  /** Où sort le son, et dans quel état. Tenu à jour en permanence. */
  sortie: Sortie
  /**
   * Message à afficher quand la sortie a changé toute seule.
   *
   * Transitoire par nature : c'est un évènement passé, pas un état. Il
   * s'efface d'un clic, et il ne bloque rien.
   */
  sortieAlerte: string | null

  /** Niveau courant du vumètre, en dB. `-Infinity` au repos. */
  testSonNiveau: number
  testSonEnCours: boolean
  testSonResultat: ResultatTestSon | null
  /** Réponse humaine à « l'avez-vous entendu ? ». `null` : pas encore posée. */
  sonEntendu: boolean | null

  lancerLePrevol: () => Promise<Verification[]>
  /** Branche la surveillance de sortie. Rend la fonction qui la débranche. */
  surveillerLaSortieAudio: () => () => void
  effacerAlerteSortie: () => void

  demarrerLeTestSon: () => Promise<void>
  arreterLeTestSon: () => void
  declarerSonEntendu: (entendu: boolean) => void

  /** Met tout le setlist en cache disque, à la demande, en affichant l'avancement. */
  toutPrecharger: () => Promise<void>
}

/**
 * Niveau de batterie, quand le navigateur veut bien le dire.
 *
 * `getBattery` n'existe que sur Chromium, et Firefox l'a retiré pour des
 * raisons de vie privée. Son absence rend `null`, ce que le pré-vol affiche
 * comme « inconnu » — pas comme un problème.
 */
async function lireLaBatterie(): Promise<Batterie | null> {
  const nav = navigator as Navigator & {
    getBattery?: () => Promise<{ level: number; charging: boolean }>
  }
  if (typeof nav.getBattery !== 'function') return null
  try {
    const batterie = await nav.getBattery()
    return { niveau: batterie.level, secteur: batterie.charging }
  } catch {
    return null
  }
}

/** Les chants jouables, réduits à ce que le moteur a besoin de savoir. */
/**
 * Les chants dont la couverture du cache décide du pré-vol.
 *
 * Avec un programme en scène, la question n'est plus « toute la bibliothèque
 * tient-elle hors ligne ? » mais « ce culte-ci tient-il ? ». Compter des chants
 * qu'on ne jouera pas ferait échouer un pré-vol qui n'avait pas à échouer, ou
 * réussir un pré-vol qui ne couvre pas le dimanche.
 */
function actifs(state: RootStore): SongAssets[] {
  const blocs = state.blocsEnScene()
  const chants =
    blocs.length > 0
      ? [...new Map(blocs.map((bloc) => [bloc.song.id, bloc.song])).values()]
      : state.songs

  return chants
    .filter((s) => s.status === 'ready' && s.stems?.length)
    .map((s) => ({ id: s.id, stems: s.stems as StemName[], duration: s.duration }))
}

export const createPreflightSlice: StateCreator<RootStore, [], [], PreflightSlice> = (
  set,
  get,
  store,
) => {
  const testSon = new TestSon()

  return {
    prevol: [],
    prevolEnCours: false,
    prevolFaitLe: null,

    sortie: SORTIE_INCONNUE,
    sortieAlerte: null,

    testSonNiveau: -Infinity,
    testSonEnCours: false,
    testSonResultat: null,
    sonEntendu: null,

    /**
     * Fait tourner les mesures et rend le verdict.
     *
     * Les trois mesures lentes partent ensemble : le serveur parcourt le
     * disque pendant que le navigateur compte son cache, et l'ensemble tient
     * dans le temps de la plus lente. Le rendu du verdict n'est pas seulement
     * posé dans l'état, il est aussi renvoyé — le bouton « lancer le culte »
     * doit pouvoir décider tout de suite s'il s'interpose.
     */
    lancerLePrevol: async () => {
      set({ prevolEnCours: true })

      const state = get()
      const chants = actifs(state)

      const [serveur, cache, batterie] = await Promise.all([
        api.getPreflight().catch((): PreflightServeur | null => null),
        state.audioEngine
          .cacheCoverage(chants)
          .catch((): CouvertureCache | null => null),
        lireLaBatterie(),
      ])

      const apres = get()
      const prevol = construirePrevol({
        chants: apres.songs,
        serveur,
        cache,
        sortie: apres.sortie,
        batterie,
        son: apres.testSonResultat
          ? { duSignal: apres.testSonResultat.duSignal, entendu: apres.sonEntendu }
          : null,
        telecommande: { code: apres.remoteCode, nombre: apres.remoteTelecommandes },
      })

      set({ prevol, prevolEnCours: false, prevolFaitLe: Date.now() })
      return prevol
    },

    surveillerLaSortieAudio: () => {
      const surveillance = surveillerLaSortie({
        contexte: () => get().audioEngine.audioContext,
        onChange: (sortie) => {
          const precedente = get().sortie
          set({ sortie })
          // Le premier constat n'est pas un changement : personne n'a débranché
          // quoi que ce soit, l'application vient simplement de démarrer.
          if (precedente.etat === 'inconnue' || precedente.nom === null) return
          if (sortie.nom !== precedente.nom) {
            set({
              sortieAlerte: sortie.nom
                ? `Le son est passé sur « ${sortie.nom} ».`
                : 'La sortie audio a changé.',
            })
          }
        },
        onReveil: () => set({ sortieAlerte: 'Le moteur audio s’était endormi ; il est reparti.' }),
      })

      // Tone ne crée son contexte qu'au premier son : sans ce rattrapage, la
      // surveillance resterait branchée sur rien pour toute la session.
      let pret = get().isReady
      const desabonner = store.subscribe(() => {
        const maintenant = get().isReady
        if (maintenant && !pret) surveillance.rattacher()
        pret = maintenant
      })

      return () => {
        desabonner()
        surveillance.arreter()
      }
    },

    effacerAlerteSortie: () => set({ sortieAlerte: null }),

    demarrerLeTestSon: async () => {
      // Relancer le test remet la question en suspens : la réponse précédente
      // portait sur un autre essai, souvent sur une autre sortie audio.
      set({ testSonEnCours: true, testSonResultat: null, sonEntendu: null })
      await testSon.demarrer({
        onNiveau: (db) => set({ testSonNiveau: db }),
        onFin: (resultat) =>
          set({ testSonResultat: resultat, testSonEnCours: false, testSonNiveau: -Infinity }),
      })
    },

    arreterLeTestSon: () => testSon.arreter(),

    declarerSonEntendu: (entendu) => {
      set({ sonEntendu: entendu })
      void get().lancerLePrevol()
    },

    toutPrecharger: async () => {
      const state = get()
      if (state.preloadProgress !== null) return

      const chants = actifs(state)
      if (chants.length === 0) return

      set({ preloadProgress: 0 })
      try {
        await state.audioEngine.prefetch(chants, {
          onProgress: (ratio) => set({ preloadProgress: ratio }),
        })
      } finally {
        set({ preloadProgress: null })
      }
      await get().lancerLePrevol()
    },
  }
}
