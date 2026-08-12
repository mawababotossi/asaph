/**
 * Ce que tout kit doit respecter pour être jouable.
 *
 * Ces règles ne sont pas des goûts : chacune vient d'une contrainte du moteur,
 * et un kit qui les enfreint ne sonne pas faux, il sonne *mal* d'une manière
 * qu'on met longtemps à diagnostiquer — une frappe forte qui bascule sur la
 * nuance douce, une pièce muette, un préchargement qui télécharge deux fois le
 * même fichier. Les tests valent donc pour tous les kits, présents et à venir.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '../../store/settingsSlice'
import {
  KITS_EMBARQUES,
  KIT_PAR_DEFAUT,
  couchePour,
  enregistrerKitsLocaux,
  kitDepuisManifeste,
  kitParId,
  tousLesKits,
  urlsDuKit,
} from '../kits'

/**
 * Pièces que tout kit doit couvrir.
 *
 * Ce sont celles qu'une transcription peut porter dans son format stocké. Un
 * kit qui en manquerait une serait muet là où le chant a une frappe.
 */
const PIECES_REQUISES = ['kick', 'snare', 'hihat', 'crash', 'tom'] as const

/**
 * Toutes les pièces nommables, `DRUM_PIECES` côté serveur.
 *
 * `ride` en fait partie sans être requis : le nom est réservé et un kit peut
 * déjà porter ses échantillons, mais aucune transcription n'en émet — exiger
 * qu'un kit le fournisse rendrait la batterie acoustique invalide pour une
 * pièce que personne ne joue.
 */
const PIECES_CONNUES: readonly string[] = [...PIECES_REQUISES, 'ride']

/**
 * Écart minimal entre deux couches, en demi-tons.
 *
 * `KitEngine` demande au sampler la note de la couche multipliée par le taux de
 * lecture, lequel va de 70 à 130 % — soit ±4,5 demi-tons. En deçà de dix
 * demi-tons d'écart, une frappe jouée à 130 % franchirait la frontière et le
 * sampler servirait la couche voisine : une nuance douce à la place d'une
 * forte, sur les seules frappes marquées.
 */
const ECART_MINIMAL = 10

describe.each(KITS_EMBARQUES.map((kit) => [kit.id, kit] as const))('kit %s', (_id, kit) => {
  const declarees = Object.keys(kit.pieces)

  it('couvre les pièces requises et n’en invente aucune', () => {
    for (const piece of PIECES_REQUISES) expect(declarees).toContain(piece)
    for (const piece of declarees) expect(PIECES_CONNUES).toContain(piece)
  })

  it('donne un trim à chaque pièce qu’il déclare', () => {
    for (const piece of declarees) expect(kit.trim[piece]).toBeTypeOf('number')
  })

  it.each(declarees)('%s : ses couches montent en vélocité', (piece) => {
    const seuils = kit.pieces[piece].map((c) => c.from)
    expect(seuils).toEqual([...seuils].sort((a, b) => a - b))
    expect(seuils[0]).toBe(1)
    expect(seuils.at(-1)).toBeLessThanOrEqual(127)
  })

  it.each(declarees)('%s : ses couches sont assez espacées pour la transposition', (piece) => {
    const notes = kit.pieces[piece].map((c) => c.midi)
    expect(notes).toEqual([...notes].sort((a, b) => a - b))
    for (let i = 1; i < notes.length; i += 1) {
      expect(notes[i] - notes[i - 1]).toBeGreaterThanOrEqual(ECART_MINIMAL)
    }
    expect(notes.at(-1)).toBeLessThanOrEqual(127)
    expect(notes[0]).toBeGreaterThanOrEqual(0)
  })

  it.each(declarees)('%s : chaque couche a son propre fichier', (piece) => {
    const urls = kit.pieces[piece].map((c) => c.url)
    expect(new Set(urls).size).toBe(urls.length)
  })

  it('rend une couche pour toute vélocité jouable', () => {
    for (const piece of declarees) {
      for (let v = 1; v <= 127; v += 1) {
        expect(couchePour(kit, piece, v)).not.toBeNull()
      }
    }
  })

  it('choisit la couche la plus forte que la vélocité atteint', () => {
    for (const piece of declarees) {
      const couches = kit.pieces[piece]
      for (const couche of couches) {
        expect(couchePour(kit, piece, couche.from)?.url).toBe(couche.url)
      }
      expect(couchePour(kit, piece, 127)?.url).toBe(couches.at(-1)?.url)
    }
  })

  it('ne précharge chaque fichier qu’une fois', () => {
    const urls = urlsDuKit(kit)
    expect(new Set(urls).size).toBe(urls.length)
    expect(urls.every((u) => u.startsWith('/kits/'))).toBe(true)
  })

  it('se crédite', () => {
    expect(kit.credit.length).toBeGreaterThan(0)
    expect(kit.name.length).toBeGreaterThan(0)
  })
})

