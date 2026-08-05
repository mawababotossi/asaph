/**
 * Branchement du service worker, et les trois raisons de ne pas le brancher.
 *
 * 1. **En développement**, il servirait un bundle mis en cache pendant qu'on
 *    en compile un autre — la plus mauvaise façon de perdre une demi-journée.
 * 2. **Sans `navigator.serviceWorker`**, c'est-à-dire hors contexte sécurisé.
 *    Asaph tourne sur `http://localhost`, que les navigateurs considèrent
 *    comme sûr ; mais un poste qui y accède par l'adresse réseau de la machine
 *    n'aura pas de service worker, et ce n'est pas grave.
 * 3. **Sans support des workers en module.** Le worker est compilé par Vite,
 *    donc en module ES ; les navigateurs antérieurs à 2023 le refusent.
 *
 * Dans les trois cas l'application fonctionne à l'identique : le service
 * worker ne fait que rendre un *rechargement de page* survivable. Ce qui rend
 * la lecture indépendante du réseau, c'est le cache OPFS du Lot 4, et il n'a
 * besoin de rien de tout ceci.
 */

export function enregistrerLeServiceWorker(): void {
  if (!import.meta.env.PROD) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  // Après le chargement : l'enregistrement déclenche le précache de tout le
  // bundle, et le faire pendant le démarrage retarderait le premier affichage
  // pour un bénéfice qui ne servira qu'au prochain lancement.
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { type: 'module' }).catch(() => {
      // Un enregistrement refusé n'a aucune conséquence visible. Le signaler
      // à l'utilisateur reviendrait à l'inquiéter pour une optimisation.
    })
  })
}
