/**
 * Mesures réelles de l'écran JOUER, dans un vrai navigateur.
 *
 * Deux critères du Lot 3 ne sont vérifiables qu'ici : toute cible tactile
 * mesure au moins 64 × 64 px, et l'écran ne défile jamais horizontalement.
 * L'API est simulée par interception réseau — ce test parle d'interface, pas de
 * backend — et les stems sont un fichier Opus silencieux : Tone.js le décode
 * comme n'importe quel autre, et personne n'a besoin d'entendre quoi que ce soit.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const SILENCE = readFileSync(fileURLToPath(new URL('./fixtures/silence.ogg', import.meta.url)))

const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']

const CHANT = {
  id: 'test-song',
  title: 'Amazing Grace',
  artist: 'John Newton',
  bpm: 72,
  key: 'G',
  duration: 20,
  stems: STEMS,
  sections: [
    { id: 'intro', label: 'Intro', start: 0, end: 4, type: 'intro', color: '#4a9eff' },
    { id: 'verse1', label: 'Couplet 1', start: 4, end: 9, type: 'verse', color: '#22c55e' },
    { id: 'chorus1', label: 'Refrain', start: 9, end: 15, type: 'chorus', color: '#f59e0b' },
    { id: 'outro', label: 'Final', start: 15, end: 20, type: 'outro', color: '#a855f7' },
  ],
  cues: [],
  fade_in: 0,
  fade_out: 0,
  mixer_state: null,
  status: 'ready',
  created_at: '2026-08-04T10:00:00Z',
}

const AUTRE_CHANT = { ...CHANT, id: 'test-song-2', title: 'How Great Thou Art' }

async function simulerApi(page: Page): Promise<void> {
  const json = (body: unknown) => ({ contentType: 'application/json', body: JSON.stringify(body) })

  await page.route('**/api/songs', (route) => route.fulfill(json([CHANT, AUTRE_CHANT])))
  await page.route('**/api/settings', (route) => route.fulfill(json({})))
  await page.route('**/api/settings/**', (route) => route.fulfill(json([])))
  await page.route('**/api/engine', (route) =>
    route.fulfill(
      json({
        separation: true,
        separation_location: 'inprocess',
        missing_modules: [],
        engine_dir: '/tmp',
        ffmpeg: true,
        installing: false,
        can_install: true,
      }),
    ),
  )
  await page.route('**/api/songs/*/stems/*', (route) =>
    route.fulfill({ contentType: 'audio/ogg', body: SILENCE }),
  )
  await page.route('**/api/songs/*/mixer', (route) => route.fulfill(json({ ok: true })))
  await page.route('**/api/songs/*/peaks', (route) => route.fulfill({ status: 404, body: '{}' }))
}

/** Ouvre l'app, lance le culte, attend que la grille des sections soit là. */
async function ouvrirEcranDeScene(page: Page): Promise<void> {
  await simulerApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'LANCER LE CULTE' }).click()
  await expect(page.getByTestId('section-grid')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Intro' })).toBeVisible()
}

test.describe("écran JOUER", () => {
  test('toutes les cibles tactiles mesurent au moins 64 × 64 px', async ({ page }) => {
    await ouvrirEcranDeScene(page)

    const cibles = page.locator('[data-testid="play-target"], [data-testid="lock-button"], [data-testid="exit-button"]')
    const total = await cibles.count()
    expect(total).toBeGreaterThanOrEqual(18)

    const trop_petites: string[] = []
    for (let i = 0; i < total; i++) {
      const cible = cibles.nth(i)
      const boite = await cible.boundingBox()
      const nom = (await cible.getAttribute('aria-label')) ?? (await cible.innerText())
      if (!boite || boite.width < 64 || boite.height < 64) {
        trop_petites.push(`${nom} → ${boite ? `${boite.width}×${boite.height}` : 'invisible'}`)
      }
    }
    expect(trop_petites).toEqual([])
  })

  test('ne défile jamais horizontalement', async ({ page }) => {
    await ouvrirEcranDeScene(page)

    // Une tablette posée en portrait est le pire cas réaliste ; le 1024 large
    // est celui d'un vieux portable d'église.
    for (const viewport of [
      { width: 1024, height: 768 },
      { width: 800, height: 1280 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(viewport)
      const deborde = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      )
      expect(deborde, `débordement à ${viewport.width}×${viewport.height}`).toBe(false)
    }
  })

  test('deux clics suffisent pour lancer le premier chant', async ({ page }) => {
    await simulerApi(page)
    await page.goto('/')

    // Premier clic.
    await page.getByRole('button', { name: 'LANCER LE CULTE' }).click()
    await expect(page.getByTestId('section-grid')).toBeVisible({ timeout: 30_000 })
    expect(new URL(page.url()).pathname).toBe('/play')

    // Second clic — sauf si la lecture automatique a déjà pris la main, auquel
    // cas un seul aura suffi. Le critère est « au plus deux ».
    const pause = page.getByRole('button', { name: 'Pause', exact: true })
    let clics = 1
    try {
      await expect(pause).toBeVisible({ timeout: 8_000 })
    } catch {
      await page.getByRole('button', { name: 'Lecture', exact: true }).click()
      clics = 2
      await expect(pause).toBeVisible()
    }

    expect(clics).toBeLessThanOrEqual(2)
    await expect(page.locator('[aria-current="true"]')).toBeVisible()
  })

  test('le verrouillage demande un appui long et bloque la sortie', async ({ page }) => {
    await ouvrirEcranDeScene(page)

    const verrou = page.getByTestId('lock-button')
    const sortie = page.getByTestId('exit-button')

    // Un appui court ne verrouille pas.
    await verrou.click()
    await expect(verrou).toHaveAttribute('aria-pressed', 'false')

    const boite = (await verrou.boundingBox())!
    await page.mouse.move(boite.x + boite.width / 2, boite.y + boite.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(2400)
    await page.mouse.up()

    await expect(verrou).toHaveAttribute('aria-pressed', 'true')
    await expect(sortie).toBeDisabled()

    await sortie.click({ force: true })
    expect(new URL(page.url()).pathname).toBe('/play')
  })
})