describe('catalogue', () => {
  it('n’a pas deux kits du même identifiant', () => {
    const ids = KITS_EMBARQUES.map((k) => k.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('range chaque kit dans son propre dossier', () => {
    for (const kit of KITS_EMBARQUES) {
      const dossiers = new Set(urlsDuKit(kit).map((u) => u.split('/').slice(0, 3).join('/')))
      expect(dossiers).toEqual(new Set([`/kits/${kit.id}`]))
    }
  })

  it('propose le kit par défaut', () => {
    expect(KITS_EMBARQUES).toContain(KIT_PAR_DEFAUT)
  })
})

describe('choix du kit', () => {
  it('rend le kit demandé', () => {
    for (const kit of KITS_EMBARQUES) expect(kitParId(kit.id)).toBe(kit)
  })

  it.each([
    { id: '', cas: 'vide' },
    { id: undefined, cas: 'absent' },
    { id: 'inconnu', cas: 'retiré depuis' },
  ])('retombe sur le défaut pour un identifiant $cas', ({ id }) => {
    expect(kitParId(id)).toBe(KIT_PAR_DEFAUT)
  })

  /**
   * Le réglage par défaut doit nommer un kit qui existe.
   *
   * Sans ce test, renommer un kit sans toucher aux réglages passerait tous les
   * autres : `kitParId` retomberait silencieusement sur le défaut et le choix
   * de l'utilisateur serait ignoré sans que rien ne le signale.
   *
   * Et il doit nommer un kit **embarqué** : un défaut qui désignerait un kit
   * installé localement serait absent de toute machine neuve.
   */
  it('le réglage par défaut nomme un kit embarqué', () => {
    expect(KITS_EMBARQUES.map((k) => k.id)).toContain(DEFAULT_SETTINGS.drum_kit)
  })
})

/**
 * Les kits installés chez l'utilisateur.
 *
 * Ces manifestes-là sont écrits sur le disque, parfois à la main, et le serveur
 * ne vérifie que leur forme. Ce qu'il ne peut pas vérifier — les contraintes du
 * moteur audio — se vérifie ici, et un manifeste fautif doit être **écarté**,
 * jamais corrigé en silence : un kit qui joue la mauvaise nuance une fois sur
 * dix est bien plus difficile à diagnostiquer qu'un kit qui n'apparaît pas.
 */
describe('kits locaux', () => {
  const valide = {
    id: 'preleve',
    name: 'Kit prélevé',
    credit: 'Prélevé localement — usage privé',
    pieces: {
      kick: [
        { midi: 24, from: 1, url: '/api/kits/preleve/samples/kick-0.opus' },
        { midi: 36, from: 64, url: '/api/kits/preleve/samples/kick-1.opus' },
      ],
    },
    trim: { kick: -2 },
  }

  // Le catalogue local est une variable de module : sans remise à zéro, un
  // test en contaminerait un autre — et surtout les blocs précédents.
  afterEach(() => {
    enregistrerKitsLocaux([])
    vi.restoreAllMocks()
  })

  it('accepte un manifeste bien formé et le marque local', () => {
    const kit = kitDepuisManifeste(valide)
    expect(kit?.id).toBe('preleve')
    expect(kit?.local).toBe(true)
    expect(kit?.trim.kick).toBe(-2)
    expect(couchePour(kit!, 'kick', 100)?.midi).toBe(36)
  })

  it.each([
    { cas: 'sans crédit', brut: { ...valide, credit: '' } },
    { cas: 'sans pièce', brut: { ...valide, pieces: {} } },
    { cas: 'avec une pièce vide', brut: { ...valide, pieces: { kick: [] } } },
    {
      cas: 'dont la couche la plus douce ne part pas de 1',
      brut: { ...valide, pieces: { kick: [{ midi: 24, from: 20, url: '/a' }] } },
    },
    {
      cas: 'aux seuils qui ne montent pas',
      brut: {
        ...valide,
        pieces: {
          kick: [
            { midi: 24, from: 1, url: '/a' },
            { midi: 36, from: 1, url: '/b' },
          ],
        },
      },
    },
    {
      // Moins d'une octave : à 130 % de vitesse, la note demandée dérive de
      // 4,5 demi-tons et le sampler sert la couche voisine.
      cas: 'aux couches trop rapprochées pour la transposition',
      brut: {
        ...valide,
        pieces: {
          kick: [
            { midi: 24, from: 1, url: '/a' },
            { midi: 31, from: 64, url: '/b' },
          ],
        },
      },
    },
    { cas: 'sans URL', brut: { ...valide, pieces: { kick: [{ midi: 24, from: 1 }] } } },
    { cas: 'qui n’est pas un objet', brut: 'kit' },
  ])('refuse un manifeste $cas', ({ brut }) => {
    expect(kitDepuisManifeste(brut)).toBeNull()
  })

  it('ajoute les kits retenus après les embarqués', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(enregistrerKitsLocaux([valide, { name: 'cassé' }])).toBe(1)
    expect(tousLesKits().map((k) => k.id)).toEqual([
      ...KITS_EMBARQUES.map((k) => k.id),
      'preleve',
    ])
    expect(kitParId('preleve').name).toBe('Kit prélevé')
  })

  /**
   * Un kit local ne peut pas prendre l'identifiant d'un kit embarqué.
   *
   * Sinon il masquerait la batterie acoustique — donc le kit par défaut — et
   * une installation sans ce kit local retomberait sur autre chose que ce
   * qu'elle jouait la veille, sans que rien ne le signale.
   */
  it('refuse un kit local qui usurpe un identifiant embarqué', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(enregistrerKitsLocaux([{ ...valide, id: KIT_PAR_DEFAUT.id }])).toBe(0)
    expect(kitParId(KIT_PAR_DEFAUT.id)).toBe(KIT_PAR_DEFAUT)
  })

  it('remplace le catalogue au lieu de l’allonger', () => {
    enregistrerKitsLocaux([valide])
    enregistrerKitsLocaux([{ ...valide, id: 'autre', name: 'Autre' }])
    expect(tousLesKits().filter((k) => k.local).map((k) => k.id)).toEqual(['autre'])
    // Le kit disparu redevient un identifiant inconnu, donc le défaut.
    expect(kitParId('preleve')).toBe(KIT_PAR_DEFAUT)
  })
})
