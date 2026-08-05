/**
 * L'appairage, tel qu'on le montre samedi soir.
 *
 * Un QR code, quatre chiffres, et l'adresse écrite en toutes lettres pour qui
 * préfère la taper. Le QR vient du serveur : lui seul sait par quelle adresse
 * cette machine est joignable sur le réseau de la salle.
 *
 * Le cas qui compte n'est pas celui où tout marche, c'est celui où rien ne
 * pourra marcher — machine hors ligne, ou serveur qui n'écoute que la boucle
 * locale. On préfère alors dire la panne et la marche à suivre plutôt que
 * d'afficher un QR code que personne ne réussira à utiliser.
 */

import { Loader2, RefreshCw } from 'lucide-react'

import type { RemotePairing as Appairage } from '../../../types'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500'

export function RemotePairing({
  appairage,
  chargement,
  onRenouveler,
}: {
  appairage: Appairage | null
  chargement: boolean
  onRenouveler: () => void
}) {
  if (chargement && appairage === null) {
    return (
      <div className="flex items-center gap-2 py-6 text-[#666688]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Lecture de l'appairage…
      </div>
    )
  }

  if (appairage === null) {
    return (
      <p className="py-6 text-[#8b8baa]">
        L'appairage n'a pas pu être lu. Le serveur répond-il&nbsp;?
      </p>
    )
  }

  if (appairage.obstacle) {
    return (
      <div className="my-3 rounded-sm border border-[#ff6b35]/40 bg-[#ff6b35]/10 p-3">
        <p className="text-[#ff6b35]">{appairage.obstacle}</p>
        <p className="mt-2 text-xs text-[#8b8baa]">
          Tant que ce point n'est pas réglé, aucun téléphone ne pourra se
          connecter — le code ne servirait à rien.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 py-2 sm:flex-row sm:items-start">
      {appairage.qr && (
        <img
          src={appairage.qr}
          alt={`QR code menant à ${appairage.url}`}
          className="h-40 w-40 shrink-0 rounded-sm bg-white p-2"
        />
      )}

      <div className="flex min-w-0 flex-col gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-[#666688]">
            Code d'appairage
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-3xl font-bold tracking-[0.3em] text-white">
              {appairage.code}
            </span>
            <button
              onClick={onRenouveler}
              title="Générer un nouveau code"
              aria-label="Générer un nouveau code"
              className={`rounded-sm p-1.5 text-[#8b8baa] transition-colors hover:bg-white/5 hover:text-white ${FOCUS_RING}`}
            >
              <RefreshCw className={`h-4 w-4 ${chargement ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-widest text-[#666688]">
            Ou cette adresse, dans le navigateur du téléphone
          </div>
          <code className="block truncate text-xs text-[#9999bb]">{appairage.url}</code>
        </div>

        <p className="max-w-md text-xs leading-relaxed text-[#666688]">
          Le téléphone doit être sur le même Wi-Fi. Il ne joue aucun son&nbsp;: il
          envoie des gestes. L'éteindre, le perdre ou couper son réseau
          n'interrompt pas la lecture.
        </p>

        <div className="text-xs text-[#666688]">
          {appairage.telecommandes === 0
            ? 'Aucune télécommande connectée.'
            : `${appairage.telecommandes} télécommande${
                appairage.telecommandes > 1 ? 's' : ''
              } connectée${appairage.telecommandes > 1 ? 's' : ''}.`}
        </div>
      </div>
    </div>
  )
}
