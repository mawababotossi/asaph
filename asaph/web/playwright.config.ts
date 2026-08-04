/**
 * Tests d'interface de l'écran JOUER.
 *
 * Séparés de vitest : ce qu'ils mesurent — la taille réelle des cibles tactiles
 * et l'absence de défilement horizontal — n'existe pas dans jsdom, qui ne
 * calcule aucune mise en page. Il faut un vrai moteur de rendu.
 *
 * `npm run test:ui` construit le front puis le sert : on mesure ce qui sera
 * livré, pas ce que le serveur de développement fabrique.
 */

import { defineConfig, devices } from '@playwright/test'

/**
 * Sur un poste où les navigateurs de Playwright ne sont pas installés, on
 * pointe le Chrome du système : `ASAPH_CHROME=/usr/bin/google-chrome npm run test:ui`.
 */
const executablePath = process.env.ASAPH_CHROME

export default defineConfig({
  testDir: './tests/ui',
  timeout: 60_000,
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    ...devices['Desktop Chrome'],
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      // Le chargement d'un chant démarre l'AudioContext sans qu'on ait à
      // simuler un geste utilisateur.
      args: ['--autoplay-policy=no-user-gesture-required'],
    },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
