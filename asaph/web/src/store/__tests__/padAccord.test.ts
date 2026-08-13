/**
 * Le pad qui suit un accord.
 *
 * Une nappe enregistrée sait changer de hauteur, pas de qualité : transposer un
 * pad de Do vers La donne un La *majeur*, pas un La mineur. Le mode accord
 * répartit donc le travail entre les deux sources du moteur — la nappe tient le
 * lit de la tonalité, le synthé pose la tierce très en dessous d'elle. Ces
 * tests fixent ce partage, et la règle qui veut qu'un accord soit un geste et
 * non un réglage : il ne survit pas à la palette dont il est issu.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { resetPadBuffers } from '../../audio/padBuffers'
import * as Tone from '../../test/mocks/tone'
import { toneRegistry } from '../../test/mocks/tone'
import type { AppSettings, PadFile } from '../../types'
import {
  accordsDeLaTonalite,
  getChordNotes,
  phraseSuivante,
  tonaliteEffective,
} from '../padSlice'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'

vi.mock('../../api/client', () => ({
  api: new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue(undefined)
      return target[prop]
    },
  }),
}))

type Store = UseBoundStore<StoreApi<RootStore>>

let store: Store

const PACK = 'pack-1'

const fichier = (note: string): PadFile => ({
  id: `f-${note}`,
  filename: `${note}.mp3`,
  filepath: `/data/${note}.mp3`,
  pack_id: PACK,
  note,
  created_at: '2026-01-01T00:00:00Z',
})

const DOUZE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map(fichier)

const reglages = (source: string): Partial<AppSettings> => ({
  pad_source: source,
  crossfade_duration: 3,
  pad_fade_in_speed: 0,
  pad_fade_out_speed: 0,
})

/** Les synthés vivants : ce sont eux qui portent la qualité de l'accord. */
const synthes = () =>
  toneRegistry()
    .instances<Tone.PolySynth>('PolySynth')
    .filter((s) => !s.disposed)

/** Les couches vivantes de la nappe granulaire. */
const couches = () =>
  toneRegistry()
    .instances<Tone.GrainPlayer>('GrainPlayer')
    .filter((c) => !c.disposed)

/** La transposition de la nappe, en demi-tons par rapport au fichier. */
const transposition = () => couches()[0].detune / 100

/** Laisse le glissando aboutir : il est rampé par pas de 40 ms. */
const laisserGlisser = async (): Promise<void> => {
  await new Promise((resoudre) => setTimeout(resoudre, 300))
}

/** Laisse aboutir la chaîne de promesses du chargement d'une nappe. */
const rendreLaMain = async (): Promise<void> => {
  await new Promise((resoudre) => setTimeout(resoudre, 0))
  for (let tour = 0; tour < 12; tour += 1) await Promise.resolve()
}

/** Allume le pad sur un pack de nappes enregistrées, dans la tonalité voulue. */
const nappeEnregistree = async (key: string): Promise<void> => {
  store.setState({ padFiles: DOUZE, settings: reglages(PACK) as AppSettings, currentSongKey: key })
  await store.getState().startPad(0)
  await rendreLaMain()
}

/** Allume le pad au synthé, dans la tonalité voulue. */
const auSynthe = async (key: string): Promise<void> => {
  store.setState({ settings: reglages('synth') as AppSettings, currentSongKey: key })
  await store.getState().startPad(0)
}

beforeEach(() => {
  Tone.resetToneMock()
  resetPadBuffers()
  store = createRootStore()
})

describe('la palette de la tonalité', () => {
  it('donne les six degrés d’une tonalité majeure', () => {
    const accords = accordsDeLaTonalite('C', 'major')

    expect(accords.map((a) => a.nom)).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am'])
    expect(accords.map((a) => a.degre)).toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi'])
  })

  it('donne ceux d’une tonalité mineure, sans sensible', () => {
    const accords = accordsDeLaTonalite('A', 'minor')

    // Le v reste mineur : mineur naturel. Une sensible tenue sur une nappe
    // appellerait une résolution que personne n'a demandée.
    expect(accords.map((a) => a.nom)).toEqual(['Am', 'C', 'Dm', 'Em', 'F', 'G'])
    expect(accords.map((a) => a.degre)).toEqual(['i', 'III', 'iv', 'v', 'VI', 'VII'])
  })

  it('ramène les bémols sur les dièses, comme la grille des tonalités', () => {
    expect(accordsDeLaTonalite('Bb', 'major').map((a) => a.nom)).toEqual([
      'A#',
      'Cm',
      'Dm',
      'D#',
      'F',
      'Gm',
    ])
  })

  it('en AUTO, le chant impose aussi le mode', () => {
    expect(tonaliteEffective(null, 'Am', 'major')).toEqual({ root: 'A', mode: 'minor' })
  })

  it('une tonalité choisie à la main laisse la bascule MAJ/MIN décider', () => {
    // La grille chromatique ne donne qu'une fondamentale : c'est le seul
    // endroit où le mode peut encore s'exprimer.
    expect(tonaliteEffective('D', 'Am', 'minor')).toEqual({ root: 'D', mode: 'minor' })
  })
})

