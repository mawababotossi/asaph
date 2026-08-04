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
  prefetchNextSong: (currentSongId: string) => void
  patchSong: (songId: string, patch: Partial<Song>) => void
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

  /**
   * Recopie dans la bibliothèque une modification déjà écrite côté serveur.
   *
   * La bibliothèque est la **seule** source des objets `Song` : setlist, écran
   * JOUER et rechargement d'un chant y puisent tous. Sans cette recopie, un
   * mixage enregistré resterait absent de l'objet en mémoire et le chant
   * reviendrait avec ses réglages d'il y a une heure.
   */
  patchSong: (songId, patch) => {
    set((state) => ({
      songs: state.songs.map((s) => (s.id === songId ? { ...s, ...patch } : s)),
    }))
  },

  /**
   * Demande au navigateur de précharger les stems du chant suivant.
   *
   * Vit ici parce que « le chant suivant » se lit dans la bibliothèque, pas
   * dans le moteur audio — qui, lui, ne connaît qu'un chant à la fois. Effort
   * au mieux : un échec de préchargement n'a aucune conséquence.
   */
  prefetchNextSong: (currentSongId) => {
    const { songs } = get()
    const index = songs.findIndex((s) => s.id === currentSongId)
    const suivant = index >= 0 ? songs[index + 1] : undefined
    if (!suivant?.stems?.length) return

    for (const stem of suivant.stems) {
      const link = document.createElement('link')
      link.rel = 'prefetch'
      link.href = `/api/songs/${suivant.id}/stems/${stem}.ogg`
      link.as = 'fetch'
      document.head.appendChild(link)
    }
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
