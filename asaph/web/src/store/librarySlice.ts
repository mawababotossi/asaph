import type { StateCreator } from 'zustand'
import { api } from '../api/client'
import type { ImportResult, Song, ImportJob } from '../types'

/** Repli quand le flux d'évènements ne s'établit pas, en millisecondes. */
const REPLI_POLLING_MS = 3000

/** Délai avant de conclure qu'`EventSource` n'ouvrira pas, en millisecondes. */
const DELAI_OUVERTURE_MS = 5000

export interface LibrarySlice {
  // State
  songs: Song[]
  /** La file d'import, indexée par identifiant de job. Poussée par le serveur. */
  activeJobs: Record<string, ImportJob>
  isLibraryLoading: boolean
  libraryError: string | null
  /**
   * Vrai quand la progression arrive par interrogation périodique.
   *
   * Le repli est là pour un mandataire d'entreprise qui coupe les flux, pas
   * pour l'usage normal. L'exposer permet de le voir dans l'interface plutôt
   * que de croire à un serveur lent.
   */
  jobsFallbackPolling: boolean

  // Actions
  fetchLibrary: () => Promise<void>
  fetchJobStatus: (jobId: string) => Promise<void>
  fetchJobs: () => Promise<void>
  deleteSong: (songId: string) => Promise<void>
  exportLibrary: () => Promise<void>
  exportSong: (songId: string) => Promise<void>
  importLibrary: (file: File) => Promise<void>
  importSong: (file: File, title: string, artist: string, model: string) => Promise<ImportResult>
  importStems: (files: File[], title: string, artist: string) => Promise<ImportResult>
  cancelJob: (jobId: string) => Promise<void>
  /** Ouvre le flux de la file d'import. Rend la fonction qui le referme. */
  watchJobs: () => () => void
  patchSong: (songId: string, patch: Partial<Song>) => void
}

export const createLibrarySlice: StateCreator<LibrarySlice> = (set, get) => ({
  songs: [],
  activeJobs: {},
  isLibraryLoading: false,
  libraryError: null,
  jobsFallbackPolling: false,

  fetchLibrary: async () => {
    set({ isLibraryLoading: true, libraryError: null })
    try {
      const songs = await api.getSongs()
      set({ songs, isLibraryLoading: false })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set({ libraryError: message, isLibraryLoading: false })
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

  /**
   * Dépose un fichier dans la file. Ne sépare rien : l'ouvrier s'en charge.
   *
   * La bibliothèque est rechargée aussitôt pour que le chant apparaisse, même
   * en attente. La progression, elle, arrivera par le flux — plus personne
   * n'interroge le serveur ici.
   */
  importSong: async (file, title, artist, model) => {
    const res = await api.importSong(file, title, artist, model)
    if (!res.duplicate) await get().fetchLibrary()
    return res
  },

  /**
   * Même geste que `importSong`, pour des pistes déjà séparées.
   *
   * Distinct plutôt que fusionné : les deux imports ne demandent pas la même
   * chose à l'utilisateur — l'un un fichier et un modèle, l'autre un lot de
   * fichiers et aucun modèle — et ne dépendent pas du même équipement.
   */
  importStems: async (files, title, artist) => {
    const res = await api.importStems(files, title, artist)
    if (!res.duplicate) await get().fetchLibrary()
    return res
  },

  cancelJob: async (jobId) => {
    try {
      await api.cancelJob(jobId)
    } catch (e) {
      console.error('Failed to cancel job', e)
    }
    // La file se rafraîchira d'elle-même par le flux ; on la vide localement
    // pour que le bouton réponde tout de suite plutôt qu'au tour suivant.
    set((state) => {
      const reste = { ...state.activeJobs }
      delete reste[jobId]
      return { activeJobs: reste }
    })
    await get().fetchLibrary()
  },

  fetchJobs: async () => {
    try {
      const jobs = await api.getJobs()
      set({ activeJobs: Object.fromEntries(jobs.map((j) => [j.id, j])) })
    } catch (e) {
      console.error('Failed to fetch jobs', e)
    }
  },

  /**
   * Suit la file d'import, poussée par le serveur.
   *
   * Le flux remplace la centaine de requêtes que faisait l'ancien polling sur
   * un import de huit minutes. Deux garde-fous : `EventSource` reconnecte seul
   * quand la connexion tombe, et si elle ne s'ouvre jamais — mandataire
   * d'entreprise, extension de navigateur — on retombe sur une interrogation
   * périodique plutôt que de laisser l'utilisateur devant une barre figée.
   *
   * Chaque évènement porte la file entière : le client remplace son état au
   * lieu de reconstituer une séquence dont il a pu manquer un morceau.
   */
  watchJobs: () => {
    if (typeof EventSource === 'undefined') {
      const timer = setInterval(() => void get().fetchJobs(), REPLI_POLLING_MS)
      set({ jobsFallbackPolling: true })
      return () => clearInterval(timer)
    }

    const flux = new EventSource('/api/events/jobs')
    let repli: ReturnType<typeof setInterval> | null = null
    let connu: string[] = []

    const basculerSurPolling = () => {
      if (repli !== null) return
      set({ jobsFallbackPolling: true })
      repli = setInterval(() => void get().fetchJobs(), REPLI_POLLING_MS)
    }

    // `EventSource` reconnecte indéfiniment sans jamais se plaindre. Si rien
    // n'est ouvert au bout de quelques secondes, c'est que le flux ne passe pas.
    const garde = setTimeout(() => {
      if (flux.readyState !== EventSource.OPEN) basculerSurPolling()
    }, DELAI_OUVERTURE_MS)

    flux.addEventListener('jobs', (event) => {
      let jobs: ImportJob[]
      try {
        jobs = JSON.parse((event as MessageEvent<string>).data)
      } catch {
        return
      }

      set({ activeJobs: Object.fromEntries(jobs.map((j) => [j.id, j])) })

      // Un job qui disparaît de la file est un job terminé : c'est le moment
      // exact où la bibliothèque a quelque chose de neuf à montrer.
      const ids = jobs.map((j) => j.id)
      if (connu.some((id) => !ids.includes(id))) void get().fetchLibrary()
      connu = ids
    })

    flux.addEventListener('error', () => {
      // `readyState === CLOSED` veut dire qu'`EventSource` renonce ; tant qu'il
      // est en CONNECTING, il retente tout seul et il n'y a rien à faire.
      if (flux.readyState === EventSource.CLOSED) basculerSurPolling()
    })

    return () => {
      clearTimeout(garde)
      if (repli !== null) clearInterval(repli)
      flux.close()
      set({ jobsFallbackPolling: false })
    }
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

})
