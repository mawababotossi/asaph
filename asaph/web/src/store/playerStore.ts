import { create } from 'zustand'
import { createLibrarySlice } from './librarySlice'
import type { LibrarySlice } from './librarySlice'
import { createPadSlice } from './padSlice'
import type { PadSlice } from './padSlice'
import { createAudioSlice } from './audioSlice'
import type { AudioSlice } from './audioSlice'
import { createSettingsSlice } from './settingsSlice'
import type { SettingsSlice } from './settingsSlice'
import { createWorshipSlice } from './worshipSlice'
import type { WorshipSlice } from './worshipSlice'
import { createEngineSlice } from './engineSlice'
import type { EngineSlice } from './engineSlice'
import { createSongDataSlice } from './songDataSlice'
import type { SongDataSlice } from './songDataSlice'

// The root store combines all slices into a single store.
export type RootStore = LibrarySlice &
  PadSlice &
  AudioSlice &
  SongDataSlice &
  SettingsSlice &
  WorshipSlice &
  EngineSlice

/**
 * Fabrique du store racine.
 *
 * Exposée séparément du singleton pour que les tests puissent obtenir une
 * instance neuve et isolée, sans réinitialiser manuellement l'état d'un
 * singleton partagé entre fichiers de test.
 */
export const createRootStore = () =>
  create<RootStore>((set, get, api) => ({
    ...createLibrarySlice(set, get, api),
    ...createPadSlice(set, get, api),
    ...createSettingsSlice(set as any, get as any, api as any),
    ...createWorshipSlice(set as any, get as any, api as any),
    ...createEngineSlice(set, get, api),
    ...createSongDataSlice(set, get, api),
    ...createAudioSlice(set, get, api),
  }))

export const usePlayerStore = createRootStore()
