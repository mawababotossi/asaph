import { useEffect, useState, useRef, useMemo } from "react"
import { X } from "lucide-react"
import { usePlayerStore } from "../../store/playerStore"
import { api } from "../../api/client"
import { LibraryToolbar } from "./Library/LibraryToolbar"
import { BrowserList } from "./Library/BrowserList"
import { ImportQueue } from "./Library/ImportQueue"
import { DetailsPanel } from "./Library/DetailsPanel"
import { PreviewPanel } from "./Library/PreviewPanel"
import { EngineBanner } from "./EngineBanner"
import type { Song } from "../../types"

type SortField = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'created_at'
type SortDirection = 'asc' | 'desc'

export function Library() {
  const {
    songs,
    activeJobs,
    fetchLibrary,
    deleteSong,
    exportSong,
    exportLibrary,
    importLibrary,
    loadSong,
    setActiveTab,
    importSong,
    importStems,
    watchJobs,
    cancelJob,
    jobsFallbackPolling,
    settings
  } = usePlayerStore()

  // `null` (statut inconnu) ne bloque pas : on n'empêche personne d'importer
  // sur la foi d'une information qu'on n'a pas encore.
  const engine = usePlayerStore((state) => state.engine)
  const canImport = engine === null || engine.separation

  // Le déroulé verrouillé retire à la bibliothèque le droit de commander la
  // scène. Sans programme actif il n'y a pas d'ordre à contredire, et le verrou
  // — qui n'est même pas affiché dans ce cas — ne bloque rien.
  const programmeActifId = usePlayerStore((state) => state.programmeActifId)
  const programmeVerrouille = usePlayerStore((state) => state.programmeVerrouille)
  const chargementBloque = programmeVerrouille && programmeActifId !== null

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null)
  const [sortField, setSortField] = useState<SortField>('created_at')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [importing, setImporting] = useState(false)
  const [importingStems, setImportingStems] = useState(false)
  const [importingLib, setImportingLib] = useState(false)
  const [previewJob, setPreviewJob] = useState<{ id: string; fileName: string } | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [doublons, setDoublons] = useState<string[]>([])
  const [retryError, setRetryError] = useState<string | null>(null)

  // Chant en échec que le prochain fichier choisi viendra remplacer. Un ref et
  // non un state : `handleFileSelect` le lit dans le même tour que le choix du
  // fichier, où un state pourrait encore être périmé.
  const retrySongIdRef = useRef<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const stemsInputRef = useRef<HTMLInputElement>(null)
  const previewInputRef = useRef<HTMLInputElement>(null)
  const importLibInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetchLibrary()
  }, [fetchLibrary])

  // Le flux de la file est ouvert tant que la bibliothèque est affichée, et
  // fermé en la quittant : c'est le seul écran qui montre les imports.
  useEffect(() => watchJobs(), [watchJobs])

  // Sélecteur refermé sans rien choisir : le réessai en attente est abandonné,
  // sinon un import lancé plus tard en hériterait et supprimerait un chant que
  // personne n'a demandé de remplacer. Écouteur natif et non prop `onCancel` :
  // React ne câble pas cet évènement sur les entrées fichier.
  useEffect(() => {
    const input = fileInputRef.current
    if (!input) return
    const abandonner = () => { retrySongIdRef.current = null }
    input.addEventListener('cancel', abandonner)
    return () => input.removeEventListener('cancel', abandonner)
  }, [])

  // Filter and sort songs
  const filteredAndSortedSongs = useMemo(() => {
    let filtered = songs

    // Filter by search
    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter(
        s =>
          s.title.toLowerCase().includes(query) ||
          s.artist?.toLowerCase().includes(query) ||
          s.key?.toLowerCase().includes(query)
      )
    }

    // Sort
    const sorted = [...filtered].sort((a, b) => {
      const aVal = a[sortField]
      const bVal = b[sortField]

      // Handle null/undefined
      if (aVal == null) return 1
      if (bVal == null) return -1

      // String comparison
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDirection === 'asc'
          ? aVal.localeCompare(bVal)
          : bVal.localeCompare(aVal)
      }

      // Number comparison
      return sortDirection === 'asc' ? Number(aVal) - Number(bVal) : Number(bVal) - Number(aVal)
    })

    return sorted
  }, [songs, searchQuery, sortField, sortDirection])

  const selectedSong = useMemo(
    () => songs.find(s => s.id === selectedSongId) || null,
    [songs, selectedSongId]
  )

  const selectedJob = useMemo(
    () => selectedSongId ? Object.values(activeJobs).find(j => j.song_id === selectedSongId) : undefined,
    [activeJobs, selectedSongId]
  )

  // L'ordre de service, tel que le serveur le donne : le plus ancien d'abord.
  // C'est ce qui rend la position affichée dans la file fidèle à la réalité.
  const fileDAttente = useMemo(
    () => Object.values(activeJobs).sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [activeJobs]
  )

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')
    } else {
      setSortField(field)
      setSortDirection('asc')
    }
  }

  /**
   * Charger un chant depuis la bibliothèque, quand le déroulé le permet.
   *
   * Verrou fermé, c'est la dernière porte de sortie du programme : charger ici
   * un chant qui n'y figure pas viderait l'écran de scène de son déroulé, et un
   * chant qui y figure le ferait commencer par le milieu. La bibliothèque reste
   * consultable — on y vient aussi pour importer et pour lire des métadonnées —
   * mais elle cesse de commander la scène.
   */
  const handleLoad = (song: Song) => {
    if (chargementBloque) return
    loadSong(song)
    setActiveTab('player')
  }

  const handleImport = () => fileInputRef.current?.click()
  const handleImportStems = () => stemsInputRef.current?.click()
  const handlePreview = () => previewInputRef.current?.click()
  const handleImportLib = () => importLibInputRef.current?.click()

  /**
   * Dépose les fichiers choisis dans la file, un par un.
   *
   * En série et non en parallèle : chaque envoi est une écriture disque de
   * plusieurs dizaines de mégaoctets, et rien ne presse — c'est l'ouvrier, en
   * bout de chaîne, qui donne le rythme. Les fichiers déjà présents sont
   * signalés d'un mot plutôt que réimportés.
   */
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichiers = Array.from(e.target.files ?? [])
    // Consommé quoi qu'il arrive : un réessai vaut pour le choix qui suit
    // immédiatement, jamais pour un import ultérieur.
    const remplace = retrySongIdRef.current
    retrySongIdRef.current = null
    if (fichiers.length === 0) return

    setImporting(true)
    setDoublons([])
    const dejaLa: string[] = []

    try {
      // Réessai : l'ancien chant s'efface avant l'envoi, sinon le serveur
      // reconnaît un doublon et refuse le nouvel import.
      if (remplace) {
        try {
          await deleteSong(remplace)
          setSelectedSongId(null)
        } catch (err) {
          setRetryError(
            err instanceof Error
              ? `Le chant en échec n'a pas pu être supprimé : ${err.message}`
              : "Le chant en échec n'a pas pu être supprimé."
          )
          return
        }
      }

      for (const file of fichiers) {
        const title = file.name.split('.').slice(0, -1).join('.')
        const res = await importSong(file, title, "", settings.default_model)
        if (res.duplicate) dejaLa.push(res.title ?? title)
      }
      setDoublons(dejaLa)
    } finally {
      setImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  /**
   * Dépose un pack de stems dans la file — en un seul envoi, et non un par
   * fichier.
   *
   * C'est la différence avec `handleFileSelect` : là-bas chaque fichier est un
   * chant, ici l'ensemble des fichiers **est** un chant. Les envoyer un à un
   * fabriquerait douze chants d'une piste chacun.
   */
  const handleStemsSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichiers = Array.from(e.target.files ?? [])
    if (fichiers.length === 0) return

    setImportingStems(true)
    setDoublons([])

    try {
      // Une archive porte le nom du chant ; un lot de pistes ne porte rien
      // d'exploitable, et c'est le serveur qui posera un titre par défaut.
      const archive = fichiers.length === 1 && fichiers[0].name.toLowerCase().endsWith('.zip')
      const title = archive ? fichiers[0].name.replace(/\.zip$/i, '') : ''

      const res = await importStems(fichiers, title, "")
      if (res.duplicate) setDoublons([res.title ?? title])
    } finally {
      setImportingStems(false)
      if (stemsInputRef.current) stemsInputRef.current.value = ''
    }
  }

  const handlePreviewFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setPreviewError(null)
    try {
      const res = await api.createPreview(
        file,
        settings.default_model,
        settings.default_shifts,
        settings.default_overlap
      )
      setPreviewJob({ id: res.preview_id, fileName: file.name })
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "La pré-écoute n'a pas pu démarrer")
    } finally {
      if (previewInputRef.current) previewInputRef.current.value = ''
    }
  }

  /**
   * Réessaye l'import d'un chant en échec.
   *
   * Ouvrir le sélecteur de fichiers exige du navigateur une « activation
   * transitoire » : elle naît du clic et expire au bout de cinq secondes.
   * Supprimer le chant d'abord — un DELETE qui efface les stems du disque,
   * puis un rechargement complet de la bibliothèque — dépassait ce délai dès
   * que les stems pesaient lourd, et le sélecteur ne s'ouvrait alors jamais,
   * sans lever la moindre erreur : le bouton paraissait mort.
   *
   * Le sélecteur s'ouvre donc immédiatement, dans le clic ; l'ancien chant
   * n'est supprimé qu'une fois un fichier réellement choisi. Bénéfice annexe :
   * refermer le sélecteur sans rien choisir ne détruit plus le chant.
   */
  const handleRetry = (song: Song) => {
    setRetryError(null)
    retrySongIdRef.current = song.id
    handleImport()
  }

  const handleImportLibFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImportingLib(true)
    try {
      await importLibrary(file)
    } finally {
      setImportingLib(false)
      if (importLibInputRef.current) importLibInputRef.current.value = ''
    }
  }

  return (
    <div className="flex flex-col h-full bg-[#1e1e1e]">
      {/* Hidden file inputs */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileSelect}
        accept="audio/*,video/*"
        multiple
        className="hidden"
      />
      <input
        type="file"
        ref={stemsInputRef}
        onChange={handleStemsSelect}
        accept=".zip,audio/*"
        multiple
        className="hidden"
      />
      <input
        type="file"
        ref={previewInputRef}
        onChange={handlePreviewFile}
        accept="audio/*,video/*"
        className="hidden"
      />
      <input
        type="file"
        ref={importLibInputRef}
        onChange={handleImportLibFile}
        accept=".zip"
        className="hidden"
      />

      {/* Toolbar */}
      <LibraryToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onImport={handleImport}
        onImportStems={handleImportStems}
        onPreview={handlePreview}
        onImportLib={handleImportLib}
        onExportLib={exportLibrary}
        importing={importing}
        importingStems={importingStems}
        importingLib={importingLib}
        canImport={canImport}
      />

      <EngineBanner />

      <ImportQueue
        jobs={fileDAttente}
        songs={songs}
        onCancel={(jobId) => void cancelJob(jobId)}
        fallbackPolling={jobsFallbackPolling}
      />

      {doublons.length > 0 && (
        <div className="mx-3 mt-3 flex items-center gap-2 rounded-sm border border-[#fbbf24]/40 bg-[#fbbf24]/10 px-3 py-2 text-sm text-[#fbbf24]">
          <span className="flex-1">
            {doublons.length === 1
              ? `« ${doublons[0]} » est déjà dans votre bibliothèque.`
              : `${doublons.length} chants étaient déjà dans votre bibliothèque : ${doublons.join(', ')}.`}
          </span>
          <button
            onClick={() => setDoublons([])}
            aria-label="Masquer l'avertissement"
            className="shrink-0 rounded-sm hover:text-[#fde68a] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {retryError && (
        <div className="mx-3 mt-3 flex items-center gap-2 rounded-sm border border-[#ff6b35]/40 bg-[#ff6b35]/10 px-3 py-2 text-sm text-[#ff6b35]">
          <span className="flex-1">{retryError}</span>
          <button
            onClick={() => setRetryError(null)}
            aria-label="Masquer l'erreur"
            className="shrink-0 hover:text-[#ffb199] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef] rounded-sm"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {previewError && (
        <div className="mx-3 mt-3 flex items-center gap-2 rounded-sm border border-[#ff6b35]/40 bg-[#ff6b35]/10 px-3 py-2 text-sm text-[#ff6b35]">
          <span className="flex-1">{previewError}</span>
          <button
            onClick={() => setPreviewError(null)}
            aria-label="Masquer l'erreur"
            className="shrink-0 hover:text-[#ffb199] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef] rounded-sm"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {previewJob && (
        <PreviewPanel
          previewId={previewJob.id}
          fileName={previewJob.fileName}
          onClose={() => setPreviewJob(null)}
        />
      )}

      {/* Main Content: Browser + Details */}
      <div className="flex-1 flex overflow-hidden">
        {/* Browser List */}
        <div className="flex-1 border-r border-[#404040] overflow-hidden">
          <BrowserList
            songs={filteredAndSortedSongs}
            totalSongsCount={songs.length}
            searchQuery={searchQuery}
            onClearSearch={() => setSearchQuery('')}
            activeJobs={activeJobs}
            selectedSongId={selectedSongId}
            onSelectSong={(song) => setSelectedSongId(song.id)}
            onLoadSong={handleLoad}
            onImport={handleImport}
            canImport={canImport}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
          />
        </div>

        {/* Details Panel */}
        <div className="w-80 bg-[#2a2a2a] overflow-hidden">
          <DetailsPanel
            song={selectedSong}
            job={selectedJob}
            hasSongs={songs.length > 0}
            chargementBloque={chargementBloque}
            onLoad={handleLoad}
            onDelete={deleteSong}
            onExport={exportSong}
            onRetry={handleRetry}
          />
        </div>
      </div>
    </div>
  )
}
