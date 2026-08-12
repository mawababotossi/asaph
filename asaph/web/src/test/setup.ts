/**
 * Setup global des tests frontend.
 *
 * Trois responsabilités seulement :
 *  1. neutraliser `requestAnimationFrame`, sinon la boucle `_updateTime` du
 *     store s'auto-rappelle indéfiniment pendant les tests ;
 *  2. remettre le mock Tone.js à zéro entre chaque test ;
 *  3. annoncer une machine dotée, faute de quoi jsdom passerait pour un poste
 *     à l'étroit et le moteur se mettrait d'office en mode économe.
 *
 * Le mock Tone lui-même est branché par un alias dans `vitest.config.ts`.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { resetKitBuffers } from '../audio/kitBuffers'
import { resetToneMock } from './mocks/tone'

/** Nombre d'appels à rAF depuis le dernier reset — utile pour vérifier qu'une boucle est bien armée. */
export let rafCalls = 0

/**
 * Mémoire annoncée par défaut, en gigaoctets.
 *
 * Le comportement nominal est celui d'une machine dotée : tous les stems
 * décodés d'avance, pad du chant suivant préchauffé. Les tests qui décrivent le
 * mode économe abaissent cette valeur eux-mêmes — `annoncerMemoire(4)`.
 */
export function annoncerMemoire(gigaoctets: number | undefined): void {
  Object.defineProperty(navigator, 'deviceMemory', {
    value: gigaoctets,
    configurable: true,
  })
}

beforeEach(() => {
  rafCalls = 0
  resetToneMock()
  annoncerMemoire(8)
  // Le cache du kit n'évince jamais rien — c'est son contrat. Sans remise à
  // zéro ici, il porterait d'un fichier de test à l'autre des buffers issus
  // d'un mock Tone déjà réinitialisé, donc des objets morts.
  resetKitBuffers()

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
