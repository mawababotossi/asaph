/**
 * Déplacements dans un chant et dans le culte : de section en section, et de
 * chant en chant.
 *
 * Regroupés ici parce que plusieurs consommateurs les partagent — les boutons
 * de l'écran de scène, ses raccourcis clavier, son en-tête, et le nav de
 * l'écran de préparation — et qu'une deuxième implémentation de « quel est le
 * chant suivant ? » finirait par diverger. D'où leur place à la racine des
 * écrans plutôt que dans `play/` : les deux écrans les possèdent également.
 *
 * Depuis le Lot 7 le calcul lui-même vit dans `store/navigation.ts` : la
 * télécommande et la pédale MIDI posent la même question hors de tout
 * composant, donc hors de tout hook. Ce fichier n'est plus que l'habillage
 * React de fonctions pures — ce qui est exactement ce qu'on voulait éviter de
 * dupliquer.
 *
 * Un programme de culte ne change rien à cette structure : il change seulement
 * *de quoi* la suite est faite. Les pastilles deviennent des étapes, les chants
 * deviennent des blocs, et tout ce qui s'appuie sur ces hooks suit.
 */

import { usePlayerStore } from '../store/playerStore'
import {
  blocsDuProgramme,
  chantsJouables,
  chantVoisin,
  etapesAtteignables,
  etapesJouables,
  indexBloc,
  indexSection,
  programmeActif,
  rangsParSection,
  sectionVoisine,
  type RangsSection,
} from '../store/navigation'
import type { Song, SongSection } from '../types'

/**
 * Une cible de la grille de l'écran JOUER.
 *
 * Sans programme, c'est une section du chant. Avec, c'est une étape : elle
 * porte la même section, mais peut revenir plus loin dans le déroulé, et c'est
 * elle — pas la section — qui a une identité. La grille ne connaît que ce type,
 * et n'a donc pas à savoir dans lequel des deux mondes elle se trouve.
 */
export interface Pastille {
  id: string
  /** L'étape du programme, quand il y en a une. */
  etapeId: string | null
  section: SongSection
  /** L'étape tourne jusqu'à ce qu'on coupe la boucle. */
  loop: boolean
  /**
   * On peut la demander maintenant.
   *
   * Toujours vrai hors programme et verrou ouvert. Déroulé verrouillé, seul le
   * voisinage immédiat de l'étape courante le reste : une pastille qu'on ne
   * peut pas atteindre s'éteint au lieu de refuser le doigt en silence.
   */
  atteignable: boolean
}

// ---------------------------------------------------------------------------
// Le verrou, vu des composants
// ---------------------------------------------------------------------------

/** Ce qu'un clic sur une section du chant ouvert peut encore faire. */
export type GesteSection = 'jouer' | 'selectionner' | 'inerte'

export interface SectionsDuChant {
  /** Ce que le programme dit de chaque section du chant ouvert. */
  rangs: Map<string, RangsSection>
  /**
   * Le chant ouvert est tenu par un déroulé verrouillé : plus aucune position
   * ne se pique à la main, ni sur la forme d'onde ni sur le ruban d'accords.
   */
  fige: boolean
  /** Ce qu'un clic peut faire sur cette section-ci. */
  geste: (sectionId: string) => GesteSection
  /** Fait ce que le clic peut faire : le saut, la simple sélection, ou rien. */
  toucher: (sectionId: string) => void
}

/**
 * Le verrou traduit en gestes, pour les trois surfaces qui montrent les
 * sections du chant ouvert : la timeline, les étiquettes de la forme d'onde et
 * les régions posées dessus.
 *
 * Un seul endroit, parce que les trois posent exactement la même question et
 * qu'une réponse divergente est précisément ce qui s'est passé : la timeline
 * respectait le verrou, la forme d'onde ne le connaissait pas, et le geste
 * refusé à gauche restait possible à trois centimètres de là.
 *
 * Une section programmée se laisse encore *sélectionner* verrou fermé : on
 * l'ouvre dans l'éditeur, on lit ce qu'elle porte, sans que la tête de lecture
 * bouge. Une section hors programme, elle, ne répond plus à rien.
 */
export function useSectionsDuChant(): SectionsDuChant {
  const programmes = usePlayerStore((s) => s.programmes)
  const programmeActifId = usePlayerStore((s) => s.programmeActifId)
  const songs = usePlayerStore((s) => s.songs)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const verrouille = usePlayerStore((s) => s.programmeVerrouille)
  const queueSection = usePlayerStore((s) => s.queueSection)
  const setSelectedSection = usePlayerStore((s) => s.setSelectedSection)

  const enScene = programmeActif(programmes, programmeActifId)
  const rangs = rangsParSection(enScene?.steps ?? [], songs, currentSongId)
  // Même règle que `derouleFige` dans le store, et pour la même raison : un
  // chant absent du programme se prépare et se joue en entier.
  const fige = verrouille && rangs.size > 0

  const geste = (sectionId: string): GesteSection => {
    if (!fige) return 'jouer'
    return rangs.has(sectionId) ? 'selectionner' : 'inerte'
  }

  return {
    rangs,
    fige,
    geste,
    toucher: (sectionId) => {
      const quoi = geste(sectionId)
      if (quoi === 'jouer') queueSection(sectionId)
      else if (quoi === 'selectionner') setSelectedSection(sectionId)
    },
  }
}

export interface SectionNav {
  pastilles: Pastille[]
  courante: Pastille | null
  index: number
  /** Demande cette pastille. Le mode de navigation décide du moment. */
  aller: (pastille: Pastille) => void
  precedente: () => void
  suivante: () => void
  peutReculer: boolean
  peutAvancer: boolean
}

