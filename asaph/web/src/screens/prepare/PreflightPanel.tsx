/**
 * Le pré-vol — la dernière chose qu'on regarde avant de monter sur scène.
 *
 * Il vit sur PRÉPARER, jamais sur JOUER : c'est une liste qu'on lit, et lire
 * une liste n'est pas un geste de scène. Il s'ouvre de deux façons — à la
 * demande, par le bouton de la barre du haut, ou de lui-même quand on lance le
 * culte alors qu'une vérification est au rouge.
 *
 * Il ne bloque rien. Le bouton « Lancer quand même » est toujours là, et il
 * est là exprès : à 10 h 25, c'est l'humain qui décide, et un logiciel qui
 * refuse de démarrer serait pire que le problème qu'il croit prévenir.
 */

import { useEffect } from 'react'
import { RefreshCw, X } from 'lucide-react'

import { usePlayerStore } from '../../store/playerStore'
import { pireGravite } from '../../store/preflight'
import { LignePrevol } from './preflight/LignePrevol'
import { TestDeSon } from './preflight/TestDeSon'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

const RESUME: Record<string, string> = {
  ok: 'Tout est prêt.',
  inconnu: 'Prêt, à quelques inconnues près.',
  attention: 'Jouable, avec des réserves.',
  probleme: 'Quelque chose ne tiendra pas.',
}

export function PreflightPanel({
  onClose,
  onLancer,
}: {
  onClose: () => void
  /** Aller sur scène malgré tout. Absent quand le panneau est ouvert à la main. */
  onLancer?: () => void
}) {
  const prevol = usePlayerStore((s) => s.prevol)
  const enCours = usePlayerStore((s) => s.prevolEnCours)
  const lancerLePrevol = usePlayerStore((s) => s.lancerLePrevol)
  const toutPrecharger = usePlayerStore((s) => s.toutPrecharger)
  const preloadProgress = usePlayerStore((s) => s.preloadProgress)

  // Un pré-vol ouvert à la main sur un verdict d'il y a une heure ne vaudrait
  // rien : on remesure à l'ouverture, sans attendre que quelqu'un le demande.
  useEffect(() => {
    void lancerLePrevol()
  }, [lancerLePrevol])

  useEffect(() => {
    const fermerSurEchap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', fermerSurEchap)
    return () => window.removeEventListener('keydown', fermerSurEchap)
  }, [onClose])

  const pire = pireGravite(prevol)

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Pré-vol"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-white/10 bg-[#111122] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between rounded-t-lg border-b border-white/5 bg-[#1a1a2e] p-4">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">Pré-vol</h2>
            <p className="mt-0.5 text-xs text-[#8b8baa]">
              {enCours ? 'Vérification en cours…' : (RESUME[pire] ?? '')}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className={`rounded text-[#8b8baa] transition-colors hover:text-white ${FOCUS}`}
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <ul className="flex-1 overflow-y-auto px-5 py-2">
          {prevol.map((verification) => (
            <LignePrevol key={verification.id} verification={verification}>
              {verification.id === 'son' && <TestDeSon />}
              {verification.id === 'cache' && verification.gravite === 'attention' && (
                <button
                  onClick={() => void toutPrecharger()}
                  disabled={preloadProgress !== null}
                  className={`rounded-sm bg-[#3a3a4e] px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#4a4a62] disabled:opacity-40 ${FOCUS}`}
                >
                  {preloadProgress === null
                    ? 'Tout précharger'
                    : `Préchargement… ${Math.round(preloadProgress * 100)} %`}
                </button>
              )}
            </LignePrevol>
          ))}
        </ul>

        <footer className="flex items-center justify-between gap-3 rounded-b-lg border-t border-white/5 bg-[#151522] p-4">
          <button
            onClick={() => void lancerLePrevol()}
            disabled={enCours}
            className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[#8b8baa] transition-colors hover:text-white disabled:opacity-40 ${FOCUS}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${enCours ? 'animate-spin' : ''}`} />
            Revérifier
          </button>

          {onLancer && (
            <button
              onClick={onLancer}
              className={`rounded-sm bg-[#10b981] px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-black transition-colors hover:bg-[#34d399] ${FOCUS}`}
            >
              {pire === 'probleme' ? 'Lancer quand même' : 'Lancer le culte'}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
