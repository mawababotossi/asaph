/**
 * Setup global des tests frontend.
 *
 * Deux responsabilités seulement :
 *  1. neutraliser `requestAnimationFrame`, sinon la boucle `_updateTime` du
 *     store s'auto-rappelle indéfiniment pendant les tests ;
 *  2. remettre le mock Tone.js à zéro entre chaque test.
 *
 * Le mock Tone lui-même est branché par un alias dans `vitest.config.ts`.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { resetToneMock } from './mocks/tone'

/** Nombre d'appels à rAF depuis le dernier reset — utile pour vérifier qu'une boucle est bien armée. */
export let rafCalls = 0

beforeEach(() => {
  rafCalls = 0
  resetToneMock()

  // rAF ne réexécute PAS le callback : la boucle de `_updateTime` s'arrête donc
  // après une itération. Les tests qui veulent plusieurs itérations appellent
  // `_updateTime()` explicitement. C'est ce qui rend ces tests déterministes.
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => {
      rafCalls += 1
      return rafCalls
    }),
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  // Les tests de composants montent dans un DOM partagé entre fichiers : sans
  // démontage, le rendu suivant trouverait deux exemplaires de chaque bouton.
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
