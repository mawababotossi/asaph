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
import { createRemoteSlice } from './remoteSlice'
import type { RemoteSlice } from './remoteSlice'
import { createPreflightSlice } from './preflightSlice'
import type { PreflightSlice } from './preflightSlice'
import { createKitSlice } from './kitSlice'
import type { KitSlice } from './kitSlice'
import { createProgrammeSlice } from './programmeSlice'
import type { ProgrammeSlice } from './programmeSlice'

// The root store combines all slices into a single store.
export type RootStore = LibrarySlice &
  PadSlice &
  AudioSlice &
  SongDataSlice &
  SettingsSlice &
  WorshipSlice &
  EngineSlice &
  RemoteSlice &
  PreflightSlice &
  KitSlice &
  ProgrammeSlice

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
    ...createSettingsSlice(set, get, api),
    ...createWorshipSlice(set, get, api),
    ...createEngineSlice(set, get, api),
    ...createSongDataSlice(set, get, api),
    ...createAudioSlice(set, get, api),
    ...createRemoteSlice(set, get, api),
    ...createPreflightSlice(set, get, api),
    ...createKitSlice(set, get, api),
    ...createProgrammeSlice(set, get, api),
  }))

export const usePlayerStore = createRootStore()
