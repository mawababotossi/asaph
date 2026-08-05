/**
 * La règle de décision du service worker.
 *
 * C'est la seule partie du worker qui se teste, et c'est aussi celle où une
 * erreur coûte cher : mettre les stems dans le cache HTTP doublerait des
 * centaines de mégaoctets déjà gérés par l'OPFS, et cacher `/api/events`
 * figerait la file d'import sur une réponse d'il y a une heure.
 */

import { describe, expect, it } from 'vitest'

import { strategieDe } from '../strategie'
import type { Strategie } from '../strategie'

const ORIGINE = 'http://localhost:8000'

function decider(
  chemin: string,
  { methode = 'GET', mode = 'cors' } = {},
): Strategie {
  return strategieDe(new URL(chemin, ORIGINE), {
    method: methode,
    mode,
    origin: ORIGINE,
  })
}

describe('strategieDe', () => {
  it('ne se mêle jamais d’une écriture', () => {
    for (const methode of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      expect(decider('/api/songs', { methode }), methode).toBe('reseau')
    }
  })

  it('ne se mêle pas d’une requête vers un autre serveur', () => {
    expect(
      strategieDe(new URL('https://exemple.org/truc.js'), {
        method: 'GET',
        mode: 'cors',
        origin: ORIGINE,
      }),
    ).toBe('reseau')
  })

  it('traite toute navigation comme une navigation', () => {
    expect(decider('/', { mode: 'navigate' })).toBe('navigation')
    expect(decider('/play', { mode: 'navigate' })).toBe('navigation')
    expect(decider('/remote?c=1234', { mode: 'navigate' })).toBe('navigation')
  })

  it('précache le bundle', () => {
    expect(decider('/assets/main-a1b2c3.js')).toBe('precache')
    expect(decider('/assets/index-d4e5f6.css')).toBe('precache')
    expect(decider('/favicon.svg')).toBe('precache')
  })

  it('laisse passer les stems sans y toucher', () => {
    // Plusieurs centaines de mégaoctets, déjà mises en cache par l'OPFS — qui
    // sait, lui, les évincer par chant et par date d'usage.
    expect(decider('/api/songs/abc/stems/vocals.opus')).toBe('reseau')
    expect(decider('/api/songs/abc/stems/drums.ogg')).toBe('reseau')
    expect(decider('/api/songs/abc/stems/bass.wav')).toBe('reseau')
  })

  it('garde la bibliothèque et les réglages', () => {
    // Un peu périmés vaut infiniment mieux qu'absents : sans eux l'application
    // démarre sur une bibliothèque vide, et il n'y a plus rien à jouer.
    expect(decider('/api/songs')).toBe('donnees')
    expect(decider('/api/songs/abc')).toBe('donnees')
    expect(decider('/api/settings')).toBe('donnees')
    expect(decider('/api/engine')).toBe('donnees')
  })

  it('laisse passer les flux et le transitoire', () => {
    expect(decider('/api/events/jobs')).toBe('reseau')
    expect(decider('/api/remote/pairing')).toBe('reseau')
    expect(decider('/api/jobs')).toBe('reseau')
    expect(decider('/api/engine/install')).toBe('reseau')
    expect(decider('/api/previews/xyz/status')).toBe('reseau')
  })

  it('ne garde jamais un pré-vol', () => {
    // Un pré-vol servi depuis le cache dirait que le disque va bien alors
    // qu'il est plein : c'est la seule réponse qu'il ne faut jamais périmer.
    expect(decider('/api/preflight')).toBe('reseau')
  })

  it('ne garde pas un export de bibliothèque', () => {
    expect(decider('/api/library/export')).toBe('reseau')
  })

  it('ne fait aucune hypothèse sur une route d’API inconnue', () => {
    // Le défaut est de ne rien faire : une route ajoutée demain ne doit pas
    // hériter d'une mise en cache que personne n'a décidée.
    expect(decider('/api/quelque-chose-de-neuf')).toBe('reseau')
  })

  it('ne s’intéresse pas au reste', () => {
    expect(decider('/docs')).toBe('reseau')
  })
})
