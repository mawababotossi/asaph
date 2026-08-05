/**
 * Le jugement du pré-vol, sans navigateur.
 *
 * Chaque test décrit une situation qu'on peut rencontrer un samedi soir, et
 * vérifie deux choses : la gravité annoncée, et le fait qu'une correction soit
 * proposée quand il y en a une. Un pré-vol qui dit « problème » sans dire quoi
 * faire ne sert qu'à inquiéter.
 */

import { describe, expect, it } from 'vitest'

import type { Sortie } from '../../audio/SortieAudio'
import type { PreflightServeur, StemName } from '../../types'
import { makeSong } from '../../test/factories'
import {
  BATTERIE_ATTENTION,
  DISQUE_ATTENTION,
  DISQUE_PROBLEME,
  construirePrevol,
  doitSInterposer,
  formaterOctets,
  pireGravite,
  verifierBatterie,
  verifierCache,
  verifierChants,
  verifierDisque,
  verifierFichiers,
  verifierSon,
  verifierSortie,
  verifierTelecommande,
} from '../preflight'
import type { Constat, Verification } from '../preflight'

const SORTIE_OK: Sortie = { etat: 'active', nom: 'Focusrite', nombre: 2 }

function serveur(surcharges: Partial<PreflightServeur> = {}): PreflightServeur {
  return {
    version: '0.3.0',
    disque: { libre: 50 * 1024 ** 3, total: 500 * 1024 ** 3, chemin: '/data' },
    chants: [],
    ...surcharges,
  }
}

function chantServeur(manquants: StemName[] = [], titre = 'Amazing Grace') {
  return {
    id: 'song-1',
    titre,
    statut: 'ready' as const,
    stems: ['vocals', 'drums', 'bass'] as StemName[],
    manquants,
  }
}

function constat(surcharges: Partial<Constat> = {}): Constat {
  return {
    chants: [makeSong()],
    serveur: serveur({ chants: [chantServeur()] }),
    cache: { presents: 3, total: 3 },
    sortie: SORTIE_OK,
    batterie: { niveau: 1, secteur: true },
    son: { duSignal: true, entendu: true },
    telecommande: { code: '1234', nombre: 1 },
    ...surcharges,
  }
}

// ---------------------------------------------------------------------------
// Chants
// ---------------------------------------------------------------------------

describe('verifierChants', () => {
  it('valide une bibliothèque entièrement prête', () => {
    const v = verifierChants([makeSong({ id: 'a' }), makeSong({ id: 'b' })])

    expect(v.gravite).toBe('ok')
    expect(v.detail).toContain('2 chants prêts')
  })

  it('accorde le singulier', () => {
    expect(verifierChants([makeSong()]).detail).toContain('1 chant prêt')
  })

  it('signale une bibliothèque vide sans crier au problème', () => {
    const v = verifierChants([])

    expect(v.gravite).toBe('attention')
    expect(v.correction).toBeTruthy()
  })

  it('fait d’un import échoué un problème, en le nommant', () => {
    const v = verifierChants([
      makeSong({ id: 'a' }),
      makeSong({ id: 'b', title: 'Cornerstone', status: 'error' }),
    ])

    expect(v.gravite).toBe('probleme')
    expect(v.detail).toContain('Cornerstone')
  })

  it('signale un import encore en route', () => {
    const v = verifierChants([makeSong({ title: 'Build My Life', status: 'separating' })])

    expect(v.gravite).toBe('attention')
    expect(v.detail).toContain('Build My Life')
  })

  it('donne la priorité à l’échec sur l’attente', () => {
    const v = verifierChants([
      makeSong({ id: 'a', status: 'error' }),
      makeSong({ id: 'b', status: 'separating' }),
    ])

    expect(v.gravite).toBe('probleme')
  })

  it('désigne un chant sans titre par son identifiant', () => {
    const v = verifierChants([makeSong({ id: 'abc123', title: '', status: 'error' })])

    expect(v.detail).toContain('abc123')
  })
})

// ---------------------------------------------------------------------------
// Fichiers
// ---------------------------------------------------------------------------

