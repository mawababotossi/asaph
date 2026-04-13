import { useState, useRef, useEffect } from 'react'
import { X, Upload, Trash2, Play, ChevronLeft, Plus, Music } from 'lucide-react'
import { usePlayerStore } from '../store/playerStore'
import type { AppSettings, PadPack, PadFile } from '../types'
import { api } from '../api/client'

type Tab = 'pad' | 'ai' | 'ui' | 'packs'

const TABS: { id: Tab; label: string }[] = [
  { id: 'pad',   label: 'Pad & Fades' },
  { id: 'ai',    label: 'Séparation IA' },
  { id: 'ui',    label: 'UI & Display' },
  { id: 'packs', label: 'Packs Pad' },
]

const CHROMATIC_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const settings = usePlayerStore(state => state.settings)
  const updateSetting = usePlayerStore(state => state.updateSetting)
  const padFiles = usePlayerStore(state => state.padFiles)
  const padPacks = usePlayerStore(state => state.padPacks)
  const uploadPadFile = usePlayerStore(state => state.uploadPadFile)
  const deletePadFile = usePlayerStore(state => state.deletePadFile)
  const fetchPadFiles = usePlayerStore(state => state.fetchPadFiles)
  const fetchPadPacks = usePlayerStore(state => state.fetchPadPacks)
  const createPadPack = usePlayerStore(state => state.createPadPack)
  const deletePadPack = usePlayerStore(state => state.deletePadPack)

  const [tab, setTab] = useState<Tab>('pad')
  const [uploadError, setUploadError] = useState<string | null>(null)

  // Load pad files and packs lazily
  useEffect(() => { fetchPadFiles(); fetchPadPacks() }, [fetchPadFiles, fetchPadPacks])

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        className="bg-[#111122] border border-white/10 rounded-lg shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-white/5 bg-[#1a1a2e] rounded-t-lg">
          <h2 className="text-white font-bold tracking-wider uppercase text-sm">Paramètres</h2>
          <button
            onClick={onClose}
            className="text-[#8b8baa] hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-white/5 bg-[#151522] px-2">
          {TABS.map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-3 text-xs font-bold uppercase tracking-wide transition-colors border-b-2 ${
                tab === t.id
                  ? 'border-emerald-500 text-white'
                  : 'border-transparent text-[#666688] hover:text-white/80'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 text-sm">
          {tab === 'pad'   && <PadFadesTab settings={settings} updateSetting={updateSetting} />}
          {tab === 'ai'    && <AITab settings={settings} updateSetting={updateSetting} />}
          {tab === 'ui'    && <UITab settings={settings} updateSetting={updateSetting} />}
          {tab === 'packs' && (
            <PacksTab
              padPacks={padPacks}
              padFiles={padFiles}
              settings={settings}
              updateSetting={updateSetting}
              uploadPadFile={uploadPadFile}
              deletePadFile={deletePadFile}
              createPadPack={createPadPack}
              deletePadPack={deletePadPack}
              uploadError={uploadError}
              setUploadError={setUploadError}
            />
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Helper components
// ---------------------------------------------------------------------------

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 border-b border-white/5">
      <label className="text-[#9999bb] text-xs uppercase tracking-wide">{label}</label>
      <div className="flex items-center">{children}</div>
    </div>
  )
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 0.1,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
}) {
  return (
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={e => {
        const v = parseFloat(e.target.value)
        if (!isNaN(v)) onChange(v)
      }}
      className="w-20 bg-[#2a2a4a] text-white text-xs font-mono px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
    />
  )
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!value)}
      className={`w-10 h-5 rounded-full transition-colors ${value ? 'bg-emerald-500' : 'bg-[#2a2a4a]'}`}
    >
      <div
        className={`w-4 h-4 bg-white rounded-full shadow transform transition-transform ${
          value ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

// ---------------------------------------------------------------------------
// Tab contents
// ---------------------------------------------------------------------------

type TabProps = {
  settings: AppSettings
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>
}

function PadFadesTab({ settings, updateSetting }: TabProps) {
  return (
    <div className="flex flex-col">
      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mb-2">Fades Master</h3>
      <Field label="Fade In par défaut (s)">
        <NumberInput value={settings.default_fade_in} onChange={v => updateSetting('default_fade_in', v)} min={0} max={30} step={0.5} />
      </Field>
      <Field label="Fade Out par défaut (s)">
        <NumberInput value={settings.default_fade_out} onChange={v => updateSetting('default_fade_out', v)} min={0} max={30} step={0.5} />
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Transitions Pad</h3>
      <Field label="Vitesse fade pad in (s)">
        <NumberInput value={settings.pad_fade_in_speed} onChange={v => updateSetting('pad_fade_in_speed', v)} min={0} max={10} step={0.5} />
      </Field>
      <Field label="Vitesse fade pad out (s)">
        <NumberInput value={settings.pad_fade_out_speed} onChange={v => updateSetting('pad_fade_out_speed', v)} min={0} max={10} step={0.5} />
      </Field>
      <Field label="Auto-transition pad">
        <Toggle value={settings.pad_auto_transition} onChange={v => updateSetting('pad_auto_transition', v)} />
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Pad par défaut</h3>
      <Field label="Preset">
        <select
          value={settings.default_pad_preset}
          onChange={e => updateSetting('default_pad_preset', e.target.value as any)}
          className="bg-[#2a2a4a] text-white text-xs px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500"
        >
          <option value="warm">Warm</option>
          <option value="bright">Bright</option>
          <option value="strings">Strings</option>
        </select>
      </Field>
      <Field label="Volume par défaut (%)">
        <NumberInput value={settings.default_pad_volume} onChange={v => updateSetting('default_pad_volume', v)} min={0} max={100} step={1} />
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Crossfade</h3>
      <Field label="Durée crossfade (s)">
        <NumberInput value={settings.crossfade_duration} onChange={v => updateSetting('crossfade_duration', v)} min={0} max={15} step={0.5} />
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Navigation</h3>
      <Field label="Navigation entre sections">
        <select
          value={settings.section_nav_mode ?? 'finish_first'}
          onChange={e => updateSetting('section_nav_mode', e.target.value as any)}
          className="bg-[#2a2a4a] text-white text-xs px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500"
        >
          <option value="finish_first">Finir la section en cours</option>
          <option value="immediate">Saut immédiat</option>
        </select>
      </Field>
    </div>
  )
}

function AITab({ settings, updateSetting }: TabProps) {
  return (
    <div className="flex flex-col">
      <Field label="Modèle de séparation">
        <select
          value={settings.default_model}
          onChange={e => updateSetting('default_model', e.target.value)}
          className="bg-[#2a2a4a] text-white text-xs px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500"
        >
          <option value="bs_roformer">BS-Roformer (recommandé)</option>
          <option value="htdemucs_6s">HTDemucs 6S</option>
        </select>
      </Field>
      <Field label="Shifts (1-5)">
        <NumberInput value={settings.default_shifts} onChange={v => updateSetting('default_shifts', v)} min={1} max={5} step={1} />
      </Field>
      <Field label="Overlap (0.1-0.9)">
        <NumberInput value={settings.default_overlap} onChange={v => updateSetting('default_overlap', v)} min={0.1} max={0.9} step={0.05} />
      </Field>
      <p className="text-[#666688] text-[10px] mt-4">
        Ces valeurs deviennent les valeurs initiales dans la fenêtre d'import.
        Shifts/overlap plus élevés = meilleure qualité mais plus lent.
      </p>
    </div>
  )
}

function UITab({ settings, updateSetting }: TabProps) {
  const stemColorKeys: { key: keyof AppSettings; label: string }[] = [
    { key: 'stem_color_vocals', label: 'Voix' },
    { key: 'stem_color_drums',  label: 'Drums' },
    { key: 'stem_color_bass',   label: 'Basse' },
    { key: 'stem_color_guitar', label: 'Guitare' },
    { key: 'stem_color_piano',  label: 'Piano' },
    { key: 'stem_color_other',  label: 'Other' },
  ]

  return (
    <div className="flex flex-col">
      <Field label="Zoom waveform">
        <NumberInput value={settings.waveform_zoom} onChange={v => updateSetting('waveform_zoom', v)} min={0.5} max={4} step={0.25} />
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Couleurs stems</h3>
      {stemColorKeys.map(({ key, label }) => (
        <Field key={key} label={label}>
          <input
            type="color"
            value={settings[key] as string}
            onChange={e => updateSetting(key, e.target.value as any)}
            className="w-10 h-7 rounded cursor-pointer bg-transparent border border-white/10"
          />
        </Field>
      ))}

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Raccourcis clavier</h3>
      <div className="text-[11px] text-[#9999bb] font-mono space-y-1">
        <div><span className="text-white/80">Space</span> — Play/Pause</div>
        <div><span className="text-white/80">L</span> — Toggle Loop</div>
        <div><span className="text-white/80">P</span> — Toggle Pad</div>
        <div><span className="text-white/80">← →</span> — Skip ±5s</div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Packs Tab
// ---------------------------------------------------------------------------

function PacksTab({
  padPacks,
  padFiles,
  settings,
  updateSetting,
  uploadPadFile,
  deletePadFile,
  createPadPack,
  deletePadPack,
  uploadError,
  setUploadError,
}: {
  padPacks: PadPack[]
  padFiles: PadFile[]
  settings: AppSettings
  updateSetting: TabProps['updateSetting']
  uploadPadFile: (file: File, packId?: string, note?: string) => Promise<void>
  deletePadFile: (id: string) => void
  createPadPack: (name: string) => Promise<PadPack>
  deletePadPack: (packId: string) => Promise<void>
  uploadError: string | null
  setUploadError: (e: string | null) => void
}) {
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null)

  const handleCreatePack = async () => {
    const name = prompt('Nom du pack :')
    if (!name?.trim()) return
    try {
      const pack = await createPadPack(name.trim())
      setSelectedPackId(pack.id)
    } catch (e: any) {
      console.error('Failed to create pack', e)
    }
  }

  const handleDeletePack = async (packId: string) => {
    if (!confirm('Supprimer ce pack et tous ses fichiers ?')) return
    await deletePadPack(packId)
    if (selectedPackId === packId) setSelectedPackId(null)
  }

  // Detail view for a specific pack
  if (selectedPackId) {
    const pack = padPacks.find(p => p.id === selectedPackId)
    if (!pack) {
      setSelectedPackId(null)
      return null
    }
    return (
      <PackDetailView
        pack={pack}
        padFiles={padFiles.filter(f => f.pack_id === pack.id)}
        onBack={() => setSelectedPackId(null)}
        uploadPadFile={uploadPadFile}
        deletePadFile={deletePadFile}
        uploadError={uploadError}
        setUploadError={setUploadError}
      />
    )
  }

  // List view
  return (
    <div className="flex flex-col">
      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mb-2">Source du Pad</h3>
      <Field label="Source active">
        <select
          value={settings.pad_source}
          onChange={e => updateSetting('pad_source', e.target.value)}
          className="bg-[#2a2a4a] text-white text-xs px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500 min-w-[160px]"
        >
          <option value="synth">Synth (par défaut)</option>
          {padPacks.map(p => {
            const count = padFiles.filter(f => f.pack_id === p.id).length
            return (
              <option key={p.id} value={p.id}>{p.name} ({count}/12)</option>
            )
          })}
        </select>
      </Field>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2">Packs disponibles</h3>
      <div className="flex flex-col gap-2">
        <button
          onClick={handleCreatePack}
          className="flex items-center justify-center gap-2 py-3 border border-dashed border-white/15 rounded text-[#9999bb] hover:bg-white/5 transition-colors text-xs"
        >
          <Plus className="h-4 w-4" />
          Nouveau pack
        </button>

        {padPacks.length === 0 ? (
          <p className="text-[#555577] text-xs text-center py-4">Aucun pack créé</p>
        ) : (
          padPacks.map(pack => {
            const fileCount = padFiles.filter(f => f.pack_id === pack.id).length
            const isActive = settings.pad_source === pack.id
            return (
              <div
                key={pack.id}
                className={`flex items-center justify-between p-3 rounded border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-[#1a1a2e] border-white/5 hover:border-white/15'
                }`}
                onClick={() => setSelectedPackId(pack.id)}
              >
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <div className="shrink-0 w-8 h-8 rounded bg-white/5 flex items-center justify-center">
                    <Music className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-white/90 text-xs font-medium truncate">{pack.name}</span>
                    <span className="text-[#666688] text-[10px]">{fileCount}/12 fichiers</span>
                    {isActive && <span className="text-emerald-400 text-[10px]">Source active</span>}
                  </div>
                </div>
                <button
                  onClick={e => { e.stopPropagation(); handleDeletePack(pack.id) }}
                  className="text-red-400 hover:bg-red-500/20 p-1.5 rounded transition-colors shrink-0"
                  title="Supprimer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pack Detail View — 12-note grid
// ---------------------------------------------------------------------------

function PackDetailView({
  pack,
  padFiles,
  onBack,
  uploadPadFile,
  deletePadFile,
  uploadError,
  setUploadError,
}: {
  pack: PadPack
  padFiles: PadFile[]
  onBack: () => void
  uploadPadFile: (file: File, packId?: string, note?: string) => Promise<void>
  deletePadFile: (id: string) => void
  uploadError: string | null
  setUploadError: (e: string | null) => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadingNote, setUploadingNote] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const fileByNote = new Map<string, PadFile>()
  for (const f of padFiles) {
    if (f.note) fileByNote.set(f.note, f)
  }

  const handleUploadForNote = (note: string) => {
    setUploadingNote(note)
    setUploadError(null)
    fileInputRef.current?.click()
  }

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !uploadingNote) return
    setUploadError(null)
    try {
      await uploadPadFile(file, pack.id, uploadingNote)
    } catch (err: any) {
      setUploadError(err?.message || "Erreur lors de l'upload")
    }
    setUploadingNote(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleDeleteFile = (fileId: string) => {
    deletePadFile(fileId)
  }

  const togglePreview = (fileId: string) => {
    if (previewId === fileId) {
      audioRef.current?.pause()
      audioRef.current = null
      setPreviewId(null)
    } else {
      audioRef.current?.pause()
      const audio = new Audio(api.padFileAudioUrl(fileId))
      audio.play().catch(console.error)
      audio.onended = () => { setPreviewId(null); audioRef.current = null }
      audioRef.current = audio
      setPreviewId(fileId)
    }
  }

  // Cleanup on unmount
  useEffect(() => {
    return () => { audioRef.current?.pause() }
  }, [])

  return (
    <div className="flex flex-col">
      <button
        onClick={onBack}
        className="flex items-center gap-1 text-[#9999bb] hover:text-white text-xs mb-4 self-start transition-colors"
      >
        <ChevronLeft className="h-4 w-4" />
        Retour aux packs
      </button>

      <h3 className="text-xs uppercase tracking-widest text-emerald-400 mb-3">{pack.name}</h3>

      {uploadError && (
        <div className="text-red-400 text-xs bg-red-500/10 border border-red-500/20 rounded px-3 py-2 mb-3">
          {uploadError}
        </div>
      )}

      <input
        type="file"
        accept="audio/*"
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileSelected}
      />

      <div className="grid grid-cols-4 gap-2">
        {CHROMATIC_NOTES.map(note => {
          const file = fileByNote.get(note)
          const isPreviewing = file ? previewId === file.id : false

          return (
            <div
              key={note}
              className={`rounded border p-2 flex flex-col items-center gap-1.5 min-h-[80px] justify-center transition-colors ${
                file
                  ? 'bg-emerald-500/5 border-emerald-500/20'
                  : 'bg-[#1a1a2e] border-white/5'
              }`}
            >
              <span className={`text-xs font-bold ${file ? 'text-emerald-400' : 'text-[#666688]'}`}>
                {note}
              </span>

              {file ? (
                <>
                  <span className="text-[10px] text-white/60 truncate max-w-full px-1" title={file.filename}>
                    {file.filename}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => togglePreview(file.id)}
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
                        isPreviewing
                          ? 'bg-emerald-500 text-black'
                          : 'bg-white/10 text-emerald-400 hover:bg-emerald-500/20'
                      }`}
                      title={isPreviewing ? 'Arrêter' : 'Écouter'}
                    >
                      {isPreviewing
                        ? <span className="text-[8px] font-bold">■</span>
                        : <Play className="h-2.5 w-2.5" />
                      }
                    </button>
                    <button
                      onClick={() => handleDeleteFile(file.id)}
                      className="text-red-400 hover:bg-red-500/20 p-1 rounded transition-colors"
                      title="Supprimer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </>
              ) : (
                <button
                  onClick={() => handleUploadForNote(note)}
                  className="text-[#666688] hover:text-emerald-400 hover:bg-white/5 p-1.5 rounded transition-colors"
                  title={`Uploader pour ${note}`}
                >
                  <Upload className="h-4 w-4" />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <p className="text-[#555577] text-[10px] mt-3 text-center">
        Cliquez sur une note vide pour uploader un fichier audio (max 10 Mo).
        Le pad sélectionnera automatiquement le fichier correspondant à la tonalité du morceau.
      </p>
    </div>
  )
}