describe('au synthé', () => {
  it('la nappe joue l’accord demandé', async () => {
    await auSynthe('C')

    store.getState().setPadChord({ root: 'F', quality: 'major' })

    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('F', 'major'))
  })

  it('relâcher l’accord rend la main à la tonalité', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })

    store.getState().setPadChord(null)

    expect(store.getState().padChord).toBeNull()
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('C', 'major'))
  })

  it('ne réattaque que les notes qui changent', async () => {
    await auSynthe('C')
    const synthe = synthes()[0]
    const attaques: unknown[] = []
    synthe.triggerAttack = (...notes: unknown[]) => attaques.push(...notes)

    store.getState().setPadChord({ root: 'A', quality: 'minor' })

    // Do majeur et La mineur partagent deux notes du voicing : elles restent
    // tenues, sans réattaque. Sur une nappe, les rejouer s'entendrait.
    const communes = getChordNotes('C', 'major').filter((n) =>
      getChordNotes('A', 'minor').includes(n),
    )
    expect(communes.length).toBeGreaterThan(0)
    expect(attaques.flat()).toEqual(expect.not.arrayContaining(communes))
  })
})

describe('sur une nappe enregistrée', () => {
  it('la note de la nappe se déplace sur la fondamentale de l’accord', async () => {
    await nappeEnregistree('C')
    expect(transposition()).toBe(0)

    store.getState().setPadChord({ root: 'F', quality: 'major' })
    await laisserGlisser()

    expect(transposition()).toBe(5)
  })

  it('se déplace par le plus court chemin, comme un bassiste', async () => {
    await nappeEnregistree('C')

    store.getState().setPadChord({ root: 'G', quality: 'major' })
    await laisserGlisser()

    // Cinq demi-tons en dessous plutôt que sept au-dessus : les fondamentales
    // restent dans une fenêtre de quinte au lieu de sauter d'octave.
    expect(transposition()).toBe(-5)
  })

  it('ne remplace jamais le fichier pour suivre un accord', async () => {
    await nappeEnregistree('C')
    const nappe = store.getState().padActiveFileId
    const avant = couches().length

    store.getState().setPadChord({ root: 'F', quality: 'major' })
    store.getState().setPadChord({ root: 'G', quality: 'major' })
    await laisserGlisser()

    // Enchaîner vers le fichier de la bonne tonalité coûterait trois secondes
    // de fondu par accord : la nappe serait en permanence en train de se
    // remplacer. On glisse sur le fichier courant, quitte à transposer loin.
    expect(store.getState().padActiveFileId).toBe(nappe)
    expect(couches()).toHaveLength(avant)
  })

  it('le synthé ajoute la qualité que la nappe ne sait pas rendre', async () => {
    await nappeEnregistree('C')
    expect(synthes()).toHaveLength(0)

    store.getState().setPadChord({ root: 'D', quality: 'minor' })
    await laisserGlisser()

    // La nappe transposée sur Ré reste majeure — la tierce est dans le son.
    // C'est le synthé, très en dessous, qui en fait un Rém.
    expect(transposition()).toBe(2)
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('D', 'minor'))
    expect(synthes()).toHaveLength(1)
    expect(synthes()[0].volume.value).toBe(-21)
  })

  it('ne crée le synthé qu’une fois, quels que soient les accords enchaînés', async () => {
    await nappeEnregistree('C')

    store.getState().setPadChord({ root: 'F', quality: 'major' })
    store.getState().setPadChord({ root: 'G', quality: 'major' })
    store.getState().setPadChord({ root: 'A', quality: 'minor' })

    // Recréer le synthé le libérerait sans relâche : l'accord serait coupé net
    // à chaque changement.
    expect(synthes()).toHaveLength(1)
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('A', 'minor'))
  })

  it('relâcher ramène la nappe à la tonalité et retire la couche', async () => {
    await nappeEnregistree('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })
    await laisserGlisser()

    store.getState().setPadChord(null)
    await laisserGlisser()

    expect(transposition()).toBe(0)
    expect(store.getState().padCurrentNotes).toEqual([])
  })
})

