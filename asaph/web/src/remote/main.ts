/**
 * Point d'entrée de la page `/remote`.
 *
 * Séparé de `app.ts` pour une seule raison : ce fichier a un effet de bord au
 * chargement, l'autre non — et c'est ce qui rend la télécommande testable.
 */

import './style.css'
import { demarrer } from './app'

const racine = document.getElementById('app')
if (racine) demarrer(racine)
