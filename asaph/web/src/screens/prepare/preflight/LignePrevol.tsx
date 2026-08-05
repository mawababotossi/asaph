/**
 * Une ligne du pré-vol : une pastille, un constat, et ce qu'il y a à faire.
 *
 * Le code couleur n'est jamais seul porteur du sens — chaque ligne dit ce
 * qu'elle a à dire en toutes lettres. Un pré-vol lu de biais à 10 h 20, par
 * quelqu'un qui ne distingue pas le rouge du vert, doit rester lisible.
 */

import type { ReactNode } from 'react'

import type { Gravite, Verification } from '../../../store/preflight'

const PASTILLE: Record<Gravite, string> = {
  ok: 'bg-[#10b981]',
  inconnu: 'bg-[#4b5563]',
  attention: 'bg-[#fbbf24]',
  probleme: 'bg-[#ef4444]',
}

const MOT: Record<Gravite, string> = {
  ok: 'Bon',
  inconnu: 'Inconnu',
  attention: 'À voir',
  probleme: 'Problème',
}

export function LignePrevol({
  verification,
  children,
}: {
  verification: Verification
  /** Le geste qui corrige, quand il en existe un — bouton, test, préchargement. */
  children?: ReactNode
}) {
  const { gravite, libelle, detail, correction } = verification

  return (
    <li className="flex gap-3 border-b border-white/5 py-3 last:border-b-0">
      <span
        aria-hidden="true"
        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${PASTILLE[gravite]}`}
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2 text-white">
          <span className="text-sm font-semibold">{libelle}</span>
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#8b8baa]">
            {MOT[gravite]}
          </span>
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-[#c7c7de]">{detail}</p>
        {correction && (
          <p className="mt-0.5 text-xs leading-relaxed text-[#8b8baa]">→ {correction}</p>
        )}
        {children && <div className="mt-2">{children}</div>}
      </div>
    </li>
  )
}
