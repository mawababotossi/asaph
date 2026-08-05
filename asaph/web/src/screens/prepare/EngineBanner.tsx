import { AlertTriangle, Download, Loader2, X } from "lucide-react"
import { usePlayerStore } from "../../store/playerStore"

/**
 * Bannière d'installation du moteur de séparation.
 *
 * Elle ne s'affiche que lorsque le moteur manque réellement. Le ton compte
 * autant que le contenu : rien n'est cassé, la bibliothèque et la lecture
 * fonctionnent ; il manque un composant pour *ajouter* un chant. Quelqu'un qui
 * ouvre Asaph un dimanche matin pour jouer ce qu'il a déjà préparé ne doit pas
 * croire que son application est en panne.
 */
export function EngineBanner() {
  const engine = usePlayerStore((s) => s.engine)
  const installing = usePlayerStore((s) => s.engineInstalling)
  const log = usePlayerStore((s) => s.engineLog)
  const error = usePlayerStore((s) => s.engineError)
  const installEngine = usePlayerStore((s) => s.installEngine)
  const dismissError = usePlayerStore((s) => s.dismissEngineError)

  // `null` = statut pas encore connu. Ne rien afficher vaut mieux qu'annoncer
  // à tort une installation manquante.
  if (!engine) return null

  const missingSeparation = !engine.separation
  const missingFfmpeg = !engine.ffmpeg

  if (!missingSeparation && !missingFfmpeg) return null

  return (
    <div className="mx-3 mt-3 flex flex-col gap-2">
      {/* ffmpeg n'est pas optionnel : sans lui, ni transcodage ni forme d'onde.
          Aucune installation automatique côté serveur — le message ne fait que
          l'annoncer clairement, avec la couleur d'erreur plutôt que d'avertissement. */}
      {missingFfmpeg && (
        <div className="rounded-sm border border-[#ff6b35]/40 bg-[#ff6b35]/10 px-4 py-3 text-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ff6b35]" />
            <div className="flex-1 min-w-0">
              <p className="font-medium text-[#f8f5e6]">ffmpeg n'est pas installé</p>
              <p className="mt-1 text-[#d1d5db]">
                Le transcodage audio et l'affichage des formes d'onde ne fonctionneront
                pas tant qu'<code className="text-[#f1c4b0]">ffmpeg</code> n'est pas
                disponible sur ce poste. Installez-le, puis rouvrez Asaph.
              </p>
            </div>
          </div>
        </div>
      )}

      {missingSeparation && (
        <div className="rounded-sm border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-4 py-3 text-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />

            <div className="flex-1 min-w-0">
              <p className="font-medium text-[#f8f5e6]">
                Le moteur de séparation n'est pas installé
              </p>
              <p className="mt-1 text-[#d1d5db]">
                Vos chants déjà séparés se lisent et se mixent normalement. Le moteur
                n'est nécessaire que pour <strong>importer un nouveau chant</strong>.
              </p>

              {engine.can_install ? (
                <p className="mt-1 text-[#9ca3af]">
                  Environ 2,5 Go seront téléchargés dans{" "}
                  <code className="text-[#d1d5db]">{engine.engine_dir}</code>. Comptez
                  plusieurs minutes selon votre connexion.
                </p>
              ) : (
                <p className="mt-1 text-[#9ca3af]">
                  Aucun interpréteur Python 3.10 ou plus récent n'a été trouvé sur ce
                  poste ; il est nécessaire à l'installation du moteur. Installez-le
                  depuis python.org, puis rouvrez Asaph.
                </p>
              )}

              {installing && log.length > 0 && (
                <pre className="mt-2 max-h-24 overflow-y-auto rounded-sm bg-[#1e1e1e] p-2 text-[11px] leading-snug text-[#9ca3af]">
                  {log.join("\n")}
                </pre>
              )}

              {error && (
                <div className="mt-2 flex items-start gap-2 rounded-sm bg-[#1e1e1e] p-2 text-[#fca5a5]">
                  <span className="flex-1 break-words">{error}</span>
                  <button
                    onClick={dismissError}
                    aria-label="Masquer l'erreur"
                    className="shrink-0 text-[#9ca3af] hover:text-[#d1d5db] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef] rounded-sm"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            <button
              onClick={installEngine}
              disabled={installing || !engine.can_install}
              className="flex h-7 shrink-0 items-center gap-1.5 rounded-sm bg-[#d946ef] px-3 font-medium text-white transition-colors hover:bg-[#c026d3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef] focus-visible:ring-offset-1 focus-visible:ring-offset-[#f59e0b]/10"
            >
              {installing ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Installation…
                </>
              ) : (
                <>
                  <Download className="h-3 w-3" />
                  Installer le moteur
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
