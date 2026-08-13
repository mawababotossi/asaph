/**
 * L'enchaînement d'un culte programmé.
 *
 * Le chant de test est découpé en trois sections qui se touchent — 0-12, 12-48,
 * 48-84 — ce qui met en scène les deux régimes de l'enchaînement, et c'est toute
 * l'affaire de ce fichier.
 *
 * Quand l'étape suivante commence là où la courante finit, **rien n'est armé** :
 * la tête de lecture y coule seule, et armer un saut vers l'endroit où l'on
 * arrive déjà n'ajouterait qu'un raccord de 25 ms, donc un trou là où il n'y en
 * avait pas. Quand elle est ailleurs — ouvrir sur le refrain, reprendre un
 * couplet — le saut est armé sur la fin de la section, et c'est le moteur qui le
 * rend inaudible.
 *
 * Le reste tient à l'identité des étapes : « refrain, couplet, refrain » fait
 * trois étapes et deux sections, et la lecture doit savoir laquelle des deux
 * occurrences elle joue — sans quoi la reprise renverrait au premier passage.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi, UseBoundStore } from 'zustand'

import { PAUSE_FADE_SECONDS } from '../../audio/types'
import { createRootStore } from '../playerStore'
import type { RootStore } from '../playerStore'
import { makeBeatGrid, makeSong } from '../../test/factories'
import type { Programme, ProgrammeStep, Song } from '../../types'
import * as Tone from '../../test/mocks/tone'
import { annoncerMemoire } from '../../test/setup'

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

/** Sections : intro 0-12, couplet 12-48, refrain 48-84. */
const CHANT_A = makeSong({ id: 'a', title: 'Ma Victoire', key: 'G', beatgrid: makeBeatGrid() })
const CHANT_B = makeSong({ id: 'b', title: 'Tu es le même', key: 'D', beatgrid: makeBeatGrid() })

let compteur = 0
function etape(song_id: string, section_id: string, loop = false): ProgrammeStep {
  compteur += 1
  return { id: `e${compteur}`, song_id, section_id, loop }
}

/** Met un programme en scène, sans passer par le réseau. */
function enScene(steps: ProgrammeStep[], songs: Song[] = [CHANT_A, CHANT_B]): Programme {
  const programme: Programme = {
    id: 'p1',
    name: 'Dimanche',
    steps,
    is_active: true,
    created_at: '2026-08-12T09:00:00Z',
  }
  store.setState({
    songs,
    programmes: [programme],
    programmeActifId: 'p1',
    etapeCouranteId: null,
    etapeEnFileId: null,
  })
  return programme
}

