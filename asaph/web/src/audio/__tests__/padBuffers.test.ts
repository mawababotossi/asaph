/**
 * Tests du cache des pads décodés.
 *
 * Ce que ces tests protègent tient en une phrase : **le son décodé doit
 * survivre au graphe qui l'a demandé, sans que la mémoire enfle sans fin.**
 * Les deux moitiés comptent autant l'une que l'autre — un cache sans borne, sur
 * des fichiers d'un quart d'heure, ferait tomber l'onglet en plein culte.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import {
  PAD_CACHE_SECONDS,
  acquirePadBuffer,
  budgetSecondes,
  isPadBufferReady,
  padCacheSeconds,
  preloadPadBuffer,
  resetPadBuffers,
} from '../padBuffers'
import * as Tone from '../../test/mocks/tone'

beforeEach(() => {
  Tone.resetToneMock()
  resetPadBuffers()
})

describe('partage', () => {
  it('ne télécharge un pad qu’une fois, quel que soit le nombre de demandes', async () => {
    await preloadPadBuffer('/pad-C.mp3')
    await preloadPadBuffer('/pad-C.mp3')
    acquirePadBuffer('/pad-C.mp3')

    expect(Tone.toneDownloads()).toBe(1)
  })

  it('rend le même buffer aux demandes successives', () => {
    const premier = acquirePadBuffer('/pad-C.mp3')
    const second = acquirePadBuffer('/pad-C.mp3')

    expect(second.buffer).toBe(premier.buffer)
  })

  it('rend le buffer sans attendre son contenu', () => {
    Tone.setToneLoadMode('manual')

    const { buffer } = acquirePadBuffer('/pad-C.mp3')

    // C'est ce qui permet de brancher le graphe et d'armer un fondu avant même
    // que le fichier soit là.
    expect(buffer).toBeDefined()
    expect(isPadBufferReady('/pad-C.mp3')).toBe(false)
  })

  it('signale un pad prêt à sonner sans délai', async () => {
    expect(isPadBufferReady('/pad-C.mp3')).toBe(false)

    await preloadPadBuffer('/pad-C.mp3')

    expect(isPadBufferReady('/pad-C.mp3')).toBe(true)
  })
})

describe('échec', () => {
  it('un pad illisible n’est pas retenu, pour qu’une correction puisse le remplacer', async () => {
    const { ready } = acquirePadBuffer('/introuvable.mp3')
    Tone.failToneLoad('/introuvable.mp3')

    await expect(ready).rejects.toThrow()
    expect(isPadBufferReady('/introuvable.mp3')).toBe(false)

    // La demande suivante retente réellement, au lieu de rejouer l'échec.
    acquirePadBuffer('/introuvable.mp3')
    expect(Tone.toneDownloads()).toBe(2)
  })

  it('un préchargement raté ne remonte pas jusqu’à l’appelant', async () => {
    const attente = preloadPadBuffer('/introuvable.mp3')
    Tone.failToneLoad('/introuvable.mp3')

    // Précharger est un effort au mieux : un pack incomplet ne doit pas faire
    // échouer le chargement du chant qui l'accompagne.
    await expect(attente).resolves.toBeUndefined()
  })
})

describe('budget', () => {
  it('se règle sur la mémoire de la machine', () => {
    // Une seconde de stéréo décodée pèse 353 ko : le budget est une mesure de
    // mémoire déguisée en durée, et il ne peut donc pas être le même partout.
    const dire = (memoire: number | undefined) => {
      Object.defineProperty(globalThis.navigator, 'deviceMemory', {
        value: memoire,
        configurable: true,
      })
      return budgetSecondes()
    }

    expect(dire(16)).toBeGreaterThan(dire(8))
    expect(dire(8)).toBeGreaterThan(dire(4))
    // Firefox et Safari n'exposent pas `deviceMemory` : l'inconnu est traité
    // comme une petite machine, le sens où se tromper coûte le moins cher.
    expect(dire(undefined)).toBe(dire(4))
  })

  it('lâche les pads les plus anciens quand le son détenu dépasse le budget', async () => {
    // Trois pads d'un quart d'heure : le budget n'en couvre que deux.
    const long = PAD_CACHE_SECONDS * 0.6
    Tone.setToneBufferDuration(long)

    await preloadPadBuffer('/pad-1.mp3')
    await preloadPadBuffer('/pad-2.mp3')

    expect(isPadBufferReady('/pad-1.mp3')).toBe(false)
    expect(isPadBufferReady('/pad-2.mp3')).toBe(true)
    expect(padCacheSeconds()).toBeLessThanOrEqual(PAD_CACHE_SECONDS)
  })

  it('garde d’autant plus de pads qu’ils sont courts', async () => {
    Tone.setToneBufferDuration(PAD_CACHE_SECONDS / 8)

    for (const url of ['/a.mp3', '/b.mp3', '/c.mp3', '/d.mp3']) await preloadPadBuffer(url)

    // La borne est en secondes de son, pas en nombre d'entrées : c'est la seule
    // mesure proportionnelle à la mémoire réellement occupée.
    expect(isPadBufferReady('/a.mp3')).toBe(true)
    expect(isPadBufferReady('/d.mp3')).toBe(true)
  })

  it('ne lâche jamais le pad qu’on vient de demander', async () => {
    // Un seul fichier, plus gros à lui seul que le budget : le cache ne peut
    // pas le respecter, et se vider de ce qu'on joue serait pire que tout.
    Tone.setToneBufferDuration(PAD_CACHE_SECONDS * 3)

    await preloadPadBuffer('/enorme.mp3')

    expect(isPadBufferReady('/enorme.mp3')).toBe(true)
  })

  it('l’usage compte, pas l’ordre d’arrivée', async () => {
    // Deux pads tiennent dans le budget, trois non.
    Tone.setToneBufferDuration(PAD_CACHE_SECONDS * 0.4)

    await preloadPadBuffer('/joue.mp3')
    await preloadPadBuffer('/oublie.mp3')
    // Redemandé : c'est le pad de la tonalité courante, celui qu'on entend.
    acquirePadBuffer('/joue.mp3')

    await preloadPadBuffer('/nouveau.mp3')

    // Le troisième fait déborder : c'est celui dont personne ne s'est servi qui
    // part, pas celui qui sonne — un cache qui se vide de ce qu'on écoute
    // serait pire qu'aucun cache.
    expect(isPadBufferReady('/joue.mp3')).toBe(true)
    expect(isPadBufferReady('/oublie.mp3')).toBe(false)
    expect(isPadBufferReady('/nouveau.mp3')).toBe(true)
  })
})
