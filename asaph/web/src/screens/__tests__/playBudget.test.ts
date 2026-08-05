/**
 * Le budget fermé de l'écran JOUER, vérifié par lecture du code source.
 *
 * Le principe P4 dit que la surface de l'écran de scène ne grossit pas. Un
 * principe qu'aucun test ne garde se dilue en trois mois : ces assertions sont
 * la version exécutable de la règle. Elles échoueront le jour où quelqu'un
 * ajoutera une fenêtre modale « juste pour un réglage rapide ».
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Vitest s'exécute depuis `web/` : c'est la seule racine stable ici, car
// `import.meta.url` est réécrit par la transformation des modules.
const RACINE = join(process.cwd(), 'src')
const DOSSIER_JOUER = join(RACINE, 'screens')
const DOSSIER_REGLAGES = join(RACINE, 'screens/prepare/settings')

function fichiersSous(dossier: string): string[] {
  const trouves: string[] = []
  for (const entree of readdirSync(dossier)) {
    const chemin = join(dossier, entree)
    if (statSync(chemin).isDirectory()) {
      trouves.push(...fichiersSous(chemin))
    } else if (/\.tsx?$/.test(entree)) {
      trouves.push(chemin)
    }
  }
  return trouves
}

/** Sources de l'écran JOUER : `PlayScreen.tsx` et tout ce qui vit sous `play/`. */
const SOURCES_JOUER = fichiersSous(join(DOSSIER_JOUER, 'play'))
  .concat(join(DOSSIER_JOUER, 'PlayScreen.tsx'))
  .map((chemin) => ({ chemin, code: readFileSync(chemin, 'utf8') }))

/** Interdits du Lot 3, chacun avec le motif qui le trahit dans le source. */
const INTERDITS: { nom: string; motif: RegExp }[] = [
  { nom: 'menu déroulant', motif: /<select\b/ },
  { nom: 'champ de saisie', motif: /<(input|textarea)\b/ },
  { nom: 'infobulle', motif: /\stitle=|Tooltip/ },
  { nom: 'défilement horizontal', motif: /overflow-x-(auto|scroll)/ },
  { nom: 'fenêtre modale', motif: /\bfixed inset-0\b|role="dialog"|<dialog\b/ },
  // Lot 9 : le panoramique par stem reste dans PRÉPARER (`Mixer/PanKnob.tsx`).
  // Placer une image stéréo est un choix qu'on fait le samedi, l'oreille dans
  // le casque — pas un geste qu'on tente d'un doigt, une guitare à la main,
  // devant l'assemblée. Ce motif interdit qu'il redescende ici.
  { nom: 'panoramique par stem', motif: /PanKnob|setStemPan/ },
]

describe("budget fermé de l'écran JOUER", () => {
  it('trouve bien les sources à contrôler', () => {
    expect(SOURCES_JOUER.length).toBeGreaterThanOrEqual(10)
  })

  for (const { nom, motif } of INTERDITS) {
    it(`n'utilise aucun ${nom}`, () => {
      const coupables = SOURCES_JOUER.filter(({ code }) => motif.test(code)).map(({ chemin }) =>
        chemin.slice(RACINE.length),
      )
      expect(coupables).toEqual([])
    })
  }

  it("n'importe rien de l'écran PRÉPARER", () => {
    const coupables = SOURCES_JOUER.filter(({ code }) => /from '.*prepare\//.test(code))
    expect(coupables.map((c) => c.chemin.slice(RACINE.length))).toEqual([])
  })

  it('donne à chaque cible tactile une taille minimale déclarée', () => {
    // Chaque bouton de JOUER porte `data-testid="play-target"` ; le test de
    // rendu vérifie leurs classes, celui-ci vérifie qu'aucun bouton n'a été
    // ajouté sans ce marqueur — sans quoi la vérification de taille serait
    // silencieusement incomplète.
    for (const { chemin, code } of SOURCES_JOUER.filter((s) => s.chemin.endsWith('.tsx'))) {
      const boutons = code.match(/<button\b/g)?.length ?? 0
      const marques = code.match(/data-testid="(play-target|lock-button|exit-button)"/g)?.length ?? 0
      expect(marques, `${chemin.slice(RACINE.length)} : ${boutons} bouton(s), ${marques} marqué(s)`).toBe(
        boutons,
      )
    }
  })
})

describe('éclatement du panneau de réglages', () => {
  it("SettingsModal.tsx n'existe plus", () => {
    const composants = fichiersSous(join(RACINE, 'components'))
    expect(composants.filter((c) => c.includes('SettingsModal'))).toEqual([])
  })

  it('aucun fichier de settings/ ne dépasse 200 lignes', () => {
    const trop = fichiersSous(DOSSIER_REGLAGES)
      .map((chemin) => ({ chemin, lignes: readFileSync(chemin, 'utf8').split('\n').length }))
      .filter(({ lignes }) => lignes > 200)
    expect(trop).toEqual([])
  })
})

describe('le panoramique par stem', () => {
  // L'interdit ci-dessus dit où il ne doit pas être. Celui-ci dit où il doit
  // rester : sans lui, supprimer purement et simplement `PanKnob` ferait passer
  // les deux tests, en ayant retiré une fonctionnalité au lieu de la déplacer.
  it('reste disponible dans PRÉPARER', () => {
    const preparer = fichiersSous(join(DOSSIER_JOUER, 'prepare'))
    expect(preparer.some((c) => c.endsWith('Mixer/PanKnob.tsx'))).toBe(true)

    const utilisateurs = preparer.filter((chemin) =>
      /<PanKnob\b/.test(readFileSync(chemin, 'utf8')),
    )
    expect(utilisateurs.length).toBeGreaterThan(0)
  })
})
