import path from "path"
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * `/remote` sans extension, en développement comme en production.
 *
 * En production c'est le serveur FastAPI qui sert `remote.html` sur cette
 * route. Vite, lui, ne connaît que le nom de fichier : sans cette réécriture,
 * l'URL du QR code marcherait une fois compilée et pas pendant qu'on la met au
 * point — la meilleure façon de découvrir un problème le dimanche.
 */
function routeTelecommande(): Plugin {
  return {
    name: 'asaph-route-telecommande',
    configureServer(serveur) {
      serveur.middlewares.use((requete, _reponse, suite) => {
        const chemin = requete.url?.split('?')[0]
        if (chemin === '/remote' || chemin === '/remote/') {
          requete.url = '/remote.html' + (requete.url?.slice(chemin.length) ?? '')
        }
        suite()
      })
    },
  }
}

/**
 * Injecte dans le service worker la liste des fichiers à précacher.
 *
 * Le service worker ne peut pas la connaître : les noms sont hachés par le
 * build, et changent à chaque compilation. Le greffon les récupère dans le
 * bundle final et remplace deux marqueurs dans le module déjà compilé.
 *
 * Le nom du cache dérive du contenu de cette liste. C'est ce qui fait qu'une
 * nouvelle version évince l'ancienne : deux builds identiques partagent leur
 * cache, deux builds différents non.
 *
 * Écrit à la main plutôt que confié à `vite-plugin-pwa` : ce dernier apporte
 * Workbox et une dizaine de dépendances transitives pour un fichier qui tient
 * en cent lignes et dont toute la logique de décision est déjà testée dans
 * `src/sw/strategie.ts`.
 */
function serviceWorker(): Plugin {
  return {
    name: 'asaph-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const aPrecacher = Object.keys(bundle)
        .filter((nom) => /\.(js|css)$/.test(nom) && !nom.startsWith('sw'))
        .map((nom) => `/${nom}`)
        .concat('/index.html', '/')
        .sort()

      const cache = `asaph-${empreinte(aPrecacher.join('|'))}`

      for (const [nom, sortie] of Object.entries(bundle)) {
        if (sortie.type !== 'chunk' || sortie.name !== 'sw') continue
        // Les guillemets acceptés incluent l'accent grave : le minifieur
        // réécrit volontiers les chaînes en gabarits, et une substitution qui
        // n'attendrait que `'` ou `"` échouerait silencieusement en production
        // — c'est-à-dire là où le service worker sert.
        sortie.code = sortie.code
          .replace(/\[\s*["'`]__ASAPH_PRECACHE__["'`]\s*\]/, JSON.stringify(aPrecacher))
          .replace(/["'`]__ASAPH_CACHE__["'`]/, JSON.stringify(cache))
        if (sortie.code.includes('__ASAPH_PRECACHE__')) {
          this.error(
            `Marqueur de précache non substitué dans ${nom} : le service worker servirait une liste vide.`,
          )
        }
      }
    },
  }
}

/** Hachage court et stable (FNV-1a). Sert uniquement à nommer le cache. */
function empreinte(texte: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < texte.length; i += 1) {
    h ^= texte.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), routeTelecommande(), serviceWorker()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      // Trois points d'entrée. La télécommande n'embarque ni React, ni Tone,
      // ni Tailwind : c'est ce qui la fait tenir sous les 60 ko du critère.
      // Le service worker, lui, doit sortir à la racine sous un nom stable —
      // sa portée est celle de son emplacement, et `/assets/sw-abc123.js`
      // n'aurait autorité que sur `/assets/`.
      input: {
        main: path.resolve(__dirname, 'index.html'),
        remote: path.resolve(__dirname, 'remote.html'),
        sw: path.resolve(__dirname, 'src/sw/sw.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js',
      },
    },
  },
  server: {
    proxy: {
      // Le relais de télécommande est une WebSocket, et doit être déclaré avant
      // la règle générale : sans `ws: true`, le mandataire de développement la
      // traiterait comme une requête HTTP ordinaire.
      '/api/remote/ws': {
        target: 'ws://127.0.0.1:8000',
        ws: true,
      },
      '/api': 'http://127.0.0.1:8000',
    }
  }
})