describe('verifierFichiers', () => {
  it('valide un disque complet', () => {
    expect(verifierFichiers(serveur({ chants: [chantServeur()] })).gravite).toBe('ok')
  })

  it('détecte un stem supprimé sur disque et le nomme', () => {
    // Le critère d'acceptation du lot : un `.opus` retiré à la main.
    const v = verifierFichiers(
      serveur({ chants: [chantServeur(['bass'], '10 000 Reasons')] }),
    )

    expect(v.gravite).toBe('probleme')
    expect(v.detail).toContain('10 000 Reasons')
    expect(v.detail).toContain('bass')
    expect(v.correction).toBeTruthy()
  })

  it('énumère plusieurs chants incomplets', () => {
    const v = verifierFichiers(
      serveur({
        chants: [
          chantServeur([], 'Complet'),
          chantServeur(['piano'], 'Amputé'),
          chantServeur(['vocals', 'bass'], 'Très amputé'),
        ],
      }),
    )

    expect(v.detail).toContain('2 chants sont incomplets')
    expect(v.detail).toContain('Amputé')
    expect(v.detail).toContain('Très amputé')
  })

  it('dit « inconnu » plutôt que « ok » quand le serveur se tait', () => {
    // La nuance compte : un serveur muet ne prouve pas que les fichiers vont
    // bien, il prouve qu'on n'en sait rien.
    const v = verifierFichiers(null)

    expect(v.gravite).toBe('inconnu')
    expect(v.correction).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

describe('verifierCache', () => {
  it('valide un culte entièrement préchargé', () => {
    expect(verifierCache({ presents: 12, total: 12 }).gravite).toBe('ok')
  })

  it('propose le préchargement quand il manque des pièces', () => {
    const v = verifierCache({ presents: 5, total: 12 })

    expect(v.gravite).toBe('attention')
    expect(v.detail).toContain('5 stems sur 12')
    expect(v.correction).toContain('Tout précharger')
  })

  it('n’érige jamais un cache vide en problème', () => {
    // Sans cache, la lecture passe par le réseau : c'est une perte de filet,
    // pas une panne, et l'annoncer en rouge banaliserait le rouge.
    expect(verifierCache({ presents: 0, total: 12 }).gravite).toBe('attention')
  })

  it('ne dit rien d’une bibliothèque sans stems', () => {
    expect(verifierCache({ presents: 0, total: 0 }).gravite).toBe('inconnu')
    expect(verifierCache(null).gravite).toBe('inconnu')
  })
})

// ---------------------------------------------------------------------------
// Sortie audio
// ---------------------------------------------------------------------------

describe('verifierSortie', () => {
  it('nomme la sortie active', () => {
    const v = verifierSortie(SORTIE_OK)

    expect(v.gravite).toBe('ok')
    expect(v.detail).toContain('Focusrite')
  })

  it('reste vert sans nom de périphérique', () => {
    // Un libellé vide vient de l'absence de permission micro, pas d'une panne.
    const v = verifierSortie({ etat: 'active', nom: null, nombre: 1 })

    expect(v.gravite).toBe('ok')
    expect(v.detail).toContain('permission')
  })

  it('signale une machine sans aucune sortie', () => {
    const v = verifierSortie({ etat: 'active', nom: null, nombre: 0 })

    expect(v.gravite).toBe('attention')
    expect(v.correction).toBeTruthy()
  })

  it('fait du contexte endormi un problème, avec sa parade', () => {
    // C'est la panne silencieuse : la position avance, il n'y a pas de son.
    const v = verifierSortie({ etat: 'suspendue', nom: 'Interne', nombre: 1 })

    expect(v.gravite).toBe('probleme')
    expect(v.correction).toContain('test de son')
  })

  it('fait du contexte fermé un problème qui demande un rechargement', () => {
    const v = verifierSortie({ etat: 'perdue', nom: null, nombre: 1 })

    expect(v.gravite).toBe('probleme')
    expect(v.correction).toContain('Rechargez')
  })

  it('dit « inconnu » avant le premier son', () => {
    expect(verifierSortie({ etat: 'inconnue', nom: null, nombre: 1 }).gravite).toBe('inconnu')
  })
})

// ---------------------------------------------------------------------------
// Test de son
// ---------------------------------------------------------------------------

describe('verifierSon', () => {
  it('reste en suspens tant que le test n’a pas tourné', () => {
    expect(verifierSon(null).gravite).toBe('inconnu')
  })

  it('attend la réponse humaine même quand le signal est là', () => {
    // Le vumètre prouve que l'application produit du son, pas que la salle
    // l'entend. Conclure ici serait la seule erreur vraiment coûteuse.
    const v = verifierSon({ duSignal: true, entendu: null })

    expect(v.gravite).toBe('inconnu')
    expect(v.detail).toContain('Dites si vous l’avez entendu')
  })

  it('valide quand quelqu’un a entendu', () => {
    expect(verifierSon({ duSignal: true, entendu: true }).gravite).toBe('ok')
  })

  it('distingue une panne en aval d’une panne dans l’application', () => {
    const enAval = verifierSon({ duSignal: true, entendu: false })
    const dansLApp = verifierSon({ duSignal: false, entendu: false })

    expect(enAval.detail).toContain('en aval')
    expect(enAval.correction).toContain('câble')
    expect(dansLApp.detail).toContain('ne produit aucun son')
    expect(dansLApp.correction).toContain('sortie audio')
  })

  it('signale un test sans niveau avant même la réponse', () => {
    const v = verifierSon({ duSignal: false, entendu: null })

    expect(v.gravite).toBe('inconnu')
    expect(v.correction).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// Batterie
// ---------------------------------------------------------------------------

describe('verifierBatterie', () => {
  it('ne reproche rien à un navigateur qui ne dit pas', () => {
    expect(verifierBatterie(null).gravite).toBe('inconnu')
  })

  it('valide un poste sur secteur, même à plat', () => {
    const v = verifierBatterie({ niveau: 0.05, secteur: true })

    expect(v.gravite).toBe('ok')
    expect(v.detail).toContain('secteur')
  })

  it('alerte sous la moitié sans secteur', () => {
    const v = verifierBatterie({ niveau: BATTERIE_ATTENTION - 0.01, secteur: false })

    expect(v.gravite).toBe('attention')
    expect(v.correction).toContain('Branchez')
  })

  it('laisse passer une batterie suffisante sans secteur', () => {
    expect(verifierBatterie({ niveau: 0.8, secteur: false }).gravite).toBe('ok')
  })

  it('arrondit le pourcentage', () => {
    expect(verifierBatterie({ niveau: 0.836, secteur: false }).detail).toContain('84 %')
  })
})

// ---------------------------------------------------------------------------
// Disque
// ---------------------------------------------------------------------------

describe('verifierDisque', () => {
  it('valide un disque confortable', () => {
    expect(verifierDisque(serveur()).gravite).toBe('ok')
  })

  it('alerte quand il n’y a plus de quoi importer', () => {
    const v = verifierDisque(serveur({ disque: { libre: DISQUE_ATTENTION - 1, total: 1, chemin: '/' } }))

    expect(v.gravite).toBe('attention')
  })

  it('fait un problème d’un disque presque plein', () => {
    const v = verifierDisque(serveur({ disque: { libre: DISQUE_PROBLEME - 1, total: 1, chemin: '/' } }))

    expect(v.gravite).toBe('probleme')
  })

  it('dit « inconnu » quand le volume n’a pas pu être interrogé', () => {
    // `null` et zéro n'appellent pas la même réaction ; les confondre ferait
    // hurler le pré-vol sur un disque parfaitement sain.
    const v = verifierDisque(serveur({ disque: { libre: null, total: null, chemin: '/' } }))

    expect(v.gravite).toBe('inconnu')
  })

  it('dit « inconnu » sans serveur', () => {
    expect(verifierDisque(null).gravite).toBe('inconnu')
  })
})

describe('formaterOctets', () => {
  it('rend les gigaoctets à une décimale', () => {
    expect(formaterOctets(3.5 * 1024 ** 3)).toBe('3.5 Go')
  })

  it('rend les mégaoctets à l’entier', () => {
    expect(formaterOctets(700 * 1024 ** 2)).toBe('700 Mo')
  })

  it('descend jusqu’aux kilooctets', () => {
    expect(formaterOctets(4096)).toBe('4 ko')
  })
})

// ---------------------------------------------------------------------------
// Télécommande
// ---------------------------------------------------------------------------

describe('verifierTelecommande', () => {
  it('compte les téléphones appairés', () => {
    const v = verifierTelecommande({ code: '1234', nombre: 2 })

    expect(v.gravite).toBe('ok')
    expect(v.detail).toContain('2 téléphones appairés')
  })

  it('n’alerte jamais en l’absence de téléphone', () => {
    // La plupart des cultes se pilotent au clavier : l'absence de télécommande
    // est le cas normal, pas une anomalie.
    expect(verifierTelecommande({ code: '1234', nombre: 0 }).gravite).toBe('inconnu')
    expect(verifierTelecommande(null).gravite).toBe('inconnu')
  })
})

// ---------------------------------------------------------------------------
// Assemblage
// ---------------------------------------------------------------------------

describe('construirePrevol', () => {
  it('rend les huit vérifications dans un ordre stable', () => {
    expect(construirePrevol(constat()).map((v) => v.id)).toEqual([
      'chants',
      'fichiers',
      'cache',
      'sortie',
      'son',
      'disque',
      'batterie',
      'telecommande',
    ])
  })

  it('donne un pré-vol entièrement vert sur une installation saine', () => {
    expect(pireGravite(construirePrevol(constat()))).toBe('ok')
  })

  it('tient debout quand rien n’a pu être mesuré', () => {
    const prevol = construirePrevol({
      chants: [],
      serveur: null,
      cache: null,
      sortie: { etat: 'inconnue', nom: null, nombre: 0 },
      batterie: null,
      son: null,
      telecommande: null,
    })

    expect(prevol).toHaveLength(8)
    expect(prevol.every((v) => typeof v.detail === 'string' && v.detail.length > 0)).toBe(true)
  })

  it('donne à chaque gravité non verte une correction, sauf quand rien n’est faisable', () => {
    const prevol = construirePrevol(
      constat({ serveur: serveur({ chants: [chantServeur(['piano'])] }) }),
    )
    const casse = prevol.find((v) => v.id === 'fichiers') as Verification

    expect(casse.correction).toBeTruthy()
  })
})

describe('pireGravite', () => {
  const v = (gravite: Verification['gravite']): Verification => ({
    id: 'chants',
    libelle: '',
    gravite,
    detail: '',
    correction: null,
  })

  it('rend « ok » sur une liste vide', () => {
    expect(pireGravite([])).toBe('ok')
  })

  it('classe problème au-dessus d’attention, et attention au-dessus d’inconnu', () => {
    expect(pireGravite([v('ok'), v('inconnu')])).toBe('inconnu')
    expect(pireGravite([v('inconnu'), v('attention')])).toBe('attention')
    expect(pireGravite([v('attention'), v('probleme')])).toBe('probleme')
  })

  it('ne se laisse pas rassurer par un « ok » final', () => {
    expect(pireGravite([v('probleme'), v('ok'), v('ok')])).toBe('probleme')
  })
})

describe('doitSInterposer', () => {
  it('n’interrompt personne pour une attention', () => {
    // Un pré-vol qui s'ouvre chaque dimanche pour dire que la batterie est à
    // 48 % devient un écran qu'on ferme sans lire.
    const prevol = construirePrevol(constat({ batterie: { niveau: 0.2, secteur: false } }))

    expect(pireGravite(prevol)).toBe('attention')
    expect(doitSInterposer(prevol)).toBe(false)
  })

  it('s’interpose sur un chant amputé', () => {
    const prevol = construirePrevol(
      constat({ serveur: serveur({ chants: [chantServeur(['bass'])] }) }),
    )

    expect(doitSInterposer(prevol)).toBe(true)
  })

  it('ne s’interpose pas sur une simple ignorance', () => {
    const prevol = construirePrevol(constat({ son: null, batterie: null, telecommande: null }))

    expect(doitSInterposer(prevol)).toBe(false)
  })
})
