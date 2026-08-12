/**
 * Les calculs de paroles de l'écran de scène, pris à part de React.
 *
 * Deux d'entre eux méritent d'être gardés par un test. Le filtrage des lignes
 * vides, parce que le rang de la ligne courante indexe la liste filtrée : les
 * refaire diverger décalerait le surlignage sans rien casser d'autre. Et le
 * choix de la ligne courante, parce que « la dernière dont l'instant est passé »
 * et « la plus proche » donnent des réponses différentes entre deux lignes.
 */

import { describe, expect, it } from 'vitest'

import { blocDeSection } from '../../../store/songDataSlice'
import type { LyricBlock, LyricLine } from '../../../types'
import { lignesUtiles, rangDeLigne } from '../useLyrics'

function ligne(text: string, at: number | null = null): LyricLine {
  return { text, chords: null, at }
}

function bloc(patch: Partial<LyricBlock> = {}): LyricBlock {
  return {
    id: 'b1',
    label: 'Refrain',
    lines: [ligne('Une ligne')],
    section_ids: [],
    suppose: false,
    ...patch,
  }
}

describe('lignesUtiles', () => {
  it('retire les lignes vides et celles qui n’ont que des espaces', () => {
    const lignes = [ligne('Un'), ligne(''), ligne('   '), ligne('Deux')]
    expect(lignesUtiles(lignes).map((l) => l.text)).toEqual(['Un', 'Deux'])
  })

  it('ne touche pas à un bloc déjà propre', () => {
    const lignes = [ligne('Un'), ligne('Deux')]
    expect(lignesUtiles(lignes)).toHaveLength(2)
  })
})

describe('rangDeLigne', () => {
  it('retient la dernière ligne dont l’instant est passé', () => {
    // Entre deux lignes, c'est celle qu'on chante qui reste éclairée — pas la
    // suivante, qui n'a pas encore commencé.
    const lignes = [ligne('Un', 0), ligne('Deux', 10), ligne('Trois', 20)]
    expect(rangDeLigne(lignes, 12)).toBe(1)
  })

  it('rend -1 avant la première ligne', () => {
    expect(rangDeLigne([ligne('Un', 5)], 2)).toBe(-1)
  })

  it('rend -1 quand rien n’est horodaté', () => {
    // Le cas d'un texte simplement collé : pas de surlignage, et c'est tout ce
    // que ça coûte. La navigation, elle, se fait par sections.
    expect(rangDeLigne([ligne('Un'), ligne('Deux')], 42)).toBe(-1)
  })

  it('ignore les lignes sans horodatage au milieu d’un bloc horodaté', () => {
    const lignes = [ligne('Un', 0), ligne('Deux'), ligne('Trois', 20)]
    expect(rangDeLigne(lignes, 25)).toBe(2)
  })

  it('reste stable sur un bloc vide', () => {
    expect(rangDeLigne([], 10)).toBe(-1)
  })
})

describe('blocDeSection', () => {
  it('trouve le bloc rattaché à une section', () => {
    const lyrics = [bloc({ id: 'b1', section_ids: ['s1'] }), bloc({ id: 'b2', section_ids: ['s2'] })]
    expect(blocDeSection(lyrics, 's2')?.id).toBe('b2')
  })

  it('sert le même bloc à toutes les sections qui le chantent', () => {
    // Le refrain n'est écrit qu'une fois : c'est la raison d'être du modèle.
    const lyrics = [bloc({ id: 'refrain', section_ids: ['s1', 's3'] })]
    expect(blocDeSection(lyrics, 's1')?.id).toBe('refrain')
    expect(blocDeSection(lyrics, 's3')?.id).toBe('refrain')
  })

  it('rend null pour une section sans bloc', () => {
    expect(blocDeSection([bloc({ section_ids: ['s1'] })], 's9')).toBeNull()
  })

  it('rend null sans section courante', () => {
    expect(blocDeSection([bloc({ section_ids: ['s1'] })], null)).toBeNull()
  })

  it('rend null quand le rattachement pointe vers une section disparue', () => {
    // Après `sections/redetect` : le texte survit, le lien est orphelin. Mieux
    // vaut ne rien afficher qu'afficher le mauvais couplet.
    expect(blocDeSection([bloc({ section_ids: ['ancienne'] })], 'neuve')).toBeNull()
  })
})
