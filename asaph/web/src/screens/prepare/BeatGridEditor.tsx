/**
 * Éditeur de grille rythmique — la parade au risque du Lot 5.
 *
 * La détection automatique se trompe sur du worship rubato : un ralenti sur le
 * dernier refrain, une intro libre au piano, et les temps forts partent d'un
 * cran. Plutôt que d'espérer un détecteur parfait, on donne les trois gestes
 * qui suffisent à remettre une grille droite — battre le tempo, décaler la
 * phase, choisir la métrique — et on assume que le résultat prime sur la
 * détection.
 *
 * La grille produite ici est **régulière par construction** : un tempo, un
 * décalage, une métrique. Elle ne suit donc pas un morceau qui accélère. C'est
 * un choix, pas un oubli : une grille droite sur un morceau presque droit vaut
 * mieux qu'une grille détectée qui se décale, et le mode « saut immédiat »
 * reste là pour tout le reste.
 */

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'

import { BeatGrid } from '../../audio/BeatGrid'
import { usePlayerStore } from '../../store/playerStore'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

/** Au-delà, deux frappes n'appartiennent plus à la même série. */
const SERIE_MAX_MS = 2500

/** Nombre de frappes retenues : assez pour lisser, assez court pour suivre. */
const FRAPPES_RETENUES = 8

const METRIQUES = [3, 4, 6] as const

function tempoDesFrappes(frappes: number[]): number | null {
  if (frappes.length < 2) return null
  const ecarts = frappes.slice(1).map((t, i) => t - frappes[i])
  const moyen = ecarts.reduce((a, b) => a + b, 0) / ecarts.length
  return moyen > 0 ? 60000 / moyen : null
}

