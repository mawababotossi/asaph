/**
 * Le pré-vol : transformer sept constats en sept phrases lisibles samedi soir.
 *
 * Tout ce fichier est pur. Les mesures — interroger le serveur, compter le
 * cache, lire la batterie — sont le travail de `preflightSlice` ; ici on ne
 * fait que juger, et juger est précisément ce qu'on veut pouvoir tester sans
 * navigateur.
 *
 * Trois règles tiennent l'ensemble :
 *
 * 1. **Chaque vérification dit ce qu'il y a à faire.** Un pré-vol qui affiche
 *    « batterie faible » et s'arrête là déplace le problème au lieu de le
 *    régler. Quand une correction existe, elle est nommée.
 * 2. **« Je ne sais pas » n'est pas « tout va bien ».** Une gravité `inconnu`
 *    existe pour les questions auxquelles le navigateur refuse de répondre —
 *    et elle ne remonte jamais en alarme, parce qu'une alarme qu'on ne peut
 *    pas éteindre finit par s'ignorer.
 * 3. **Rien n'est bloquant.** Le pré-vol informe ; c'est l'utilisateur qui
 *    décide de lancer le culte. Un logiciel qui refuse de démarrer à 10 h 25
 *    est pire que le problème qu'il croit prévenir.
 */

import type { Sortie } from '../audio/SortieAudio'
import type { PreflightServeur, Song } from '../types'

/** Gravité d'un constat, de la meilleure à la pire. */
export type Gravite = 'ok' | 'inconnu' | 'attention' | 'probleme'

/** Ordre de sévérité. Sert à résumer un ensemble par son pire élément. */
const SEVERITE: Record<Gravite, number> = { ok: 0, inconnu: 1, attention: 2, probleme: 3 }

export type VerificationId =
  | 'chants'
  | 'fichiers'
  | 'cache'
  | 'sortie'
  | 'son'
  | 'batterie'
  | 'disque'
  | 'telecommande'

export interface Verification {
  id: VerificationId
  libelle: string
  gravite: Gravite
  detail: string
  /** Ce qu'il y a à faire, quand quelque chose peut l'être. */
  correction: string | null
}

// ---------------------------------------------------------------------------
// Seuils
// ---------------------------------------------------------------------------

/** En dessous, le disque mérite un coup d'œil : un import n'y tiendrait plus. */
export const DISQUE_ATTENTION = 2 * 1024 ** 3

/** En dessous, la base elle-même risque de ne plus pouvoir écrire. */
export const DISQUE_PROBLEME = 512 * 1024 ** 2

/** Seuil de batterie du plan : moins de la moitié, sans secteur, se signale. */
export const BATTERIE_ATTENTION = 0.5

// ---------------------------------------------------------------------------
// Constats bruts
// ---------------------------------------------------------------------------

export interface CouvertureCache {
  presents: number
  total: number
}

export interface Batterie {
  /** De 0 à 1. */
  niveau: number
  secteur: boolean
}

export interface EssaiDeSon {
  /** Le graphe audio a-t-il produit du signal ? */
  duSignal: boolean
  /** Ce que la personne a répondu. `null` : on ne lui a pas encore demandé. */
  entendu: boolean | null
}

export interface Constat {
  /** Tous les chants de la bibliothèque, quel que soit leur statut. */
  chants: Song[]
  /** Réponse de `/api/preflight`, ou `null` si le serveur n'a pas répondu. */
  serveur: PreflightServeur | null
  cache: CouvertureCache | null
  sortie: Sortie
  batterie: Batterie | null
  son: EssaiDeSon | null
  telecommande: { code: string | null; nombre: number } | null
}

// ---------------------------------------------------------------------------
// Aide au formatage
// ---------------------------------------------------------------------------

const pluriel = (n: number, singulier: string, pluriel_: string): string =>
  `${n} ${n > 1 ? pluriel_ : singulier}`

/** Taille lisible. Les gigaoctets à une décimale, en dessous à l'entier. */
export function formaterOctets(octets: number): string {
  if (octets >= 1024 ** 3) return `${(octets / 1024 ** 3).toFixed(1)} Go`
  if (octets >= 1024 ** 2) return `${Math.round(octets / 1024 ** 2)} Mo`
  return `${Math.round(octets / 1024)} ko`
}

// ---------------------------------------------------------------------------
// Vérifications
// ---------------------------------------------------------------------------

/** Les chants sont-ils tous arrivés au bout de leur import ? */
export function verifierChants(chants: Song[]): Verification {
  const base = { id: 'chants' as const, libelle: 'Chants prêts' }

  const prets = chants.filter((c) => c.status === 'ready')
  const enErreur = chants.filter((c) => c.status === 'error')
  const enCours = chants.filter((c) => c.status !== 'ready' && c.status !== 'error')

  if (chants.length === 0) {
    return {
      ...base,
      gravite: 'attention',
      detail: 'La bibliothèque est vide.',
      correction: 'Importez au moins un chant depuis l’onglet Bibliothèque.',
    }
  }

  if (enErreur.length > 0) {
    return {
      ...base,
      gravite: 'probleme',
      detail: `${pluriel(enErreur.length, 'chant a échoué', 'chants ont échoué')} : ${titres(enErreur)}.`,
      correction: 'Relancez leur import, ou retirez-les de la bibliothèque.',
    }
  }

  if (enCours.length > 0) {
    return {
      ...base,
      gravite: 'attention',
      detail: `${pluriel(enCours.length, 'chant est', 'chants sont')} encore en cours de préparation : ${titres(enCours)}.`,
      correction: 'Attendez la fin de la séparation avant de compter dessus.',
    }
  }

  return {
    ...base,
    gravite: 'ok',
    detail: `${pluriel(prets.length, 'chant prêt', 'chants prêts')}.`,
    correction: null,
  }
}

