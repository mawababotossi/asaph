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

// The root store combines all slices into a single store.
export type RootStore = LibrarySlice & PadSlice & AudioSlice & SettingsSlice & WorshipSlice

export const usePlayerStore = create<RootStore>((set, get, api) => ({
  ...createLibrarySlice(set, get, api),
  ...createPadSlice(set, get, api),
  ...createSettingsSlice(set as any, get as any, api as any),
  ...createWorshipSlice(set as any, get as any, api as any),
  ...createAudioSlice(set, get, api),
}))
