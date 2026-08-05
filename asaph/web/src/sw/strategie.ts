/**
 * Ce que le service worker fait de chaque requête.
 *
 * Isolé du worker lui-même, et sans aucun import, pour une raison simple : un
 * service worker ne se teste pas: il n'a ni DOM, ni fenêtre, et il tourne dans
 * un contexte qu'aucun harnais de test ne fournit. La règle de décision, elle,
 * est une fonction pure — et c'est là que vivent les erreurs qui coûtent cher,
 * du genre « les stems passent par le cache HTTP » ou « la page mise en cache
 * ne se met plus jamais à jour ».
 *
 * Quatre conduites, et une seule question pour choisir : *que doit-il se
 * passer si le serveur est arrêté ?*
 */

export type Strategie =
  /**
   * Le bundle : cache d'abord, réseau ensuite.
   *
   * Ces fichiers portent un hachage dans leur nom — un contenu différent a une
   * adresse différente. Servir le cache sans même essayer le réseau est donc
   * exact, et c'est ce qui rend un rechargement de page instantané, backend
   * arrêté compris.
   */
  | 'precache'
  /**
   * Une navigation : réseau d'abord, `index.html` du cache en repli.
   *
   * Le réseau d'abord parce qu'une application mise à jour doit pouvoir être
   * servie ; le repli parce qu'un rechargement de page à 10 h 40, serveur
   * arrêté, ne doit pas afficher le dinosaure du navigateur.
   */
  | 'navigation'
  /**
   * Des données : réseau d'abord, dernière réponse connue en repli.
   *
   * La bibliothèque et les réglages. Un peu périmés vaut infiniment mieux
   * qu'absents : sans eux, l'application démarre sur une bibliothèque vide et
   * il n'y a plus rien à jouer du tout.
   */
  | 'donnees'
  /**
   * Ne pas s'en mêler.
   *
   * Les stems — plusieurs centaines de mégaoctets, déjà mis en cache par
   * l'OPFS qui sait, lui, les évincer —, les flux d'évènements, la WebSocket
   * de télécommande, et tout ce qui n'est pas une lecture.
   */
  | 'reseau'

/** Chemins d'API dont la dernière réponse mérite d'être gardée. */
const DONNEES = ['/api/songs', '/api/settings', '/api/engine']

/**
 * Chemins d'API qu'il ne faut jamais garder, même sous `DONNEES`.
 *
 * L'ordre compte : `/api/songs/{id}/stems/vocals.opus` commence par
 * `/api/songs`, et le mettre dans un cache HTTP doublerait inutilement les
 * centaines de mégaoctets que l'OPFS gère déjà.
 */
const JAMAIS = [
  '/api/events',
  '/api/remote',
  '/api/preflight',
  '/api/jobs',
  '/api/engine/install',
  '/api/library/export',
  '/api/previews',
]

export function strategieDe(
  url: URL,
  requete: { method: string; mode: string; origin: string },
): Strategie {
  // Une écriture ne se met pas en cache, et un service worker n'a rien à dire
  // sur une requête qui part ailleurs.
  if (requete.method !== 'GET') return 'reseau'
  if (url.origin !== requete.origin) return 'reseau'

  if (requete.mode === 'navigate') return 'navigation'

  const chemin = url.pathname

  if (chemin.includes('/stems/')) return 'reseau'
  if (JAMAIS.some((prefixe) => chemin.startsWith(prefixe))) return 'reseau'
  if (DONNEES.some((prefixe) => chemin === prefixe || chemin.startsWith(`${prefixe}/`))) {
    return 'donnees'
  }
  if (chemin.startsWith('/api/')) return 'reseau'

  if (chemin.startsWith('/assets/')) return 'precache'
  if (/\.(js|css|svg|png|ico|woff2?)$/.test(chemin)) return 'precache'

  return 'reseau'
}
