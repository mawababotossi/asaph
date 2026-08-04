/**
 * Empêche la mise en veille de l'écran pendant le culte.
 *
 * Une tablette qui s'éteint au milieu d'un temps de prière oblige le worship
 * leader à regarder son écran — exactement ce que l'écran JOUER cherche à
 * éviter. L'API n'existe pas partout (Firefox, Safari anciens) : son absence
 * n'est pas une erreur, seulement un confort en moins.
 */

import { useEffect } from 'react'

interface WakeLockSentinelLike {
  release: () => Promise<void>
}

interface WakeLockLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>
}

export function useWakeLock(actif: boolean): void {
  useEffect(() => {
    if (!actif) return
    const wakeLock = (navigator as Navigator & { wakeLock?: WakeLockLike }).wakeLock
    if (!wakeLock) return

    let sentinelle: WakeLockSentinelLike | null = null
    let abandonne = false

    const demander = async () => {
      try {
        const obtenue = await wakeLock.request('screen')
        if (abandonne) {
          void obtenue.release()
          return
        }
        sentinelle = obtenue
      } catch {
        // Refus de l'utilisateur, onglet en arrière-plan, batterie faible :
        // aucun de ces cas ne justifie d'interrompre le culte.
      }
    }

    // Le verrou est perdu dès que l'onglet passe en arrière-plan ; il faut le
    // redemander au retour, sans quoi il ne tient qu'une fois.
    const auRetour = () => {
      if (document.visibilityState === 'visible') void demander()
    }

    void demander()
    document.addEventListener('visibilitychange', auRetour)

    return () => {
      abandonne = true
      document.removeEventListener('visibilitychange', auRetour)
      void sentinelle?.release()
    }
  }, [actif])
}