export function BeatGridEditor({ onClose }: { onClose: () => void }) {
  const grille = usePlayerStore((s) => s._baseBeatGrid)
  const duration = usePlayerStore((s) => s.duration)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const songBpm = usePlayerStore((s) => s.currentSongBpm)
  const saveBeatGrid = usePlayerStore((s) => s.saveBeatGrid)
  const redetectBeatGrid = usePlayerStore((s) => s.redetectBeatGrid)

  const [bpm, setBpm] = useState(() => grille?.bpm ?? songBpm ?? 120)
  const [metrique, setMetrique] = useState(() => grille?.timeSignature ?? 4)
  const [decalage, setDecalage] = useState(() => grille?.beats[0] ?? 0)
  const [frappes, setFrappes] = useState<number[]>([])
  const [redetection, setRedetection] = useState(false)

  // Changer de chant pendant que le panneau est ouvert doit repartir de la
  // grille du nouveau, pas garder les réglages de l'ancien.
  useEffect(() => {
    if (!grille) return
    setBpm(grille.bpm)
    setMetrique(grille.timeSignature)
    setDecalage(grille.beats[0] ?? 0)
  }, [grille])

  const battre = useCallback(() => {
    const maintenant = performance.now()
    setFrappes((precedentes) => {
      const derniere = precedentes.at(-1)
      const serie =
        derniere !== undefined && maintenant - derniere > SERIE_MAX_MS ? [] : precedentes
      const suite = [...serie, maintenant].slice(-FRAPPES_RETENUES)
      const tempo = tempoDesFrappes(suite)
      if (tempo && tempo > 30 && tempo < 300) setBpm(Number(tempo.toFixed(1)))
      return suite
    })
  }, [])

  const appliquer = async () => {
    const proposee = BeatGrid.synthetic({ bpm, duration, timeSignature: metrique, offset: decalage })
    if (proposee) await saveBeatGrid(proposee)
  }

  const redetecter = async () => {
    if (
      grille?.source === 'manual' &&
      !confirm('La grille a été corrigée à la main. La redétection va l’écraser. Continuer ?')
    ) {
      return
    }
    setRedetection(true)
    try {
      await redetectBeatGrid()
    } finally {
      setRedetection(false)
    }
  }

  const etat = !grille
    ? 'Aucune grille — la quantification retombe sur le saut immédiat'
    : grille.source === 'manual'
      ? `Corrigée à la main · ${grille.bpm.toFixed(1)} BPM · ${grille.timeSignature}/4`
      : `Détectée · ${grille.bpm.toFixed(1)} BPM · ${grille.timeSignature}/4`

  return (
    <div className="fixed right-0 top-14 bottom-0 w-80 bg-[#111122] border-l border-white/5 shadow-2xl z-50 flex flex-col text-left">
      <div className="flex items-center justify-between p-3 border-b border-white/5 bg-[#1a1a2e]">
        <h3 className="text-white/90 text-sm font-bold uppercase tracking-wider">Grille rythmique</h3>
        <button
          onClick={onClose}
          aria-label="Fermer"
          className={`text-[#8b8baa] hover:text-white transition-colors rounded ${FOCUS_RING}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-4">
        <p className="text-[10px] text-[#8b8baa] leading-relaxed">{etat}</p>

        {/* Tap tempo */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-[#9999bb]">Battre le tempo</span>
          <button
            onClick={battre}
            className={`h-16 rounded-sm bg-[#2a2a4a] hover:bg-[#33335a] active:bg-[#3b82f6] text-white text-lg font-bold tracking-widest transition-colors ${FOCUS_RING}`}
          >
            TAP
          </button>
          <span className="text-[10px] text-[#555577] font-mono">
            {frappes.length < 2
              ? 'Frappez sur les temps, au moins deux fois'
              : `${frappes.length} frappes · ${bpm.toFixed(1)} BPM`}
          </span>
        </div>

        {/* Tempo fin */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-[#9999bb]">Tempo</span>
          <div className="flex items-center gap-2">
            <Pas onClick={() => setBpm((v) => Number((v - 0.1).toFixed(1)))} label="−" />
            <input
              type="number"
              value={bpm}
              min={30}
              max={300}
              step={0.1}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                if (!isNaN(v)) setBpm(v)
              }}
              aria-label="Tempo en BPM"
              className="flex-1 h-8 text-center text-sm font-mono bg-[#1a1a2e] text-white rounded-sm border border-white/10 outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <Pas onClick={() => setBpm((v) => Number((v + 0.1).toFixed(1)))} label="+" />
          </div>
        </div>

        {/* Décalage de phase */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-[#9999bb]">
            Décalage du premier temps
          </span>
          <div className="flex items-center gap-2">
            <Pas onClick={() => setDecalage((v) => Number((v - 0.01).toFixed(3)))} label="−" />
            <span className="flex-1 text-center text-sm font-mono text-white">
              {(decalage * 1000).toFixed(0)} ms
            </span>
            <Pas onClick={() => setDecalage((v) => Number((v + 0.01).toFixed(3)))} label="+" />
          </div>
          <button
            onClick={() => setDecalage(Number(currentTime.toFixed(3)))}
            className={`h-7 rounded-sm bg-[#2a2a4a] hover:bg-[#33335a] text-[#9999bb] hover:text-white text-[10px] uppercase tracking-wider transition-colors ${FOCUS_RING}`}
          >
            Caler sur la tête de lecture
          </button>
        </div>

        {/* Métrique */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-[#9999bb]">Mesure</span>
          <div className="flex gap-1">
            {METRIQUES.map((m) => (
              <button
                key={m}
                onClick={() => setMetrique(m)}
                aria-pressed={metrique === m}
                className={`flex-1 h-8 rounded-sm text-xs font-bold transition-colors ${FOCUS_RING} ${
                  metrique === m
                    ? 'bg-[#3b82f6] text-white'
                    : 'bg-[#2a2a4a] text-[#9999bb] hover:bg-[#33335a]'
                }`}
              >
                {m}/4
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-3 border-t border-white/5 flex flex-col gap-2">
        <button
          onClick={appliquer}
          disabled={duration <= 0}
          className={`h-9 rounded-sm bg-[#10b981] hover:bg-[#34d399] text-black text-xs font-bold uppercase tracking-widest transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING}`}
        >
          Appliquer la grille
        </button>
        <button
          onClick={redetecter}
          disabled={redetection}
          className={`h-8 rounded-sm bg-[#2a2a4a] hover:bg-[#33335a] text-[#9999bb] hover:text-white text-[10px] uppercase tracking-wider transition-colors flex items-center justify-center gap-2 disabled:opacity-40 ${FOCUS_RING}`}
        >
          <RefreshCw className={`h-3 w-3 ${redetection ? 'animate-spin' : ''}`} />
          {redetection ? 'Détection…' : 'Redétecter automatiquement'}
        </button>
      </div>
    </div>
  )
}

function Pas({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label === '−' ? 'Diminuer' : 'Augmenter'}
      className={`h-8 w-8 shrink-0 rounded-sm bg-[#2a2a4a] hover:bg-[#33335a] text-[#9999bb] hover:text-white transition-colors ${FOCUS_RING}`}
    >
      {label}
    </button>
  )
}
