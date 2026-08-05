/// <reference lib="webworker" />
/**
 * Le service worker : garder l'application jouable serveur arrêté.
 *
 * Il ne met **pas** les stems en cache — c'est le travail de l'OPFS, qui sait
 * compter des centaines de mégaoctets et évincer les chants les plus anciens.
 * Ce qu'il garde tient en quelques centaines de kilo-octets : le bundle,
 * `index.html`, et la dernière réponse connue de la bibliothèque et des
 * réglages. C'est exactement ce qu'il faut pour qu'un rechargement de page en
 * plein culte, backend arrêté, retrouve une application fonctionnelle plutôt
 * qu'une page d'erreur.
 *
 * La liste des fichiers à précacher et le nom du cache sont injectés à la
 * compilation par le greffon `serviceWorker()` de `vite.config.ts` : ils
 * dépendent des noms hachés produits par le build, que ce fichier ne peut pas
 * connaître.
 *
 * Toute la règle de décision vit dans `strategie.ts`, qui est pure et testée.
 * Ici il ne reste que la plomberie du cache.
 */

import { strategieDe } from './strategie'

declare const self: ServiceWorkerGlobalScope

/** Remplacés à la compilation. Les valeurs littérales ne servent qu'au typage. */
const PRECACHE: string[] = ['__ASAPH_PRECACHE__']
const CACHE = '__ASAPH_CACHE__'

self.addEventListener('install', (evenement) => {
  evenement.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      // Un `addAll` échoue en bloc si un seul fichier manque, et laisserait le
      // service worker jamais installé. On préfère un précache partiel : ce
      // qui manque sera simplement demandé au réseau.
      await Promise.all(
        PRECACHE.map((chemin) => cache.add(chemin).catch(() => undefined)),
      )
      // Prendre la main tout de suite : attendre la fermeture de tous les
      // onglets pour activer une version corrigée n'a pas de sens sur une
      // application qu'on laisse ouverte tout le dimanche matin.
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (evenement) => {
  evenement.waitUntil(
    (async () => {
      const noms = await caches.keys()
      await Promise.all(
        noms.filter((nom) => nom.startsWith('asaph-') && nom !== CACHE).map((nom) => caches.delete(nom)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (evenement) => {
  const requete = evenement.request
  const url = new URL(requete.url)
  const strategie = strategieDe(url, {
    method: requete.method,
    mode: requete.mode,
    origin: self.location.origin,
  })

  if (strategie === 'reseau') return

  if (strategie === 'precache') {
    evenement.respondWith(cacheDAbord(requete))
    return
  }

  evenement.respondWith(reseauDAbord(requete, strategie === 'navigation'))
})

/**
 * Cache d'abord. Les noms hachés garantissent qu'une entrée trouvée est exacte.
 */
async function cacheDAbord(requete: Request): Promise<Response> {
  const trouve = await caches.match(requete)
  if (trouve) return trouve

  const reponse = await fetch(requete)
  if (reponse.ok) {
    const cache = await caches.open(CACHE)
    await cache.put(requete, reponse.clone())
  }
  return reponse
}

/**
 * Réseau d'abord, cache en repli.
 *
 * `navigation` change une seule chose : à défaut d'entrée pour l'URL demandée,
 * on sert `index.html`. C'est ce qui fait qu'un rechargement sur `/play`
 * retrouve l'application — le routage se fait côté client, il n'existe pas de
 * document propre à cette adresse.
 */
async function reseauDAbord(requete: Request, navigation: boolean): Promise<Response> {
  try {
    const reponse = await fetch(requete)
    if (reponse.ok) {
      const cache = await caches.open(CACHE)
      await cache.put(requete, reponse.clone())
    }
    return reponse
  } catch (erreur) {
    const trouve = (await caches.match(requete)) ?? (navigation ? await caches.match('/index.html') : undefined)
    if (trouve) return trouve
    throw erreur
  }
}
