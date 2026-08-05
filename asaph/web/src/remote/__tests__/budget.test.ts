/**
 * Le budget de la page `/remote`, gardé à la source.
 *
 * Le critère du Lot 7 est une taille : moins de 60 ko compressés, sur un
 * Android de 2019. Mesurer le bundle demanderait de compiler à chaque test ; ce
 * qui le détermine, en revanche, se lit dans les imports. Un seul `import
 * React` ou un seul accès au store ferait basculer la page de cinq kilo-octets
 * à deux cents, et c'est ce que ces assertions attrapent — le jour où quelqu'un
 * voudra « juste réutiliser un petit composant ».
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RACINE = join(process.cwd(), 'src')
const DOSSIER = join(RACINE, 'remote')

function fichiersSous(dossier: string): string[] {
  const trouves: string[] = []
  for (const entree of readdirSync(dossier)) {
    const chemin = join(dossier, entree)
    if (statSync(chemin).isDirectory()) {
      if (entree === '__tests__') continue
      trouves.push(...fichiersSous(chemin))
    } else if (/\.tsx?$/.test(entree)) {
      trouves.push(chemin)
    }
  }
  return trouves
}

const SOURCES = fichiersSous(DOSSIER).map((chemin) => ({
  chemin: chemin.slice(RACINE.length),
  code: readFileSync(chemin, 'utf8'),
}))

/** Ce qu'une page de quatre boutons n'a pas le droit d'embarquer. */
const INTERDITS: { nom: string; motif: RegExp }[] = [
  { nom: 'React', motif: /from ['"]react/ },
  { nom: 'Tone.js', motif: /from ['"]tone['"]/ },
  { nom: 'Zustand', motif: /from ['"]zustand['"]/ },
  { nom: 'le store', motif: /from ['"].*store\// },
  { nom: 'un écran de l’application', motif: /from ['"].*screens\// },
  { nom: 'le client d’API', motif: /from ['"].*api\/client['"]/ },
  { nom: 'Tailwind', motif: /index\.css/ },
]

describe('budget de la télécommande', () => {
  it('trouve bien les sources à contrôler', () => {
    expect(SOURCES.length).toBeGreaterThanOrEqual(2)
  })

  for (const { nom, motif } of INTERDITS) {
    it(`n'embarque pas ${nom}`, () => {
      const coupables = SOURCES.filter(({ code }) => motif.test(code)).map((s) => s.chemin)
      expect(coupables).toEqual([])
    })
  }

  it("ne dépend de l'application que par le protocole", () => {
    // `audio/RemoteLink` et `audio/telecommande` sont partagés à dessein : c'est
    // ce qui garantit que les deux bouts du fil parlent la même langue. Tout
    // autre emprunt à `src/` serait une porte ouverte.
    const externes = SOURCES.flatMap(({ chemin, code }) =>
      [...code.matchAll(/from ['"](\.\.\/[^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((cible) => !/^\.\.\/audio\/(RemoteLink|telecommande)$/.test(cible))
        .map((cible) => `${chemin} → ${cible}`),
    )

    expect(externes).toEqual([])
  })
})
