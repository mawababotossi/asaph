import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Tone.js est redirigé vers le mock pour TOUS les tests. L'aliasing est
      // préféré à `vi.mock('tone')` : pas de hoisting à surveiller, et aucun
      // risque qu'un module importe la vraie lib par un chemin détourné.
      tone: fileURLToPath(new URL('./src/test/mocks/tone.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Les tests du store manipulent des singletons de module (Tone.Transport
    // simulé, registre d'instances). Un fichier par worker évite tout partage.
    isolate: true,
    coverage: {
      provider: 'v8',
      include: ['src/store/**', 'src/audio/**', 'src/utils/**'],
      reporter: ['text', 'html'],
    },
  },
})