describe('un accord est un geste, pas un réglage', () => {
  it('changer de tonalité le relâche', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })

    store.getState().setPadKey('E')

    expect(store.getState().padChord).toBeNull()
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('E', 'major'))
  })

  it('basculer majeur/mineur le relâche', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'A', quality: 'minor' })

    store.getState().setPadChordType('minor')

    expect(store.getState().padChord).toBeNull()
  })

  it('changer de chant le relâche, palette comprise', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })

    store.getState().syncPadToSongKey('G')

    expect(store.getState().padChord).toBeNull()
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('G', 'major'))
  })

  it('changer de tonalité replace la nappe au lieu de glisser depuis l’accord', async () => {
    await nappeEnregistree('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })
    await laisserGlisser()

    store.getState().setPadKey('E')
    await rendreLaMain()

    // La nappe rejoint le fichier de Mi, pas le Fa qu'on tenait. Lui faire
    // suivre un glissando en plus l'armerait sur un fichier qu'on remplace.
    expect(store.getState().padActiveFileId).toBe('f-E')
    expect(store.getState().padCurrentNotes).toEqual([])
  })

  it('sous une nappe enregistrée, le changement de chant retire aussi la couche', async () => {
    await nappeEnregistree('C')
    store.getState().setPadChord({ root: 'A', quality: 'minor' })

    store.getState().syncPadToSongKey('G')

    expect(store.getState().padChord).toBeNull()
    expect(store.getState().padCurrentNotes).toEqual([])
  })

  it('éteindre le pad le relâche', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })

    await store.getState().stopPad()

    expect(store.getState().padChord).toBeNull()
  })

  it('rallumer ne le retrouve pas', async () => {
    await auSynthe('C')
    store.getState().setPadChord({ root: 'F', quality: 'major' })
    await store.getState().stopPad()

    await store.getState().startPad(0)

    expect(store.getState().padChord).toBeNull()
    expect(store.getState().padCurrentNotes).toEqual(getChordNotes('C', 'major'))
  })
})

describe('les tournures de l’ambiance', () => {
  const TIRAGES = [0, 0.2, 0.4, 0.6, 0.8, 0.999]

  /** Toutes les tournures d'un mode, quel que soit le tirage. */
  const toutes = (mode: 'major' | 'minor') =>
    TIRAGES.map((tirage) => phraseSuivante(mode, tirage, null))

  it('ne désigne que des degrés de la palette', () => {
    for (const mode of ['major', 'minor'] as const) {
      for (const phrase of toutes(mode)) {
        for (const degre of phrase) {
          expect(degre).toBeGreaterThanOrEqual(0)
          expect(degre).toBeLessThan(6)
        }
      }
    }
  })

  it('part de la tonique et n’y finit pas', () => {
    // Le retour au repos se produit au passage d'une tournure à la suivante.
    // Une tournure qui finirait sur la tonique ferait refaire le même accord au
    // premier degré de la suivante — un pas qu'on n'entend pas.
    for (const mode of ['major', 'minor'] as const) {
      for (const phrase of toutes(mode)) {
        expect(phrase[0]).toBe(0)
        expect(phrase[phrase.length - 1]).not.toBe(0)
      }
    }
  })

  it('ne répète jamais deux degrés voisins', () => {
    for (const mode of ['major', 'minor'] as const) {
      for (const phrase of toutes(mode)) {
        for (let i = 1; i < phrase.length; i += 1) {
          expect(phrase[i]).not.toBe(phrase[i - 1])
        }
      }
    }
  })

  it('ne rejoue pas la tournure qu’on vient de finir', () => {
    for (const mode of ['major', 'minor'] as const) {
      const precedente = phraseSuivante(mode, 0, null)
      for (const tirage of TIRAGES) {
        expect(phraseSuivante(mode, tirage, precedente)).not.toBe(precedente)
      }
    }
  })

  it('un tirage hors borne rend quand même une tournure', () => {
    expect(phraseSuivante('major', 1, null)).toHaveLength(4)
    expect(phraseSuivante('minor', 1, null)).toHaveLength(4)
  })
})