export function useSectionNav(): SectionNav {
  const sections = usePlayerStore((s) => s.currentSongSections)
  const activeSectionId = usePlayerStore((s) => s.activeSectionId)
  const queueSection = usePlayerStore((s) => s.queueSection)
  const allerAEtape = usePlayerStore((s) => s.allerAEtape)
  const etapeCouranteId = usePlayerStore((s) => s.etapeCouranteId)
  // Les données brutes, et le calcul refait ici : les sélecteurs du store
  // reconstruisent leurs tableaux à chaque appel, et un composant abonné à leur
  // résultat rendrait en boucle sur une égalité de référence jamais vraie.
  const programmes = usePlayerStore((s) => s.programmes)
  const programmeActifId = usePlayerStore((s) => s.programmeActifId)
  const songs = usePlayerStore((s) => s.songs)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const verrouille = usePlayerStore((s) => s.programmeVerrouille)

  const enScene = programmeActif(programmes, programmeActifId)
  const etapes = enScene ? etapesJouables(enScene.steps, songs) : []
  // Les étapes *de ce chant*, et non celles du programme entier : un chant
  // ouvert depuis la bibliothèque alors qu'il n'est pas au programme se joue en
  // entier, avec toutes ses sections. Le contraire donnerait un écran de scène
  // vide devant l'assemblée, pour un chant parfaitement jouable.
  const duChant = etapes.filter((e) => e.song.id === currentSongId)
  const programme = duChant.length > 0

  // Le voisinage ouvert se calcule sur le déroulé **entier** : l'étape courante
  // peut appartenir à un autre chant que celui qu'on regarde, et c'est elle qui
  // décide de ce qui s'ouvre ici.
  const ouvertes = new Set(
    (verrouille ? etapesAtteignables(etapes, etapeCouranteId) : etapes).map((e) => e.etape.id),
  )

  const pastilles: Pastille[] = programme
    ? duChant.map((e) => ({
        id: e.etape.id,
        etapeId: e.etape.id,
        section: e.section,
        loop: e.etape.loop,
        atteignable: ouvertes.has(e.etape.id),
      }))
    : sections.map((section) => ({
        id: section.id,
        etapeId: null,
        section,
        loop: false,
        atteignable: true,
      }))

  const index = programme
    ? pastilles.findIndex((p) => p.etapeId === etapeCouranteId)
    : indexSection(sections, activeSectionId)
  const courante = index >= 0 ? pastilles[index] : null

  const aller = (pastille: Pastille) => {
    if (pastille.etapeId) allerAEtape(pastille.etapeId)
    else queueSection(pastille.section.id)
  }

  // Hors programme, le voisinage reste celui des sections dans le temps : c'est
  // ce que `sectionVoisine` dit, et la télécommande dit la même chose.
  const avant = programme
    ? (index > 0 ? pastilles[index - 1] : null)
    : pastilleDeSection(sectionVoisine(sections, activeSectionId, -1))
  const apres = programme
    ? (index >= 0 && index < pastilles.length - 1 ? pastilles[index + 1] : null)
    : pastilleDeSection(sectionVoisine(sections, activeSectionId, 1))

  return {
    pastilles,
    courante,
    index,
    aller,
    peutReculer: avant !== null,
    peutAvancer: apres !== null,
    precedente: () => {
      if (avant) aller(avant)
    },
    suivante: () => {
      if (apres) aller(apres)
    },
  }
}

function pastilleDeSection(section: SongSection | null): Pastille | null {
  return section
    ? { id: section.id, etapeId: null, section, loop: false, atteignable: true }
    : null
}

export interface SongNav {
  /** Chants jouables du setlist, ou blocs du programme, dans l'ordre. */
  setlist: Song[]
  index: number
  precedent: Song | null
  suivant: Song | null
  allerPrecedent: () => void
  allerSuivant: () => void
}

export function useSongNav(): SongNav {
  const songs = usePlayerStore((s) => s.songs)
  const currentSongId = usePlayerStore((s) => s.currentSongId)
  const loadSong = usePlayerStore((s) => s.loadSong)
  const allerAEtape = usePlayerStore((s) => s.allerAEtape)
  const etapeCouranteId = usePlayerStore((s) => s.etapeCouranteId)
  const programmes = usePlayerStore((s) => s.programmes)
  const programmeActifId = usePlayerStore((s) => s.programmeActifId)

  const enScene = programmeActif(programmes, programmeActifId)
  const blocs = enScene ? blocsDuProgramme(enScene.steps, songs) : []

  if (blocs.length > 0) {
    // Un chant repris en fin de culte forme un second bloc : c'est bien lui
    // qu'on doit atteindre en avançant, et non le premier passage.
    const index = indexBloc(blocs, etapeCouranteId)
    const avant = index > 0 ? blocs[index - 1] : null
    const apres = index >= 0 && index < blocs.length - 1 ? blocs[index + 1] : null

    return {
      setlist: blocs.map((bloc) => bloc.song),
      index,
      precedent: avant?.song ?? null,
      suivant: apres?.song ?? null,
      allerPrecedent: () => {
        if (avant) allerAEtape(avant.etapes[0].etape.id)
      },
      allerSuivant: () => {
        if (apres) allerAEtape(apres.etapes[0].etape.id)
      },
    }
  }

  const setlist = chantsJouables(songs)
  const index = setlist.findIndex((s) => s.id === currentSongId)
  const precedent = chantVoisin(songs, currentSongId, -1)
  const suivant = chantVoisin(songs, currentSongId, 1)

  return {
    setlist,
    index,
    precedent,
    suivant,
    allerPrecedent: () => {
      if (precedent) void loadSong(precedent)
    },
    allerSuivant: () => {
      if (suivant) void loadSong(suivant)
    },
  }
}
