/**
 * « Appuyez sur la pédale à assigner. »
 *
 * Il n'y a pas de liste de modèles supportés, et c'est volontaire : deux
 * pédaliers de la même marque n'envoient pas les mêmes octets. On écoute ce
 * qu'envoie celui qui est branché, et on le retient.
 *
 * Les gestes proposés sont exactement ceux des raccourcis clavier du Lot 3 et
 * ceux du téléphone — une seule liste, tenue dans `audio/telecommande.ts`.
 */

import { ACTIONS, LIBELLES } from '../../../audio/telecommande'
import type { ActionTelecommande } from '../../../audio/telecommande'
import type { EntreeMidi, EtatMidi, SignatureMidi } from '../../../audio/MidiController'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

const EXPLICATIONS: Record<EtatMidi, string | null> = {
  actif: null,
  inconnu: 'Recherche des appareils MIDI…',
  non_supporte:
    "Ce navigateur ne gère pas le MIDI — c'est le cas de Safari. Chrome, Edge " +
    'ou Firefox 108 et plus le font. Les raccourcis clavier restent disponibles, ' +
    'et la plupart des pédales USB les émettent directement.',
  refuse:
    "L'accès MIDI a été refusé. Rechargez la page pour redemander la permission.",
}

/** Traduit `note:1:36` en quelque chose qui se lit. */
function decrire(signature: SignatureMidi): string {
  const [genre, canal, numero] = signature.split(':')
  const nom = genre === 'cc' ? 'Contrôleur' : 'Note'
  return `${nom} ${numero} · canal ${canal}`
}

export function MidiLearning({
  etat,
  entrees,
  mappings,
  apprentissage,
  onApprendre,
  onAnnuler,
  onOublier,
}: {
  etat: EtatMidi
  entrees: EntreeMidi[]
  mappings: Record<SignatureMidi, ActionTelecommande>
  apprentissage: ActionTelecommande | null
  onApprendre: (action: ActionTelecommande) => void
  onAnnuler: () => void
  onOublier: (action: ActionTelecommande) => void
}) {
  const explication = EXPLICATIONS[etat]
  if (explication) return <p className="py-3 text-xs leading-relaxed text-[#8b8baa]">{explication}</p>

  const signatureDe = (action: ActionTelecommande) =>
    Object.entries(mappings).find(([, valeur]) => valeur === action)?.[0] ?? null

  return (
    <div className="flex flex-col">
      <p className="py-2 text-xs text-[#666688]">
        {entrees.length === 0
          ? "Aucun appareil MIDI branché. Branchez le pédalier : il apparaîtra ici."
          : `Branché : ${entrees.map((e) => e.nom).join(', ')}.`}
      </p>

      {ACTIONS.map((action) => {
        const signature = signatureDe(action)
        const enCours = apprentissage === action
        return (
          <div
            key={action}
            className="flex items-center justify-between gap-4 border-b border-white/5 py-2"
          >
            <span className="text-xs uppercase tracking-wide text-[#9999bb]">
              {LIBELLES[action]}
            </span>

            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-[11px] text-[#666688]">
                {enCours
                  ? 'Appuyez sur la pédale…'
                  : signature
                    ? decrire(signature)
                    : '—'}
              </span>

              {enCours ? (
                <button
                  onClick={onAnnuler}
                  className={`rounded-sm border border-white/10 px-2 py-1 text-[10px] uppercase tracking-wide text-[#8b8baa] hover:text-white ${FOCUS_RING}`}
                >
                  Annuler
                </button>
              ) : (
                <button
                  onClick={() => onApprendre(action)}
                  disabled={apprentissage !== null || entrees.length === 0}
                  className={`rounded-sm border border-white/10 px-2 py-1 text-[10px] uppercase tracking-wide text-[#8b8baa] transition-colors hover:text-white disabled:opacity-40 ${FOCUS_RING}`}
                >
                  {signature ? 'Réassigner' : 'Assigner'}
                </button>
              )}

              {signature && !enCours && (
                <button
                  onClick={() => onOublier(action)}
                  aria-label={`Retirer l'affectation de ${LIBELLES[action]}`}
                  className={`rounded-sm px-1 text-[10px] text-[#666688] hover:text-[#ff6b35] ${FOCUS_RING}`}
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
