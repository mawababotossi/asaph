import type { StateCreator } from 'zustand'
import { api } from '../api/client'
import type { EngineStatus } from '../types'

/**
 * État du moteur de séparation, composant optionnel d'Asaph.
 *
 * Asaph démarre et fonctionne sans lui : la bibliothèque, le mixage, les
 * setlists et la lecture n'en dépendent pas. Seul l'import d'un nouveau chant
 * l'exige, parce qu'il faut séparer l'audio en pistes.
 *
 * Tant que le statut n'a pas été récupéré, `engine` vaut `null` : on ne suppose
 * ni sa présence ni son absence, pour ne pas faire clignoter une bannière
 * d'installation devant quelqu'un qui a déjà tout ce qu'il faut.
 */
export interface EngineSlice {
  engine: EngineStatus | null
  engineInstalling: boolean
  /** Dernières lignes de l'installation, pour montrer que ça avance. */
  engineLog: string[]
  engineError: string | null

  fetchEngineStatus: () => Promise<void>
  installEngine: () => Promise<void>
  dismissEngineError: () => void
}

/** Le journal de pip est verbeux ; seules les dernières lignes intéressent. */
const LOG_LINES_KEPT = 8

export const createEngineSlice: StateCreator<EngineSlice> = (set, get) => ({
  engine: null,
  engineInstalling: false,
  engineLog: [],
  engineError: null,

  fetchEngineStatus: async () => {
    try {
      set({ engine: await api.getEngineStatus() })
    } catch (error) {
      // Un statut indisponible ne doit pas empêcher d'utiliser l'application :
      // on reste sur `null`, donc sans bannière, plutôt que d'annoncer à tort
      // que le moteur manque.
      console.warn('Statut du moteur indisponible', error)
    }
  },

  installEngine: async () => {
    if (get().engineInstalling) return

    set({ engineInstalling: true, engineLog: [], engineError: null })

    try {
      await api.installEngine((event) => {
        if (event.error) {
          set({ engineError: event.error })
          return
        }
        if (event.message) {
          set((state) => ({
            engineLog: [...state.engineLog, event.message!].slice(-LOG_LINES_KEPT),
          }))
        }
      })
    } catch (error) {
      set({ engineError: error instanceof Error ? error.message : String(error) })
    } finally {
      set({ engineInstalling: false })
      // Le statut fait foi, pas l'événement final : c'est lui qui dira si
      // l'environnement est réellement utilisable.
      await get().fetchEngineStatus()
    }
  },

  dismissEngineError: () => set({ engineError: null }),
})
