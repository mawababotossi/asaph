/**
 * Appui long : le seul geste que l'écran JOUER demande d'apprendre.
 *
 * Il protège les deux actions qu'un coude posé sur la tablette ne doit jamais
 * déclencher : verrouiller l'écran, et le quitter. Le retour visuel de la
 * progression est laissé à l'appelant (`progress`, de 0 à 1).
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { LONG_PRESS_MS } from './constants'

const TICK_MS = 50

export interface LongPress {
  /** Progression de l'appui en cours, de 0 à 1. Retombe à 0 dès le relâchement. */
  progress: number
  /** À étaler sur le bouton : `<button {...press.handlers}>`. */
  handlers: {
    onPointerDown: () => void
    onPointerUp: () => void
    onPointerLeave: () => void
    onPointerCancel: () => void
  }
}

export function useLongPress(onComplete: () => void, durationMs = LONG_PRESS_MS): LongPress {
  const [progress, setProgress] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  // La référence est écrite après le rendu, jamais pendant : un rendu doit
  // rester une fonction pure de ses entrées.
  const rappel = useRef(onComplete)
  useEffect(() => {
    rappel.current = onComplete
  }, [onComplete])

  const arreter = useCallback(() => {
    if (timer.current !== null) {
      clearInterval(timer.current)
      timer.current = null
    }
    setProgress(0)
  }, [])

  const demarrer = useCallback(() => {
    if (timer.current !== null) return
    const debut = performance.now()
    timer.current = setInterval(() => {
      const avancement = Math.min(1, (performance.now() - debut) / durationMs)
      setProgress(avancement)
      if (avancement >= 1) {
        arreter()
        rappel.current()
      }
    }, TICK_MS)
  }, [arreter, durationMs])

  // Un démontage pendant un appui laisserait un intervalle orphelin.
  useEffect(() => arreter, [arreter])

  return {
    progress,
    handlers: {
      onPointerDown: demarrer,
      onPointerUp: arreter,
      onPointerLeave: arreter,
      onPointerCancel: arreter,
    },
  }
}