/**
 * Les fichiers annoncés sont-ils réellement sur le disque ?
 *
 * C'est la vérification qui justifie à elle seule d'aller demander au serveur :
 * la base peut dire `ready` sur un chant dont un `.opus` a disparu, et rien
 * dans l'application ne s'en apercevrait avant de le charger.
 */
export function verifierFichiers(serveur: PreflightServeur | null): Verification {
  const base = { id: 'fichiers' as const, libelle: 'Fichiers sur le disque' }

  if (!serveur) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Le serveur n’a pas répondu : l’intégrité des fichiers n’a pas pu être vérifiée.',
      correction: 'Vérifiez qu’Asaph tourne, puis relancez le pré-vol.',
    }
  }

  const casses = serveur.chants.filter((c) => c.manquants.length > 0)
  if (casses.length === 0) {
    return {
      ...base,
      gravite: 'ok',
      detail: 'Tous les stems annoncés sont présents.',
      correction: null,
    }
  }

  const detail = casses
    .map((c) => `${c.titre || c.id} (${c.manquants.join(', ')})`)
    .join(' · ')

  return {
    ...base,
    gravite: 'probleme',
    detail: `${pluriel(casses.length, 'chant est incomplet', 'chants sont incomplets')} : ${detail}.`,
    correction: 'Réimportez ces chants, ou retirez-les du culte de demain.',
  }
}

/** Le culte tiendrait-il si le réseau tombait maintenant ? */
export function verifierCache(cache: CouvertureCache | null): Verification {
  const base = { id: 'cache' as const, libelle: 'Chants en cache local' }

  if (!cache || cache.total === 0) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Rien à mettre en cache pour l’instant.',
      correction: null,
    }
  }

  const detail = `${cache.presents} stems sur ${cache.total} sont sur ce poste.`

  if (cache.presents >= cache.total) {
    return { ...base, gravite: 'ok', detail, correction: null }
  }

  // Une pièce manquante n'empêche pas de jouer tant que le serveur répond :
  // c'est une perte de filet, pas une panne. D'où « attention » et jamais
  // « problème », même quand le cache est complètement vide.
  return {
    ...base,
    gravite: 'attention',
    detail,
    correction: 'Appuyez sur « Tout précharger » pour jouer même serveur arrêté.',
  }
}

/** Y a-t-il une sortie audio, et sort-elle du son ? */
export function verifierSortie(sortie: Sortie): Verification {
  const base = { id: 'sortie' as const, libelle: 'Sortie audio' }
  const nom = sortie.nom ?? 'nom indisponible sans permission micro'

  switch (sortie.etat) {
    case 'active':
      return {
        ...base,
        gravite: sortie.nombre === 0 ? 'attention' : 'ok',
        detail:
          sortie.nombre === 0
            ? 'Aucune sortie audio détectée sur cette machine.'
            : `Sortie active : ${nom}.`,
        correction: sortie.nombre === 0 ? 'Branchez une carte son ou un casque.' : null,
      }

    case 'suspendue':
      return {
        ...base,
        gravite: 'probleme',
        detail: 'Le moteur audio est endormi : la lecture avancerait sans aucun son.',
        correction: 'Lancez le test de son ci-dessous — un clic suffit à le réveiller.',
      }

    case 'perdue':
      return {
        ...base,
        gravite: 'probleme',
        detail: 'Le contexte audio est fermé.',
        correction: 'Rechargez la page (Ctrl+R) avant le début du culte.',
      }

    case 'inconnue':
      return {
        ...base,
        gravite: 'inconnu',
        detail: 'Aucun son n’a encore été joué : le moteur audio n’existe pas encore.',
        correction: 'Lancez le test de son pour le créer.',
      }
  }
}

