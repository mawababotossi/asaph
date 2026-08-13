/**
 * « Quelle est la suite ? » — répondu une seule fois.
 *
 * Trois consommateurs posent la question : les boutons de l'écran JOUER, les
 * raccourcis clavier, et depuis le Lot 7 le téléphone et la pédale MIDI. Les
 * hooks de `screens/navigation.ts` la posaient pour les deux premiers ;
 * le troisième ne vit pas dans un composant et ne peut pas appeler de hook.
 *
 * D'où ces fonctions pures, sans React ni store : les hooks les enveloppent, le
 * relais de télécommande les appelle directement, et « le chant suivant » veut
 * dire la même chose partout.
 *
 * Le programme de culte s'y branche par le même endroit. Quand il y en a un
 * d'actif, « la suite » ne se lit plus dans la bibliothèque ni dans l'ordre du
 * disque, mais dans le déroulé : c'est le seul changement, et il se fait ici —
 * ce qui suffit à ce que l'écran de scène, les raccourcis, le téléphone et la
 * pédale suivent tous le programme sans une ligne chacun.
 */

import type { Programme, ProgrammeStep, Song, SongSection } from '../types'

/** Index de la section active, ou -1 si aucune. */
export function indexSection(
  sections: SongSection[],
  activeSectionId: string | null,
): number {
  return sections.findIndex((s) => s.id === activeSectionId)
}

/** La section d'à côté, dans le sens demandé. `null` au bout. */
export function sectionVoisine(
  sections: SongSection[],
  activeSectionId: string | null,
  pas: 1 | -1,
): SongSection | null {
  const index = indexSection(sections, activeSectionId)
  if (index < 0) return null
  const vise = index + pas
  return vise >= 0 && vise < sections.length ? sections[vise] : null
}

/**
 * Les chants qu'on peut réellement lancer.
 *
 * Un chant en cours de séparation figure dans la bibliothèque mais n'a pas de
 * stems : le sauter est la seule conduite qui ne casse pas un enchaînement.
 */
export function chantsJouables(songs: Song[]): Song[] {
  return songs.filter((s) => s.status === 'ready')
}

/** Le chant d'à côté dans le setlist jouable. `null` au bout. */
export function chantVoisin(
  songs: Song[],
  currentSongId: string | null,
  pas: 1 | -1,
): Song | null {
  const setlist = chantsJouables(songs)
  const index = setlist.findIndex((s) => s.id === currentSongId)
  if (index < 0) return null
  const vise = index + pas
  return vise >= 0 && vise < setlist.length ? setlist[vise] : null
}

// ---------------------------------------------------------------------------
// Programme de culte
// ---------------------------------------------------------------------------

/** Une étape rattachée à ce qu'elle désigne. Chant ou section `null` = orpheline. */
export interface EtapeResolue {
  etape: ProgrammeStep
  song: Song | null
  section: SongSection | null
}

/** Une étape dont le chant et la section existent toujours. */
export interface EtapeJouable {
  etape: ProgrammeStep
  song: Song
  section: SongSection
}

/**
 * Étapes consécutives du même chant.
 *
 * C'est l'unité de « chant précédent / suivant » en scène. Consécutives, et non
 * regroupées par chant : un chant repris en fin de culte forme un second bloc,
 * et le fondre dans le premier ferait remonter la reprise au début du déroulé.
 */
export interface BlocProgramme {
  song: Song
  etapes: EtapeJouable[]
}

/** Le programme actif de la liste, s'il y en a un. */
export function programmeActif(
  programmes: Programme[],
  programmeActifId: string | null,
): Programme | null {
  if (!programmeActifId) return null
  return programmes.find((p) => p.id === programmeActifId) ?? null
}

/**
 * Rattache chaque étape à son chant et à sa section.
 *
 * Ce qui ne se retrouve pas rend `null` plutôt que de disparaître :
 * `sections/redetect` régénère tous les identifiants, et l'écran de
 * programmation doit pouvoir dire « cette étape ne désigne plus rien » au lieu
 * d'escamoter une ligne que personne n'a retirée.
 */
export function resoudreEtapes(steps: ProgrammeStep[], songs: Song[]): EtapeResolue[] {
  return steps.map((etape) => {
    const song = songs.find((s) => s.id === etape.song_id) ?? null
    const section = song?.sections.find((s) => s.id === etape.section_id) ?? null
    return { etape, song, section }
  })
}

/**
 * Les étapes réellement jouables, dans l'ordre du programme.
 *
 * Une étape orpheline est sautée, et un chant qui n'est pas prêt — séparation
 * en cours, import en erreur — l'est aussi : c'est la seule conduite qui ne
 * casse pas un enchaînement, comme pour `chantsJouables`.
 */
export function etapesJouables(steps: ProgrammeStep[], songs: Song[]): EtapeJouable[] {
  const resolues: EtapeJouable[] = []
  for (const { etape, song, section } of resoudreEtapes(steps, songs)) {
    if (!song || !section || song.status !== 'ready') continue
    resolues.push({ etape, song, section })
  }
  return resolues
}

