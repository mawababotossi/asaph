/**
 * Racine de l'application : deux écrans, une route chacun.
 *
 * `/` prépare le culte, `/play` le joue. Ce ne sont pas deux onglets d'une même
 * page : ce sont deux interfaces, avec des règles opposées — l'une dense et
 * complète, l'autre réduite à ce qu'on peut atteindre sans regarder.
 *
 * `/remote` est réservée à la télécommande du Lot 7.
 */

import { useEffect } from 'react'
import { Route, Switch } from 'wouter'

import { ErrorBoundary } from './components/ErrorBoundary'
import { PlayScreen } from './screens/PlayScreen'
import { PrepareScreen } from './screens/PrepareScreen'
import { usePlayerStore } from './store/playerStore'

function App() {
  const fetchSettings = usePlayerStore((state) => state.fetchSettings)
  const fetchEngineStatus = usePlayerStore((state) => state.fetchEngineStatus)
  const fetchLibrary = usePlayerStore((state) => state.fetchLibrary)

  useEffect(() => {
    fetchSettings()
    // Le statut du moteur conditionne l'affichage de la bannière et l'accès à
    // l'import : il doit être connu avant que l'utilisateur clique.
    fetchEngineStatus()
    // La bibliothèque est la source unique des objets `Song` : setlist, écran
    // JOUER et rechargement d'un chant y puisent tous. Elle se charge donc ici,
    // et non dans l'écran qui se trouve être affiché en premier.
    fetchLibrary()
  }, [fetchSettings, fetchEngineStatus, fetchLibrary])

  return (
    <ErrorBoundary>
      <Switch>
        <Route path="/play" component={PlayScreen} />
        <Route path="/remote">
          <div className="h-screen bg-black text-[#8a8a8a] flex items-center justify-center text-lg">
            Télécommande — à venir.
          </div>
        </Route>
        <Route component={PrepareScreen} />
      </Switch>
    </ErrorBoundary>
  )
}

export default App