/** Quelqu'un a-t-il entendu quelque chose ? */
export function verifierSon(son: EssaiDeSon | null): Verification {
  const base = { id: 'son' as const, libelle: 'Test de son' }

  if (!son) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Pas encore fait.',
      correction: 'Deux secondes de bruit rose, à faire au volume du culte.',
    }
  }

  if (son.entendu === true) {
    return { ...base, gravite: 'ok', detail: 'Son entendu dans la salle.', correction: null }
  }

  // Le vumètre mesure le signal dans l'application, pas ce qui sort des
  // enceintes. Le croiser avec la réponse humaine est ce qui permet de dire
  // de quel côté de la carte son se trouve la panne.
  if (son.entendu === false) {
    return son.duSignal
      ? {
          ...base,
          gravite: 'probleme',
          detail:
            'Asaph produit du son, mais personne ne l’entend : la panne est en aval.',
          correction: 'Vérifiez le câble, l’ampli et le volume de la console.',
        }
      : {
          ...base,
          gravite: 'probleme',
          detail: 'Asaph ne produit aucun son.',
          correction: 'Changez de sortie audio, puis relancez le test.',
        }
  }

  return {
    ...base,
    gravite: 'inconnu',
    detail: son.duSignal
      ? 'Bruit rose émis. Dites si vous l’avez entendu.'
      : 'Aucun niveau mesuré pendant le test.',
    correction: son.duSignal ? null : 'Changez de sortie audio, puis relancez le test.',
  }
}

/** Le poste tiendra-t-il une heure sans secteur ? */
export function verifierBatterie(batterie: Batterie | null): Verification {
  const base = { id: 'batterie' as const, libelle: 'Batterie' }

  if (!batterie) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Ce navigateur ne donne pas le niveau de batterie.',
      correction: null,
    }
  }

  const pourcent = `${Math.round(batterie.niveau * 100)} %`

  if (batterie.secteur) {
    return { ...base, gravite: 'ok', detail: `Sur secteur (${pourcent}).`, correction: null }
  }

  if (batterie.niveau < BATTERIE_ATTENTION) {
    return {
      ...base,
      gravite: 'attention',
      detail: `${pourcent}, sans secteur.`,
      correction: 'Branchez le poste avant le début du culte.',
    }
  }

  return { ...base, gravite: 'ok', detail: `${pourcent}, sans secteur.`, correction: null }
}

/** Reste-t-il de la place là où vivent les chants ? */
export function verifierDisque(serveur: PreflightServeur | null): Verification {
  const base = { id: 'disque' as const, libelle: 'Espace disque' }

  const libre = serveur?.disque.libre
  if (libre === undefined || libre === null) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'La place restante n’a pas pu être lue.',
      correction: null,
    }
  }

  const detail = `${formaterOctets(libre)} disponibles.`

  if (libre < DISQUE_PROBLEME) {
    return {
      ...base,
      gravite: 'probleme',
      detail,
      correction: 'Libérez de la place : sous ce seuil, Asaph ne peut plus écrire.',
    }
  }

  if (libre < DISQUE_ATTENTION) {
    return {
      ...base,
      gravite: 'attention',
      detail,
      correction: 'De quoi jouer, mais plus d’importer un chant.',
    }
  }

  return { ...base, gravite: 'ok', detail, correction: null }
}

/**
 * Un téléphone est-il appairé ?
 *
 * Aucune télécommande n'est le cas *normal* : la plupart des cultes se pilotent
 * au clavier. Cette ligne informe, elle n'alerte jamais.
 */
export function verifierTelecommande(
  telecommande: { code: string | null; nombre: number } | null,
): Verification {
  const base = { id: 'telecommande' as const, libelle: 'Télécommande' }

  if (!telecommande || telecommande.code === null) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Pas d’appairage disponible.',
      correction: null,
    }
  }

  if (telecommande.nombre === 0) {
    return {
      ...base,
      gravite: 'inconnu',
      detail: 'Aucun téléphone appairé.',
      correction: 'Réglages → Télécommande, si vous en voulez une.',
    }
  }

  return {
    ...base,
    gravite: 'ok',
    detail: `${pluriel(telecommande.nombre, 'téléphone appairé', 'téléphones appairés')}.`,
    correction: null,
  }
}

// ---------------------------------------------------------------------------
// Assemblage
// ---------------------------------------------------------------------------

/** L'ordre d'affichage : du plus structurel au plus circonstanciel. */
export function construirePrevol(constat: Constat): Verification[] {
  return [
    verifierChants(constat.chants),
    verifierFichiers(constat.serveur),
    verifierCache(constat.cache),
    verifierSortie(constat.sortie),
    verifierSon(constat.son),
    verifierDisque(constat.serveur),
    verifierBatterie(constat.batterie),
    verifierTelecommande(constat.telecommande),
  ]
}

/** La pire gravité de l'ensemble. `ok` sur une liste vide. */
export function pireGravite(verifications: readonly Verification[]): Gravite {
  return verifications.reduce<Gravite>(
    (pire, v) => (SEVERITE[v.gravite] > SEVERITE[pire] ? v.gravite : pire),
    'ok',
  )
}

/**
 * Faut-il montrer le pré-vol avant d'entrer dans JOUER ?
 *
 * Seulement sur un vrai problème. « Attention » et « inconnu » n'interrompent
 * personne : un pré-vol qui s'ouvre chaque dimanche pour dire que la batterie
 * est à 48 % devient un écran qu'on ferme sans lire, et le jour où il aurait
 * eu quelque chose à dire, on le fermerait pareil.
 */
export function doitSInterposer(verifications: readonly Verification[]): boolean {
  return pireGravite(verifications) === 'probleme'
}

function titres(chants: Song[]): string {
  return chants.map((c) => c.title || c.id).join(', ')
}
