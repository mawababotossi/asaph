/**
 * Le test de son : deux secondes de bruit rose, un vumètre, et une question.
 *
 * La question est le cœur du dispositif. Le vumètre dit si Asaph produit du
 * son ; seule une oreille dit si la salle l'entend. Croiser les deux réponses
 * est ce qui permet d'écrire « la panne est en aval » plutôt que « quelque
 * chose ne va pas ».
 */

import { Volume2 } from 'lucide-react'

import { positionDuVumetre } from '../../../audio/TestSon'
import { usePlayerStore } from '../../../store/playerStore'

const BOUTON =
  'rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

export function TestDeSon() {
  const enCours = usePlayerStore((s) => s.testSonEnCours)
  const niveau = usePlayerStore((s) => s.testSonNiveau)
  const resultat = usePlayerStore((s) => s.testSonResultat)
  const entendu = usePlayerStore((s) => s.sonEntendu)
  const demarrer = usePlayerStore((s) => s.demarrerLeTestSon)
  const declarer = usePlayerStore((s) => s.declarerSonEntendu)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <button
          onClick={() => void demarrer()}
          disabled={enCours}
          className={`${BOUTON} flex items-center gap-1.5 bg-[#3a3a4e] text-white hover:bg-[#4a4a62] disabled:opacity-40`}
        >
          <Volume2 className="h-3.5 w-3.5" />
          {enCours ? 'En cours…' : 'Tester le son'}
        </button>

        {/* Le vumètre est décoratif pour qui entend ; il est l'information
            principale pour qui n'entend rien. */}
        <div
          role="meter"
          aria-label="Niveau de sortie"
          aria-valuenow={Math.round(positionDuVumetre(niveau) * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 flex-1 overflow-hidden rounded-full bg-[#1a1a2e]"
        >
          <div
            className="h-full bg-[#10b981] transition-[width] duration-75"
            style={{ width: `${positionDuVumetre(niveau) * 100}%` }}
          />
        </div>
      </div>

      {resultat && entendu === null && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#c7c7de]">L’avez-vous entendu dans la salle ?</span>
          <button
            onClick={() => declarer(true)}
            className={`${BOUTON} bg-[#10b981] text-black hover:bg-[#34d399]`}
          >
            Oui
          </button>
          <button
            onClick={() => declarer(false)}
            className={`${BOUTON} bg-[#3a3a4e] text-white hover:bg-[#4a4a62]`}
          >
            Non
          </button>
        </div>
      )}
    </div>
  )
}