async function attendreQue(
  condition: () => boolean,
  quoi: string,
  timeoutMs = 2000,
): Promise<void> {
  const limite = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > limite) throw new Error(`jamais arrivé : ${quoi}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

const attendrePret = () => attendreQue(() => store.getState().isReady, 'le chant est prêt')

/** Le saut armé, tel que le moteur l'a posé sur le Transport. */
function armement(): { time: number; callback: () => void } | undefined {
  return Tone.Transport.scheduled[0]
}

/**
 * Déclenche l'échéance armée, comme le ferait le Transport en y arrivant.
 *
 * L'évènement est retiré de la file avant d'être joué : Tone n'exécute un
 * `schedule` qu'une fois, et le laisser en place ferait rejouer un saut périmé
 * à l'appel suivant.
 */
function honorerEcheance(): void {
  const evenement = armement()
  if (!evenement) throw new Error('rien n’est armé')
  Tone.Transport.scheduled.shift()
  Tone.Transport.seconds = evenement.time
  evenement.callback()
}

/** Fait avancer la tête de lecture et laisse le store en tirer les conséquences. */
function avancerA(seconds: number): void {
  Tone.Transport.seconds = seconds
  store.getState()._updateTime()
}

/**
 * Honore l'échéance armée, puis laisse le fondu de pause aller à son terme.
 *
 * Le minuteur du moteur naît dans le rappel : l'horloge simulée doit donc être
 * en place *avant* l'échéance, sans quoi c'est un vrai minuteur d'une seconde
 * qu'on aurait à attendre pour ne rien apprendre de plus.
 */
async function honorerEcheanceEtFondu(): Promise<void> {
  vi.useFakeTimers()
  try {
    honorerEcheance()
    await vi.advanceTimersByTimeAsync(PAUSE_FADE_SECONDS * 1000)
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(() => {
  Tone.resetToneMock()
  compteur = 0
  store = createRootStore()
  // Chaque test dit quand la lecture commence, et le pad n'a rien à faire ici.
  store.setState({ padAutoTransition: false, autoplay: false })
})

describe('entrée dans un chant programmé', () => {
  it('commence à la première étape, et non au début du fichier', async () => {
    enScene([etape('a', 'chorus1'), etape('a', 'verse1')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    // Le refrain commence à 48 s : « le chant peut commencer par un refrain ».
    expect(store.getState().currentTime).toBe(48)
    expect(store.getState().activeSectionId).toBe('chorus1')
  })

  it('un chant hors programme se joue en entier, depuis le début', async () => {
    enScene([etape('b', 'intro')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(store.getState().currentTime).toBe(0)
    expect(store.getState().etapeCouranteId).toBeNull()
  })

  it('sans programme en scène, rien ne change', async () => {
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(store.getState().currentTime).toBe(0)
    expect(store.getState().etapeCouranteId).toBeNull()
  })

  it('saute une étape dont la section a disparu', async () => {
    enScene([etape('a', 'section-envolee'), etape('a', 'chorus1')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(store.getState().currentTime).toBe(48)
  })
})

describe('reprise après une panne', () => {
  it('repart de l’étape où l’on en était, pas du début du déroulé', async () => {
    // Le chargement pose la première étape du chant ; la session, elle, sait
    // qu'on en était au couplet. Sans recalage, l'enchaînement automatique
    // ramènerait le culte en arrière quelques secondes après la reprise.
    const [refrain, couplet] = enScene([etape('a', 'chorus1'), etape('a', 'verse1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(refrain.id)

    store.getState().seek(30)
    store.getState().recalerLEtapeSurLaPosition(30)

    expect(store.getState().etapeCouranteId).toBe(couplet.id)
  })

  it('ne recale rien pour une position hors du déroulé', async () => {
    const [refrain] = enScene([etape('a', 'chorus1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    store.getState().recalerLEtapeSurLaPosition(5)

    expect(store.getState().etapeCouranteId).toBe(refrain.id)
  })
})

describe('enchaînement des étapes', () => {
  it('n’arme rien quand les deux sections se touchent déjà', async () => {
    // Couplet 12-48 puis refrain 48-84 : la bande y va toute seule. Armer un
    // saut vers 48 ne ferait qu'y creuser un raccord de 25 ms.
    enScene([etape('a', 'verse1'), etape('a', 'chorus1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(Tone.Transport.scheduled).toHaveLength(0)
  })

  it('l’écran suit quand même le passage de frontière', async () => {
    const [couplet, refrain] = enScene([etape('a', 'verse1'), etape('a', 'chorus1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(couplet.id)

    avancerA(48.2)

    expect(store.getState().etapeCouranteId).toBe(refrain.id)
  })

  it('arme un saut quand l’étape suivante est ailleurs', async () => {
    // Refrain 48-84 puis couplet 12-48 : il faut revenir en arrière, donc
    // sauter, et le saut doit tomber sur la fin du refrain.
    enScene([etape('a', 'chorus1'), etape('a', 'verse1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(armement()).toBeDefined()
    honorerEcheance()

    expect(Tone.Transport.seconds).not.toBe(48) // le son se ferme d'abord
    expect(store.getState().activeSectionId).toBe('verse1')
  })

  it('une reprise renvoie à son propre rang, pas au premier passage', async () => {
    const [premier, couplet, reprise] = enScene([
      etape('a', 'chorus1'),
      etape('a', 'verse1'),
      etape('a', 'chorus1'),
    ]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(premier.id)

    // Fin du premier refrain : on saute au couplet.
    honorerEcheance()
    expect(store.getState().etapeCouranteId).toBe(couplet.id)

    // Le couplet finit là où le refrain commence : rien n'est armé, la bande y
    // coule seule, et c'est la *reprise* qui prend la main — pas le premier
    // passage, qui est derrière nous dans le déroulé.
    expect(Tone.Transport.scheduled).toHaveLength(0)
    avancerA(48.1)

    expect(store.getState().etapeCouranteId).toBe(reprise.id)
  })
})

describe('fin du déroulé', () => {
  it('arme l’arrêt une seconde avant la fin de la dernière étape', async () => {
    // Refrain 48-84, et rien après. Le fondu part à 83 pour que le silence
    // tombe pile à 84 : une seconde plus tard, on entendrait le couplet que
    // personne n'a programmé.
    enScene([etape('a', 'chorus1')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(armement()?.time).toBe(84 - PAUSE_FADE_SECONDS)
  })

  it('la lecture s’arrête et la tête revient au début de la dernière étape', async () => {
    enScene([etape('a', 'chorus1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    await store.getState().togglePlay()

    await honorerEcheanceEtFondu()

    // À 84 la tête serait sur la première image du hors-programme, et le
    // bouton lecture rejouerait justement ce que le déroulé écarte.
    expect(store.getState().isPlaying).toBe(false)
    expect(store.getState().currentTime).toBe(48)
    expect(store.getState().activeSectionId).toBe('chorus1')
  })

  it('relancer rejoue la dernière étape, et s’arrête de même', async () => {
    const [refrain] = enScene([etape('a', 'chorus1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    await store.getState().togglePlay()

    await honorerEcheanceEtFondu()

    // L'étape n'a pas été quittée : elle reste la dernière du culte, et son
    // arrêt est armé de nouveau. Rien ne peut sortir du déroulé par lassitude.
    expect(store.getState().etapeCouranteId).toBe(refrain.id)
    expect(armement()?.time).toBe(84 - PAUSE_FADE_SECONDS)
  })

  it('une étape rejointe après son échéance s’arrête quand même à sa frontière', async () => {
    // Reprise de session à trois secondes de la fin : l'échéance était déjà
    // derrière nous, et sans garde-fou la bande coulerait sur la suite.
    enScene([etape('a', 'chorus1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    await store.getState().togglePlay()
    store.getState().recalerLEtapeSurLaPosition(83.5)

    avancerA(84.2)

    expect(store.getState().isPlaying).toBe(false)
  })

  it('la fin d’un bloc n’est pas la fin du culte', async () => {
    // Une étape suivie d'un autre chant s'enchaîne : c'est la bascule qui est
    // armée, pas l'arrêt.
    enScene([etape('a', 'chorus1'), etape('b', 'intro')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(armement()?.time).toBeCloseTo(84 - 0.025, 3)
  })
})

describe('étape bouclée', () => {
  it('boucle sur sa section dès qu’elle prend la main', async () => {
    enScene([etape('a', 'chorus1', true), etape('a', 'verse1')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(store.getState().isLooping).toBe(true)
    expect(Tone.Transport.loop).toBe(true)
    expect(Tone.Transport.loopEnd).toBe(84)
  })

  it('n’arme aucune suite tant que la boucle tient', async () => {
    enScene([etape('a', 'chorus1', true), etape('a', 'verse1')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(Tone.Transport.scheduled).toHaveLength(0)
  })

  it('couper la boucle rend la suite', async () => {
    const [refrain, couplet] = enScene([
      etape('a', 'chorus1', true),
      etape('a', 'verse1'),
    ]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(refrain.id)

    store.getState().toggleLoop()

    expect(store.getState().isLooping).toBe(false)
    expect(armement()).toBeDefined()
    honorerEcheance()
    expect(store.getState().etapeCouranteId).toBe(couplet.id)
  })

  it('la boucle d’une étape ne survit pas à l’étape suivante', async () => {
    enScene([etape('a', 'chorus1', true), etape('a', 'verse1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    store.getState().toggleLoop()
    honorerEcheance()

    expect(store.getState().isLooping).toBe(false)
    expect(Tone.Transport.loop).toBe(false)
  })
})

describe('passage au chant suivant', () => {
  it('arme la bascule sur la fin de la dernière étape du bloc', async () => {
    enScene([etape('a', 'chorus1'), etape('b', 'intro')])

    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    // Un raccord avant la fin du refrain : le son du chant suivant doit
    // démarrer à l'instant où celui-ci s'achève, pas après.
    expect(armement()?.time).toBeCloseTo(84 - 0.025, 3)
  })

  it('charge le chant suivant et l’ouvre sur son étape', async () => {
    const [, intro] = enScene([etape('a', 'chorus1'), etape('b', 'intro')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    honorerEcheance()
    await attendreQue(
      () => store.getState().etapeCouranteId === intro.id,
      'l’étape du chant suivant a la main',
    )

    expect(store.getState().currentSongId).toBe('b')
    expect(store.getState().currentTime).toBe(0)
  })

  it('décode le chant suivant dès qu’on entre dans la dernière étape du bloc', async () => {
    enScene([etape('a', 'chorus1'), etape('b', 'intro')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    await attendreQue(
      () => store.getState().audioEngine.preparedSongId === 'b',
      'le chant suivant est décodé d’avance',
    )
  })

  it('la bascule ne retélécharge rien et ne coupe pas la lecture', async () => {
    enScene([etape('a', 'chorus1'), etape('b', 'intro')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    await store.getState().togglePlay()
    await attendreQue(
      () => store.getState().audioEngine.preparedSongId === 'b',
      'le chant suivant est décodé d’avance',
    )

    // Un stem du chant qui arrive, déjà décodé d'avance. Le compte se fait sur
    // lui seul : la vague tardive des stems coupés, elle, part légitimement
    // après la bascule, comme après n'importe quel chargement.
    const batterieDeB = (url: string) => url.includes('/songs/b/stems/drums')
    const avant = Tone.toneDownloads(batterieDeB)
    expect(avant).toBe(1)

    honorerEcheance()
    await attendreQue(() => store.getState().currentSongId === 'b', 'la bascule a eu lieu')

    // Tout était déjà décodé : la bascule ne coûte que la création de quelques
    // nœuds, et la lecture n'a pas cessé une seule fois.
    expect(Tone.toneDownloads(batterieDeB)).toBe(avant)
    expect(store.getState().isPlaying).toBe(true)
    expect(store.getState().isLoading).toBe(false)
  })

  it('sur une machine à l’étroit, on ne décode rien d’avance', async () => {
    // Deux chants décodés cohabiteraient : c'est ce cumul qui fait tomber
    // l'onglet. La bascule retombe alors sur le chargement ordinaire.
    annoncerMemoire(4)
    const [, intro] = enScene([etape('a', 'chorus1'), etape('b', 'intro')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    expect(store.getState().audioEngine.preparedSongId).toBeNull()

    honorerEcheance()
    await attendreQue(
      () => store.getState().etapeCouranteId === intro.id,
      'le chant suivant a fini par arriver',
    )
    expect(store.getState().currentSongId).toBe('b')
  })

  it('une bascule périmée ne se déclenche pas', async () => {
    // L'opérateur a touché une autre pastille entre-temps : l'échéance armée
    // pour l'étape d'avant ne doit pas emporter le culte ailleurs.
    const [premier, couplet] = enScene([
      etape('a', 'chorus1'),
      etape('a', 'verse1'),
      etape('b', 'intro'),
    ]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(premier.id)

    store.getState().allerAEtape(couplet.id)
    expect(store.getState().etapeCouranteId).toBe(couplet.id)
    expect(store.getState().currentSongId).toBe('a')
  })
})

describe('sortir du déroulé', () => {
  it('un saut hors programme lâche l’étape courante', async () => {
    // La timeline déverrouillée, la télécommande, un raccourci : tous sautent à
    // une section sans désigner d'étape. Si le déroulé n'en tenait pas compte,
    // l'étape d'avant resterait courante et l'écran enchaînerait depuis un
    // endroit qu'on vient justement de quitter.
    const [refrain] = enScene([etape('a', 'chorus1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(refrain.id)

    store.getState().seekToSection('intro')

    expect(store.getState().activeSectionId).toBe('intro')
    expect(store.getState().etapeCouranteId).toBeNull()
  })

  it('un saut sur une section programmée rend la main à son étape', async () => {
    // Le même geste, mais qui retombe dans le déroulé : c'est la position qui
    // retrouve l'étape, et l'enchaînement automatique reprend tout seul.
    const [refrain, couplet] = enScene([etape('a', 'chorus1'), etape('a', 'verse1')]).steps
    await store.getState().loadSong(CHANT_A)
    await attendrePret()
    expect(store.getState().etapeCouranteId).toBe(refrain.id)

    store.getState().seekToSection('verse1')

    expect(store.getState().etapeCouranteId).toBe(couplet.id)
  })

  it('une fois sorti, plus rien ne s’enchaîne tout seul', async () => {
    enScene([etape('a', 'chorus1'), etape('a', 'verse1')])
    await store.getState().loadSong(CHANT_A)
    await attendrePret()

    store.getState().seekToSection('intro')
    // 12 s : la fin de l'intro. Sous programme, franchir une frontière fait
    // passer à l'étape suivante — ici il n'y a plus de déroulé, et la bande
    // coule simplement sur la section d'après, comme sans programme.
    avancerA(12)

    expect(store.getState().etapeCouranteId).toBeNull()
    expect(store.getState().activeSectionId).toBe('verse1')
  })
})
