/**
 * Panneau de réglages de l'écran PRÉPARER.
 *
 * Remplace `SettingsModal.tsx` : le contenu est réparti en onglets, chacun dans
 * son fichier, et la surface visible est ramenée à huit réglages. Ce panneau
 * n'existe que sur PRÉPARER — l'écran JOUER n'ouvre aucune fenêtre.
 */

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

import { usePlayerStore } from '../../../store/playerStore'
import { AdvancedTab } from './AdvancedTab'
import { AudioTab } from './AudioTab'
import { GeneralTab } from './GeneralTab'
import { PacksTab } from './PacksTab'
import { RemoteTab } from './RemoteTab'

type Onglet = 'general' | 'audio' | 'packs' | 'telecommande' | 'avance'

const ONGLETS: { id: Onglet; label: string }[] = [
  { id: 'general', label: 'Général' },
  { id: 'audio', label: 'Audio & pad' },
  { id: 'packs', label: 'Packs pad' },
  { id: 'telecommande', label: 'Télécommande' },
  { id: 'avance', label: 'Avancé' },
]

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = usePlayerStore((state) => state.settings)
  const updateSetting = usePlayerStore((state) => state.updateSetting)
  const padFiles = usePlayerStore((state) => state.padFiles)
  const padPacks = usePlayerStore((state) => state.padPacks)
  const uploadPadFile = usePlayerStore((state) => state.uploadPadFile)
  const deletePadFile = usePlayerStore((state) => state.deletePadFile)
  const fetchPadFiles = usePlayerStore((state) => state.fetchPadFiles)
  const fetchPadPacks = usePlayerStore((state) => state.fetchPadPacks)
  const createPadPack = usePlayerStore((state) => state.createPadPack)
  const deletePadPack = usePlayerStore((state) => state.deletePadPack)

  const [onglet, setOnglet] = useState<Onglet>('general')
  const [uploadError, setUploadError] = useState<string | null>(null)

  useEffect(() => {
    fetchPadFiles()
    fetchPadPacks()
  }, [fetchPadFiles, fetchPadPacks])

  // Échap ferme le panneau : équivalent clavier du clic sur le fond.
  useEffect(() => {
    const fermerSurEchap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', fermerSurEchap)
    return () => window.removeEventListener('keydown', fermerSurEchap)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        className="bg-[#111122] border border-white/10 rounded-lg shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-white/5 bg-[#1a1a2e] rounded-t-lg">
          <h2 className="text-white font-bold tracking-wider uppercase text-sm">Réglages</h2>
          <button onClick={onClose} aria-label="Fermer" className={`text-[#8b8baa] hover:text-white transition-colors rounded ${FOCUS_RING}`}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex border-b border-white/5 bg-[#151522] px-2">
          {ONGLETS.map((o) => (
            <button
              key={o.id}
              onClick={() => setOnglet(o.id)}
              className={`px-4 py-3 text-xs font-bold uppercase tracking-wide transition-colors border-b-2 ${FOCUS_RING} focus-visible:ring-inset ${
                onglet === o.id
                  ? 'border-emerald-500 text-white'
                  : 'border-transparent text-[#666688] hover:text-white/80'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-sm">
          {onglet === 'general' && <GeneralTab settings={settings} updateSetting={updateSetting} />}
          {onglet === 'audio' && (
            <AudioTab
              settings={settings}
              updateSetting={updateSetting}
              padPacks={padPacks}
              padFiles={padFiles}
            />
          )}
          {onglet === 'packs' && (
            <PacksTab
              padPacks={padPacks}
              padFiles={padFiles}
              uploadPadFile={uploadPadFile}
              deletePadFile={deletePadFile}
              createPadPack={createPadPack}
              deletePadPack={deletePadPack}
              uploadError={uploadError}
              setUploadError={setUploadError}
            />
          )}
          {onglet === 'telecommande' && <RemoteTab />}
          {onglet === 'avance' && <AdvancedTab settings={settings} updateSetting={updateSetting} />}
        </div>
      </div>
    </div>
  )
}
