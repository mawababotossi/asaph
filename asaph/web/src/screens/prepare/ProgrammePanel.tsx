/**
 * Programmer le culte — l'onglet PROGRAMME de l'écran PRÉPARER.
 *
 * Deux colonnes : à gauche ce qu'on peut jouer, à droite ce qu'on jouera. C'est
 * le seul endroit d'Asaph où l'on décide d'un *déroulé* plutôt que du contenu
 * d'un chant, et il vit en préparation parce que c'est un travail du samedi
 * soir : l'écran de scène, lui, n'en montre que le résultat.
 *
 * Un programme actif, et un seul : c'est celui que JOUER suit. Le désactiver
 * rend toute la bibliothèque, ce qui reste le comportement d'Asaph sans
 * programme — le mode programmé s'ajoute, il ne remplace pas.
 */

import { Check, Plus, Trash2 } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { BibliothequeProgramme } from './programme/BibliothequeProgramme'
import { DerouleProgramme } from './programme/DerouleProgramme'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

/** Le nom qu'on donne à un programme neuf : la date du jour, qu'on corrige après. */
function nomParDefaut(): string {
  return `Culte du ${new Date().toLocaleDateString('fr-FR')}`
}

export function ProgrammePanel() {
  const programmes = usePlayerStore((s) => s.programmes)
  const programmeEditeId = usePlayerStore((s) => s.programmeEditeId)
  const programmeActifId = usePlayerStore((s) => s.programmeActifId)
  const setProgrammeEdite = usePlayerStore((s) => s.setProgrammeEdite)
  const creerProgramme = usePlayerStore((s) => s.creerProgramme)
  const renommerProgramme = usePlayerStore((s) => s.renommerProgramme)
  const supprimerProgramme = usePlayerStore((s) => s.supprimerProgramme)
  const activerProgramme = usePlayerStore((s) => s.activerProgramme)

  const programme = programmes.find((p) => p.id === programmeEditeId) ?? null
  const actif = programme !== null && programme.id === programmeActifId

  const supprimer = () => {
    if (!programme) return
    if (!confirm(`Supprimer le programme « ${programme.name || 'sans nom'} » ?`)) return
    void supprimerProgramme(programme.id)
  }

  return (
    <main className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-2 bg-[#0e0e1c] border-b border-white/5 shrink-0">
        <select
          value={programmeEditeId ?? ''}
          onChange={(e) => setProgrammeEdite(e.target.value || null)}
          aria-label="Programme à modifier"
          className={`bg-[#2a2a4a] text-white text-xs font-bold px-2 py-1.5 rounded border-none outline-none max-w-[220px] ${FOCUS_RING}`}
        >
          {programmes.length === 0 && <option value="">Aucun programme</option>}
          {programmes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || 'Sans nom'}
              {p.id === programmeActifId ? ' ●' : ''}
            </option>
          ))}
        </select>

        <button
          onClick={() => void creerProgramme(nomParDefaut())}
          className={`flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1.5 rounded bg-[#2a2a4a] text-white/80 hover:bg-[#333355] transition-colors ${FOCUS_RING}`}
        >
          <Plus className="h-3 w-3" /> Nouveau
        </button>

        {programme && (
          <>
            <input
              type="text"
              value={programme.name}
              onChange={(e) => void renommerProgramme(programme.id, e.target.value)}
              aria-label="Nom du programme"
              placeholder="Nom du programme"
              className={`bg-black/20 text-white text-xs px-2 py-1.5 rounded border-none outline-none flex-1 min-w-0 ${FOCUS_RING}`}
            />

            {/* Activer et désactiver sont le même geste : le bouton dit l'état
                courant, et l'appuyer une seconde fois rend la bibliothèque. */}
            <button
              onClick={() => void activerProgramme(actif ? null : programme.id)}
              aria-pressed={actif}
              className={`flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded transition-colors ${FOCUS_RING} ${
                actif
                  ? 'bg-emerald-600/30 text-emerald-300'
                  : 'bg-[#2a2a4a] text-white/80 hover:bg-[#333355]'
              }`}
            >
              <Check className="h-3 w-3" />
              {actif ? 'En scène' : 'Mettre en scène'}
            </button>

            <button
              onClick={supprimer}
              aria-label="Supprimer le programme"
              className={`p-1.5 rounded text-red-400 hover:bg-red-500/20 transition-colors ${FOCUS_RING}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>

      {programmes.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-8">
          <h2 className="text-lg font-semibold text-[#d1d5db]">Aucun programme</h2>
          <p className="text-sm text-[#9ca3af] max-w-md">
            Un programme dit quels chants on joue, réduits à quelles sections et dans
            quel ordre. L’écran de scène ne montrera plus que cela.
          </p>
          <button
            onClick={() => void creerProgramme(nomParDefaut())}
            className={`flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-4 py-2 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/40 transition-colors ${FOCUS_RING}`}
          >
            <Plus className="h-4 w-4" /> Créer un programme
          </button>
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-2 overflow-hidden divide-x divide-white/5">
          <section className="flex flex-col overflow-hidden">
            <h2 className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-[#666688] shrink-0">
              Bibliothèque
            </h2>
            <BibliothequeProgramme programme={programme} />
          </section>

          <section className="flex flex-col overflow-hidden">
            <h2 className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-[#666688] shrink-0">
              Déroulé
            </h2>
            <DerouleProgramme programme={programme} />
          </section>
        </div>
      )}
    </main>
  )
}