/** Le découpage en blocs d'une suite d'étapes déjà résolues. */
export function blocsDesEtapes(etapes: EtapeJouable[]): BlocProgramme[] {
  const blocs: BlocProgramme[] = []
  for (const jouable of etapes) {
    const dernier = blocs[blocs.length - 1]
    if (dernier && dernier.song.id === jouable.song.id) dernier.etapes.push(jouable)
    else blocs.push({ song: jouable.song, etapes: [jouable] })
  }
  return blocs
}

/** Le déroulé découpé en blocs de chant. */
export function blocsDuProgramme(steps: ProgrammeStep[], songs: Song[]): BlocProgramme[] {
  return blocsDesEtapes(etapesJouables(steps, songs))
}

/** Le rang du bloc qui contient cette étape, ou -1. */
export function indexBloc(blocs: BlocProgramme[], etapeId: string | null): number {
  if (!etapeId) return -1
  return blocs.findIndex((bloc) => bloc.etapes.some((e) => e.etape.id === etapeId))
}

/** Ce que le programme dit d'une section du chant ouvert. */
export interface RangsSection {
  /** Rangs de la section dans le déroulé, à partir de 1. Plusieurs si elle revient. */
  rangs: number[]
  /** Au moins un de ces passages tourne jusqu'à ce qu'on coupe la boucle. */
  loop: boolean
}

/**
 * Ce que le programme dit de chaque section d'un chant, section par section.
 *
 * Les rangs se comptent sur le déroulé **entier**, orphelines comprises, parce
 * que c'est la numérotation qu'on lit dans l'onglet PROG : « étape 5 » doit
 * désigner la même chose sur la timeline et dans le déroulé, sinon les deux
 * écrans se contredisent.
 *
 * Une section absente de la table n'est pas programmée — c'est ainsi que la
 * timeline sait qui estomper.
 */
export function rangsParSection(
  steps: ProgrammeStep[],
  songs: Song[],
  songId: string | null,
): Map<string, RangsSection> {
  const table = new Map<string, RangsSection>()
  if (!songId) return table

  resoudreEtapes(steps, songs).forEach(({ etape, song, section }, rang) => {
    if (!song || !section || song.id !== songId) return
    const deja = table.get(section.id)
    if (deja) {
      deja.rangs.push(rang + 1)
      deja.loop ||= etape.loop
    } else {
      table.set(section.id, { rangs: [rang + 1], loop: etape.loop })
    }
  })

  return table
}

/**
 * Les étapes qu'une main peut encore demander, déroulé verrouillé.
 *
 * Verrouiller ne veut rien dire s'il reste possible de sauter à l'étape sept
 * depuis la deuxième : le culte préparé cesse d'être un ordre pour redevenir
 * une suggestion. Ce qui reste ouvert est donc le voisinage immédiat, et lui
 * seul — l'étape suivante, qui *est* le déroulé ; la précédente, parce qu'une
 * entrée ratée se rattrape et qu'aucun ordre ne survit à l'impossibilité de se
 * reprendre.
 *
 * S'y ajoute la première étape des blocs voisins : « chant précédent » et
 * « chant suivant » restent des déplacements *dans* l'ordre écrit, et les
 * refuser priverait la scène du seul geste qui abrège un chant qu'on sent
 * fini. On saute la fin d'un chant, jamais un chant entier.
 *
 * Rien n'a encore commencé — aucune étape courante — et seule la première du
 * déroulé s'ouvre : le culte commence par où il a été écrit qu'il commencerait.
 */
export function etapesAtteignables(
  etapes: EtapeJouable[],
  etapeCouranteId: string | null,
): EtapeJouable[] {
  const index = etapes.findIndex((e) => e.etape.id === etapeCouranteId)
  if (index < 0) return etapes.slice(0, 1)

  const blocs = blocsDesEtapes(etapes)
  const rang = indexBloc(blocs, etapeCouranteId)
  const ouvertes = [
    etapes[index - 1],
    etapes[index],
    etapes[index + 1],
    blocs[rang - 1]?.etapes[0],
    blocs[rang + 1]?.etapes[0],
  ].filter((e): e is EtapeJouable => e !== undefined)

  // Deux chemins mènent parfois à la même étape — la suivante est aussi la
  // première du bloc d'après quand on tient la dernière du sien.
  return [...new Map(ouvertes.map((e) => [e.etape.id, e])).values()]
}

/** L'étape d'à côté dans le déroulé, tous chants confondus. `null` au bout. */
export function etapeVoisine(
  etapes: EtapeJouable[],
  etapeId: string | null,
  pas: 1 | -1,
): EtapeJouable | null {
  const index = etapes.findIndex((e) => e.etape.id === etapeId)
  if (index < 0) return null
  const vise = index + pas
  return vise >= 0 && vise < etapes.length ? etapes[vise] : null
}
