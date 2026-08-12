/**
 * L'éditeur de paroles — samedi soir.
 *
 * Tout ce qui demande de la réflexion vit ici (P2) : saisir le texte, le
 * découper en blocs, dire quelle section chante quoi. L'écran de scène ne fait
 * ensuite qu'afficher le résultat, et ne gagne aucun contrôle.
 *
 * L'import ne remplace jamais un texte existant sans le dire : un analyseur de
 * texte libre se trompe forcément quelque part, et écraser trente minutes de
 * saisie sur un pari serait le pire défaut que ce panneau puisse avoir.
 */

import { useRef, useState } from 'react'
import { ChevronDown, ChevronUp, FileUp, Loader2, Plus } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import type { LyricBlock } from '../../types'
import { BlocParoles } from './lyrics/BlocParoles'

/** Extensions proposées par le sélecteur de fichier. Le serveur fait foi. */
const EXTENSIONS = '.txt,.text,.md,.lrc,.cho,.chopro,.chordpro,.crd,.pro'

function blocVide(): LyricBlock {
  return {
    id: `local-${Math.random().toString(36).slice(2, 10)}`,
    label: '',
    lines: [{ text: '', chords: null, at: null }],
    section_ids: [],
    suppose: false,
  }
}

export function LyricsEditor() {
  const lyrics = usePlayerStore((s) => s.currentSongLyrics)
  const sections = usePlayerStore((s) => s.currentSongSections)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const saveLyrics = usePlayerStore((s) => s.saveLyrics)
  const importLyrics = usePlayerStore((s) => s.importLyrics)

  const [ouvert, setOuvert] = useState(false)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const champFichier = useRef<HTMLInputElement>(null)

  if (!currentSongId) return null

  const remplacer = (rang: number, bloc: LyricBlock) =>
    void saveLyrics(lyrics.map((existant, i) => (i === rang ? bloc : existant)))

  const importer = async (fichier: File) => {
    setErreur(null)
    setEnCours(true)
    try {
      const proposes = await importLyrics(fichier)
      if (proposes.length === 0) {
        setErreur('Aucune parole trouvée dans ce fichier.')
        return
      }
      // Les blocs existants sont conservés : l'import ajoute au lieu de
      // remplacer. Supprimer ce qu'on ne voulait pas garder est un geste
      // réversible ; retrouver un texte effacé ne l'est pas.
      await saveLyrics([...lyrics, ...proposes])
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Import impossible.')
    } finally {
      setEnCours(false)
    }
  }

  return (
    // Ouvert, le panneau ne dépasse jamais la moitié de la colonne : au-delà il
    // poussait le mixer hors de l'écran, dans une colonne en `overflow-hidden`
    // qui le tronquait sans le dire. Les formes d'onde, elles, cèdent la place —
    // on n'en a pas besoin pendant qu'on tape des paroles, et refermer le
    // panneau les rend intactes.
    <div className={`border-t border-white/5 ${ouvert ? 'flex flex-col min-h-0 max-h-[50%]' : ''}`}>
      <button
        className="w-full shrink-0 flex items-center justify-between px-4 py-2 text-xs text-white/50 hover:text-white/70 hover:bg-white/[0.02] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => setOuvert(!ouvert)}
      >
        <span>Paroles ({lyrics.length})</span>
        {ouvert ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {ouvert && (
        <div className="px-4 pb-3 space-y-2 flex flex-col min-h-0">
          <div className="shrink-0 flex items-center gap-4">
            <button
              className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded-sm"
              onClick={() => void saveLyrics([...lyrics, blocVide()])}
            >
              <Plus size={12} />
              Ajouter un bloc
            </button>

            <button
              className="flex items-center gap-1.5 text-xs text-white/50 hover:text-white/80 transition-colors disabled:opacity-40"
              disabled={enCours}
              onClick={() => champFichier.current?.click()}
            >
              {enCours ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />}
              Importer un fichier
            </button>

            <input
              ref={champFichier}
              type="file"
              accept={EXTENSIONS}
              className="hidden"
              onChange={(e) => {
                const fichier = e.target.files?.[0]
                // Le champ est remis à zéro pour que réimporter le même
                // fichier après une correction déclenche bien un changement.
                e.target.value = ''
                if (fichier) void importer(fichier)
              }}
            />
          </div>

          {erreur && (
            <p role="alert" className="text-xs text-red-400/90">
              {erreur}
            </p>
          )}

          {lyrics.length === 0 && (
            <p className="text-xs text-white/40 bg-white/[0.02] border border-dashed border-white/10 rounded-md px-3 py-2 text-center">
              Aucune parole pour ce chant. Collez le texte bloc par bloc, ou
              importez un fichier .txt, .lrc ou ChordPro.
            </p>
          )}

          {/* Les blocs défilent chez eux.
              Sans ce conteneur, un chant à huit blocs en cachait la moitié :
              le panneau vit dans une colonne en `overflow-hidden`, donc tout ce
              qui dépassait n'était pas seulement hors écran — il était
              inatteignable, sans la moindre barre de défilement pour le
              suggérer. */}
          <div
            data-testid="blocs-paroles"
            className="flex-1 min-h-0 overflow-y-auto space-y-2 -mr-1 pr-1"
          >
            {lyrics.map((bloc, rang) => (
              <BlocParoles
                key={bloc.id}
                bloc={bloc}
                sections={sections}
                onChange={(modifie) => remplacer(rang, modifie)}
                onDelete={() => void saveLyrics(lyrics.filter((_, i) => i !== rang))}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