describe('l’ambiance', () => {
  // De quoi franchir un pas à coup sûr : douze secondes, plus le quart de
  // flottement qui empêche d'entendre une horloge.
  const UN_PAS = 16_000

  it('allume le pad et enchaîne les accords toute seule', async () => {
    vi.useFakeTimers()
    try {
      store.setState({ settings: reglages('synth') as AppSettings, currentSongKey: 'C' })

      store.getState().basculerAmbiance()
      await vi.advanceTimersByTimeAsync(0)

      expect(store.getState().padEnabled).toBe(true)
      expect(store.getState().padChord).toBeNull()

      await vi.advanceTimersByTimeAsync(UN_PAS)

      const premier = store.getState().padChord
      expect(premier).not.toBeNull()
      expect(store.getState().padCurrentNotes).toEqual(
        getChordNotes(premier!.root, premier!.quality),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('se tait pendant qu’un chant passe, sans s’arrêter', async () => {
    vi.useFakeTimers()
    try {
      await auSynthe('C')
      store.getState().basculerAmbiance()
      store.setState({ isPlaying: true })

      await vi.advanceTimersByTimeAsync(UN_PAS)
      expect(store.getState().padChord).toBeNull()

      // Le chant s'arrête : la marche reprend d'elle-même au pas suivant.
      store.setState({ isPlaying: false })
      await vi.advanceTimersByTimeAsync(UN_PAS)
      expect(store.getState().padChord).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('enchaîne une tournure entière avant d’en tirer une autre', async () => {
    vi.useFakeTimers()
    try {
      await auSynthe('C')
      store.getState().basculerAmbiance()

      // Un pas à la fois : le flottement décale l'échéance, donc une avance en
      // bloc en attraperait parfois deux et sauterait un accord de la tournure.
      const suite: string[] = []
      for (let pas = 0; pas < 8; pas += 1) {
        const avant = store.getState().padChord
        while (store.getState().padChord === avant) await vi.advanceTimersByTimeAsync(1_000)
        const accord = store.getState().padChord!
        suite.push(`${accord.root}${accord.quality === 'minor' ? 'm' : ''}`)
      }

      // Deux tournures de quatre accords, chacune partant de la tonique : c'est
      // ce retour régulier qu'on entend comme une intention, là où un tirage
      // pas à pas errait sans jamais rentrer.
      expect(suite[0]).toBe('C')
      expect(suite[4]).toBe('C')
      expect(suite[3]).not.toBe('C')
      expect(suite[7]).not.toBe('C')
    } finally {
      vi.useRealTimers()
    }
  })

  it('déplace la nappe lentement, pas au doigt', async () => {
    await nappeEnregistree('C')

    // Posé au doigt, le déplacement est arrivé au bout de 300 ms : il se lit
    // comme une attaque de bassiste.
    store.getState().setPadChord({ root: 'F', quality: 'major' })
    await laisserGlisser()
    expect(transposition()).toBe(5)

    // Mené par l'ambiance, le même déplacement est encore en route. C'est cette
    // lenteur qui empêche le lit de se dérober toutes les douze secondes : sous
    // ce seuil, on n'entend plus le mouvement commencer, seulement avoir eu lieu.
    store.getState().setPadChord({ root: 'G', quality: 'major' }, 1.5)
    await laisserGlisser()
    expect(transposition()).not.toBe(-5)

    await new Promise((resoudre) => setTimeout(resoudre, 1_500))
    expect(transposition()).toBe(-5)
  })

  it('ne laisse aucune horloge derrière elle', async () => {
    vi.useFakeTimers()
    try {
      await auSynthe('C')

      store.getState().basculerAmbiance()
      expect(vi.getTimerCount()).toBe(1)

      store.getState().basculerAmbiance()

      expect(store.getState().padAmbiance).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('s’éteint avec le pad', async () => {
    vi.useFakeTimers()
    try {
      await auSynthe('C')
      store.getState().basculerAmbiance()

      await store.getState().stopPad()

      expect(store.getState().padAmbiance).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
