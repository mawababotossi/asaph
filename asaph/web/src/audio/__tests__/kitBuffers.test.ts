/**
 * Tests du cache des échantillons de batterie.
 *
 * Ce cache est le jumeau inversé de `padBuffers`, et c'est **l'absence**
 * d'éviction qui est ici le contrat à protéger. Un pad pèse deux cents
 * mégaoctets et doit être évincé ; un kit entier pèse moins de deux, et doit
 * rester épinglé toute la session. Le jour où quelqu'un factoriserait les deux
 * modules « puisqu'ils se ressemblent », c'est ce fichier qui dirait pourquoi
 * il ne faut pas — une charleston qui se redécode en plein culte est une
 * charleston en retard.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import * as Tone from '../../test/mocks/tone'
import {
  acquireKitBuffer,
  kitBuffer,
  kitCacheSeconds,
  loadKitBuffers,
  resetKitBuffers,
} from '../kitBuffers'
import { KIT_PAR_DEFAUT, urlsDuKit } from '../kits'

const KICK = '/kits/asaph/kick-doux.wav'
const SNARE = '/kits/asaph/snare-doux.wav'

beforeEach(() => {
  Tone.resetToneMock()
  resetKitBuffers()
})

describe('partage', () => {
  it('ne télécharge un échantillon qu’une fois, quel que soit le nombre de demandes', async () => {
    await loadKitBuffers([KICK, KICK, SNARE])
    acquireKitBuffer(KICK)

    expect(Tone.toneDownloads()).toBe(2)
  })

  it('rend le même buffer aux demandes successives', () => {
    expect(acquireKitBuffer(KICK).buffer).toBe(acquireKitBuffer(KICK).buffer)
  })

  it('rend le buffer sans attendre son contenu', () => {
    Tone.setToneLoadMode('manual')

    expect(acquireKitBuffer(KICK).buffer).toBeDefined()
    expect(kitBuffer(KICK)).toBeNull()
  })
})

describe('épinglage', () => {
  it('garde tout le kit décodé, sans budget ni éviction', async () => {
    // Dix échantillons courts : le budget total est connu d'avance et borné
    // par le manifeste. Rien à arbitrer, donc rien à évincer.
    Tone.setToneBufferDuration(1)

    await loadKitBuffers(urlsDuKit(KIT_PAR_DEFAUT))

    expect(kitCacheSeconds()).toBe(urlsDuKit(KIT_PAR_DEFAUT).length)
  })

  it('un second kit ne chasse pas le premier', async () => {
    Tone.setToneBufferDuration(1)
    await loadKitBuffers([KICK, SNARE])

    await loadKitBuffers(['/kits/autre/kick.wav', '/kits/autre/snare.wav'])

    expect(kitBuffer(KICK)).not.toBeNull()
    expect(kitCacheSeconds()).toBe(4)
  })
})

describe('échec', () => {
  it('un kit amputé se charge quand même, et dit ce qui manque', async () => {
    Tone.failToneLoad(SNARE)

    const manquants = await loadKitBuffers([KICK, SNARE])

    expect(manquants).toEqual([SNARE])
    expect(kitBuffer(KICK)).not.toBeNull()
  })

  it('un fichier illisible n’est pas retenu, pour qu’une correction le remplace', async () => {
    Tone.failToneLoad(SNARE)
    await loadKitBuffers([SNARE])

    // La demande suivante retente réellement, au lieu de rejouer l'échec.
    await loadKitBuffers([SNARE])

    expect(Tone.toneDownloads()).toBe(2)
  })

  it('un échec ne remonte jamais jusqu’à l’appelant', async () => {
    Tone.failToneLoad(KICK)

    await expect(loadKitBuffers([KICK])).resolves.toEqual([KICK])
  })
})
