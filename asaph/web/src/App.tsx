/**
 * Racine de l'application : deux écrans, une route chacun.
 *
 * `/` prépare le culte, `/play` le joue. Ce ne sont pas deux onglets d'une même
 * page : ce sont deux interfaces, avec des règles opposées — l'une dense et
 * complète, l'autre réduite à ce qu'on peut atteindre sans regarder.
 *
 * La télécommande du Lot 7 n'a pas de route ici : `/remote` est une page à
 * part, servie par le serveur, avec son propre point d'entrée. Ce qui la
 * concerne dans l'application, c'est le fil ouvert ci-dessous — ouvert ici et
 * non dans l'écran JOUER, parce qu'on doit pouvoir piloter depuis les deux
 * écrans et que le budget fermé du Lot 3 interdit de faire grossir l'écran de
 * scène pour autant.
 *
 * Tout ce que le Lot 8 ajoute est branché ici pour la même raison : la panne
 * qu'il attrape arrive *pendant* le culte, donc sur l'écran de scène, où l'on
 * n'ajoute rien. La surveillance de la sortie audio, la persistance de la
 * session, le renvoi des écritures et le garde-fou de fermeture n'ont aucune
 * commande à offrir — ils tournent, et ne se manifestent qu'en cas de besoin.
 */

import { useEffect } from 'react'
import { Route, Switch } from 'wouter'

import { rejouerAuRetourDuReseau } from './api/client'
import { AlerteSortie } from './components/AlerteSortie'
import { ErrorBoundary } from './components/ErrorBoundary'
import { RepriseGate } from './components/RepriseGate'
import { useGardeFermeture } from './components/useGardeFermeture'
import { PlayScreen } from './screens/PlayScreen'
import { PrepareScreen } from './screens/PrepareScreen'
import { brancherLaPersistance } from './store/persistence'
import { usePlayerStore } from './store/playerStore'

function App() {
  const fetchSettings = usePlayerStore((state) => state.fetchSettings)
  const fetchEngineStatus = usePlayerStore((state) => state.fetchEngineStatus)
  const fetchLibrary = usePlayerStore((state) => state.fetchLibrary)
  const fetchProgrammes = usePlayerStore((state) => state.fetchProgrammes)
  const connectRemote = usePlayerStore((state) => state.connectRemote)
  const connectMidi = usePlayerStore((state) => state.connectMidi)
  const surveillerLaSortieAudio = usePlayerStore((state) => state.surveillerLaSortieAudio)

  useEffect(() => {
    fetchSettings()
    // Le statut du moteur conditionne l'affichage de la bannière et l'accès à
    // l'import : il doit être connu avant que l'utilisateur clique.
    fetchEngineStatus()
    // La bibliothèque est la source unique des objets `Song` : setlist, écran
    // JOUER et rechargement d'un chant y puisent tous. Elle se charge donc ici,
    // et non dans l'écran qui se trouve être affiché en premier.
    fetchLibrary()
    // Le programme décide de ce que l'écran de scène montre : sans lui, un
    // rechargement de page en plein culte rendrait toute la bibliothèque
    // pendant le temps d'un aller-retour.
    fetchProgrammes()
  }, [fetchSettings, fetchEngineStatus, fetchLibrary, fetchProgrammes])

  // Ouvert dès le lancement, et non au moment où quelqu'un veut s'en servir :
  // c'est une socket locale et inactive, et le prix de l'avoir déjà ouverte est
  // qu'un téléphone qui scanne le QR pilote immédiatement, sans que personne
  // ait eu à « activer la télécommande » quelque part.
  useEffect(() => connectRemote(), [connectRemote])

  // Le MIDI est branché ici et non dans le panneau de réglages : une pédale ne
  // sert à rien si elle ne fonctionne que pendant qu'on regarde l'écran où on
  // l'a configurée. Une seule instance dans toute l'application, sans quoi deux
  // écoutes concurrentes feraient deux sauts de section par coup de pied.
  useEffect(() => connectMidi(), [connectMidi])

  // Un casque débranché à 10 h 40 ne se remarque pas dans un écran de
  // préparation que plus personne ne regarde.
  useEffect(() => surveillerLaSortieAudio(), [surveillerLaSortieAudio])

  // La session s'écrit en continu : ce qui rend un crash survivable est écrit
  // *avant* le crash, jamais après.
  useEffect(() => brancherLaPersistance(usePlayerStore), [])

  // Les écritures mises de côté pendant que le serveur était arrêté repartent
  // dès qu'il revient — y compris celles héritées d'une session précédente.
  useEffect(() => rejouerAuRetourDuReseau(), [])

  useGardeFermeture()

  return (
    <ErrorBoundary>
      <AlerteSortie />
      <RepriseGate>
        <Switch>
          <Route path="/play" component={PlayScreen} />
          <Route component={PrepareScreen} />
        </Switch>
      </RepriseGate>
    </ErrorBoundary>
  )
}

export default App
