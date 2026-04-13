import type { StateCreator } from 'zustand'
import { api } from '../api/client'
import type { Song, ImportJob } from '../types'

export interface LibrarySlice {
  // State
  songs: Song[]
  activeJobs: Record<string, ImportJob>
  isLibraryLoading: boolean
  libraryError: string | null

  // Actions
  fetchLibrary: () => Promise<void>
  fetchJobStatus: (jobId: string) => Promise<void>
  deleteSong: (songId: string) => Promise<void>
  exportLibrary: () => Promise<void>
  exportSong: (songId: string) => Promise<void>
  importLibrary: (file: File) => Promise<void>
  importSong: (file: File, title: string, artist: string, model: string) => Promise<{ song_id: string; job_id: string }>
  startJobPolling: (jobId: string) => void
}

export const createLibrarySlice: StateCreator<LibrarySlice> = (set, get) => ({
  songs: [],
  activeJobs: {},
  isLibraryLoading: false,
  libraryError: null,

  fetchLibrary: async () => {
    set({ isLibraryLoading: true, libraryError: null })
    try {
      const songs = await api.getSongs()
      set({ songs, isLibraryLoading: false })
    } catch (error: any) {
      set({ libraryError: error.message, isLibraryLoading: false })
    }
  },

  fetchJobStatus: async (jobId: string) => {
    try {
      const job = await api.getJob(jobId)
      set((state) => ({
        activeJobs: { ...state.activeJobs, [jobId]: job }
      }))
      if (job.status === 'done' || job.status === 'error') {
        // Automatically refresh library when a job finishes
        await get().fetchLibrary()
      }
    } catch (e) {
      console.error('Error fetching job status:', e)
    }
  },

  deleteSong: async (songId) => {
    await api.deleteSong(songId)
    await get().fetchLibrary()
  },

  exportLibrary: async () => {
    const blob = await api.exportLibrary()
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'asaph-library.asaph.zip'
    a.click()
    window.URL.revokeObjectURL(url)
  },

  exportSong: async (songId: string) => {
    const response = await fetch(`/api/songs/${songId}/export`)
    if (!response.ok) throw new Error('Erreur export')
    const blob = await response.blob()
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    // Get filename from header if possible, else default
    const contentDisposition = response.headers.get('Content-Disposition')
    let filename = 'song.asaph.zip'
    if (contentDisposition && contentDisposition.includes('filename=')) {
        filename = contentDisposition.split('filename=')[1].replace(/"/g, '')
    }
    a.download = filename
    a.click()
    window.URL.revokeObjectURL(url)
  },

  importLibrary: async (file: File) => {
    await api.importLibraryZip(file)
    await get().fetchLibrary()
  },

  importSong: async (file, title, artist, model) => {
    const res = await api.importSong(file, title, artist, model)
    // Refresh library immediately so the new song appears (even if processing)
    await get().fetchLibrary()
    await get().fetchJobStatus(res.job_id)
    return res
  },

  startJobPolling: (jobId: string) => {
    const poll = async () => {
      const state = get()
      const job = state.activeJobs[jobId]
      if (job && (job.status === 'done' || job.status === 'error')) {
        return // Already terminal, stop polling
      }
      await state.fetchJobStatus(jobId)
      const updated = get().activeJobs[jobId]
      if (updated && (updated.status === 'done' || updated.status === 'error')) {
        return // Reached terminal state
      }
      // Schedule next poll
      setTimeout(poll, 3000)
    }
    // Start first poll after a short delay
    setTimeout(poll, 2000)
  }
})
