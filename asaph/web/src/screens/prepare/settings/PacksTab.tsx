/**
 * Onglet « Packs pad » — liste des packs et création/suppression.
 *
 * Le détail d'un pack (grille des douze notes) vit dans `PackDetail`.
 */

import { useState } from 'react'
import { Music, Plus, Trash2 } from 'lucide-react'

import type { PadFile, PadPack } from '../../../types'
import { PackDetail } from './PackDetail'

export function PacksTab({
  padPacks,
  padFiles,
  uploadPadFile,
  deletePadFile,
  createPadPack,
  deletePadPack,
  uploadError,
  setUploadError,
}: {
  padPacks: PadPack[]
  padFiles: PadFile[]
  uploadPadFile: (file: File, packId?: string, note?: string) => Promise<void>
  deletePadFile: (id: string) => void
  createPadPack: (name: string) => Promise<PadPack>
  deletePadPack: (packId: string) => Promise<void>
  uploadError: string | null
  setUploadError: (e: string | null) => void
}) {
  const [packSelectionne, setPackSelectionne] = useState<string | null>(null)

  const creerPack = async () => {
    const nom = prompt('Nom du pack :')
    if (!nom?.trim()) return
    try {
      const pack = await createPadPack(nom.trim())
      setPackSelectionne(pack.id)
    } catch (e) {
      console.error('Création du pack impossible', e)
    }
  }

  const supprimerPack = async (packId: string) => {
    if (!confirm('Supprimer ce pack et tous ses fichiers ?')) return
    await deletePadPack(packId)
    if (packSelectionne === packId) setPackSelectionne(null)
  }

  const pack = padPacks.find((p) => p.id === packSelectionne)
  if (packSelectionne && pack) {
    return (
      <PackDetail
        pack={pack}
        padFiles={padFiles.filter((f) => f.pack_id === pack.id)}
        onBack={() => setPackSelectionne(null)}
        uploadPadFile={uploadPadFile}
        deletePadFile={deletePadFile}
        uploadError={uploadError}
        setUploadError={setUploadError}
      />
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        onClick={creerPack}
        className="flex items-center justify-center gap-2 py-3 border border-dashed border-white/15 rounded text-[#9999bb] hover:bg-white/5 transition-colors text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"
      >
        <Plus className="h-4 w-4" />
        Nouveau pack
      </button>

      {padPacks.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 text-center py-6 px-3 rounded border border-white/5 bg-[#1a1a2e]">
          <Music className="h-5 w-5 text-[#555577]" />
          <p className="text-[#9999bb] text-xs">Aucun pack pour le moment</p>
          <p className="text-[#555577] text-[10px] max-w-[220px]">
            Le pad utilise le synthé intégré tant qu'aucun pack n'est créé.
          </p>
        </div>
      ) : (
        padPacks.map((p) => {
          const nombre = padFiles.filter((f) => f.pack_id === p.id).length
          return (
            <div
              key={p.id}
              className="flex items-center justify-between p-3 rounded border bg-[#1a1a2e] border-white/5 hover:border-white/15 transition-colors cursor-pointer"
              onClick={() => setPackSelectionne(p.id)}
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="shrink-0 w-8 h-8 rounded bg-white/5 flex items-center justify-center">
                  <Music className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-white/90 text-xs font-medium truncate">{p.name}</span>
                  <span className="text-[#666688] text-[10px]">
                    {nombre} fichier{nombre > 1 ? 's' : ''}
                    {nombre > 0 && nombre < 12 ? ' · autres tonalités transposées' : ''}
                  </span>
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  supprimerPack(p.id)
                }}
                aria-label={`Supprimer le pack ${p.name}`}
                className="text-red-400 hover:bg-red-500/20 p-1.5 rounded transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })
      )}

      <p className="text-[#555577] text-[10px] mt-2">
        La source active du pad se choisit dans l'onglet « Audio &amp; pad ».
      </p>
    </div>
  )
}
