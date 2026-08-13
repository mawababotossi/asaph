/**
 * Le programme du culte : quels chants, réduits à quelles sections, dans quel
 * ordre.
 *
 * Une suite d'étapes et non une sélection de sections. L'ordre du disque n'est
 * pas celui de la salle — on ouvre souvent sur le refrain — et un refrain se
 * reprend : une étape porte donc une identité propre, distincte de la section
 * qu'elle désigne.
 *
 * Toute modification d'étape réécrit la liste entière, côté serveur comme ici.
 * Une liste ordonnée ne se modifie pas par morceaux : la réordonner *est*
 * l'édition la plus courante, et un `PATCH` par étape demanderait de maintenir
 * un rang à la main pour économiser quelques centaines d'octets.
 *
 * Les écritures sont optimistes, comme celles des sections : l'écran suit le
 * geste, la base rattrape. Le samedi soir on déplace une étape à la souris ;
 * attendre un aller-retour réseau à chaque déplacement rendrait la
 * programmation pénible pour rien.
 */

import type { StateCreator } from 'zustand'

import { api } from '../api/client'
import { PAUSE_FADE_SECONDS, SPLICE_FADE_SECONDS } from '../audio/types'
import type { Programme, ProgrammeStep } from '../types'
import {
  blocsDuProgramme,
  etapesAtteignables,
  etapesJouables,
  programmeActif,
  rangsParSection,
  type BlocProgramme,
  type EtapeJouable,
} from './navigation'
import type { RootStore } from './playerStore'

/** Identifiant d'étape fabriqué côté client, pour que l'écran n'attende pas. */
function idLocal(): string {
  return `e-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Écart en deçà duquel deux étapes s'enchaînent déjà toutes seules.
 *
 * Quand la section suivante commence là où la courante finit — le cas le plus
 * fréquent, puisque les sections d'un chant se touchent — la tête de lecture y
 * coule sans rien faire. Armer un saut vers l'endroit où l'on va déjà arriver
 * ne ferait qu'ajouter un raccord de 25 ms, donc un trou là où il n'y en avait
 * pas. Cinquante millisecondes de tolérance : sous ce seuil, aucun auditeur ne
 * distingue le raccord du silence qu'il remplace.
 */
const ENCHAINEMENT_NATUREL_SECONDES = 0.05

export interface ProgrammeSlice {
  programmes: Programme[]
  /** Le programme que l'écran de scène joue. `null` = toute la bibliothèque. */
  programmeActifId: string | null
  /** Le programme ouvert dans l'écran de programmation. */
  programmeEditeId: string | null
  /**
   * L'étape en train de jouer.
   *
   * État explicite, et non déduit de la position de lecture : deux étapes
   * peuvent désigner la même section, et rien dans le temps ne dirait laquelle
   * des deux est en cours.
   */
  etapeCouranteId: string | null
  /** L'étape demandée qui n'a pas encore la main. Pendant de `queuedSectionId`. */
  etapeEnFileId: string | null
  /**
   * Le déroulé est le seul ordre de lecture possible.
   *
   * Verrouillé par défaut : quand un programme est en scène, la préparation est
   * faite, et tout ce qui permettrait de la contredire en direct est du dégât
   * possible sans bénéfice. Le verrou ferme donc trois portes à la fois — les
   * sections hors programme deviennent inertes, les sections programmées ne se
   * demandent plus une par une, et le déroulé ne se parcourt plus que de proche
   * en proche, à commencer par sa première étape. On déverrouille pour éditer,
   * ce qui est un geste délibéré et rare.
   *
   * Volontairement non persisté : chaque session repart protégée.
   */
  programmeVerrouille: boolean
  basculerVerrouProgramme: () => void

  /** Le programme en scène, ou `null` — toute la bibliothèque est alors jouable. */
  programmeEnScene: () => Programme | null
  /** Les étapes réellement jouables du programme en scène, dans l'ordre. */
  etapesEnScene: () => EtapeJouable[]
  /** Le déroulé découpé en blocs de chant consécutifs. */
  blocsEnScene: () => BlocProgramme[]

  /** Les étapes qu'une main peut demander maintenant. Toutes, verrou ouvert. */
  etapesAtteignables: () => EtapeJouable[]
  /** Cette étape se laisse-t-elle demander, ici et maintenant ? */
  etapeAtteignable: (etapeId: string) => boolean
  /**
   * Le chant ouvert est-il tenu par un déroulé verrouillé ?
   *
   * Vrai quand le programme en scène ordonne au moins une de ses sections : ses
   * sections ne se demandent alors plus pour elles-mêmes — ni par la timeline,
   * ni par la forme d'onde, ni par la télécommande — mais par leur étape, et
   * dans l'ordre. Un chant absent du programme reste libre : aucun déroulé ne
   * prétend l'ordonner, et le figer ne protégerait rien.
   */
  derouleFige: () => boolean

  /**
   * Va à une étape, à la demande d'un humain.
   *
   * La porte d'entrée de toute navigation programmée : l'écran de scène, le nav
   * de préparation, le setlist, le téléphone et la pédale y passent tous. C'est
   * donc ici que le verrou se tient — un seul endroit à tenir pour que l'ordre
   * du culte soit vraiment le seul.
   *
   * Passe par `queueSection` : le mode de navigation choisi dans les réglages
   * décide seul du moment du saut, exactement comme quand on touche une section
   * hors programme.
   */
  allerAEtape: (etapeId: string) => void
  /**
   * Passe à une étape d'un autre chant : par bascule immédiate si ce chant a
   * été décodé d'avance, par chargement ordinaire sinon.
   */
  basculerVersEtape: (etapeId: string) => Promise<void>
  /** L'étape prend la main : boucle engagée si elle en porte une, suite armée sinon. */
  _entrerDansEtape: (etapeId: string | null) => void
  /**
   * Arme ce qui suit l'étape courante.
   *
   * Appelée à l'entrée d'une étape, et de nouveau quand on coupe une boucle :
   * c'est ce qui donne son sens à « la section tourne jusqu'à ce qu'on
   * désactive le loop, puis on enchaîne ».
   */
  armerLaSuite: () => void
  /**
   * Le déroulé est allé jusqu'au bout : le son s'arrête, et la tête de lecture
   * revient au début de la dernière étape.
   *
   * Sans effet à l'arrêt — le culte est déjà fini, et rien ne se rejoue tout
   * seul.
   */
  _finirLeDeroule: () => void
  /**
   * Fait passer l'écran à l'étape suivante quand la tête de lecture a franchi
   * la fin de la courante sans qu'aucun saut ait été nécessaire.
   */
  _suivreLaFrontiere: (position: number) => void
  /**
   * Place la tête de lecture sur la première étape programmée d'un chant
   * qu'on vient de charger. Sans programme, ou pour un chant qui n'y figure
   * pas, ne fait rien : le chant se joue en entier, depuis le début.
   */
  _entrerDansLeBloc: (songId: string) => void
  /**
   * Retrouve l'étape qui correspond à une position de lecture, et lui rend la
   * main. Sert à la reprise de session : le chargement pose la première étape
   * du chant, la session sait où l'on en était.
   */
  recalerLEtapeSurLaPosition: (position: number) => void

  fetchProgrammes: () => Promise<void>
  creerProgramme: (name: string) => Promise<Programme | null>
  renommerProgramme: (programmeId: string, name: string) => Promise<void>
  supprimerProgramme: (programmeId: string) => Promise<void>
  /** `null` sort du mode programmé. */
  activerProgramme: (programmeId: string | null) => Promise<void>
  setProgrammeEdite: (programmeId: string | null) => void
  setEtapeCourante: (etapeId: string | null) => void

  ajouterEtapes: (
    programmeId: string,
    etapes: readonly { song_id: string; section_id: string; loop?: boolean }[],
  ) => Promise<void>
  retirerEtape: (programmeId: string, etapeId: string) => Promise<void>
  /** Déplace d'un cran. Sans effet au bout de la liste. */
  deplacerEtape: (programmeId: string, etapeId: string, pas: 1 | -1) => Promise<void>
  dupliquerEtape: (programmeId: string, etapeId: string) => Promise<void>
  basculerBoucleEtape: (programmeId: string, etapeId: string) => Promise<void>
}

export const createProgrammeSlice: StateCreator<RootStore, [], [], ProgrammeSlice> = (
  set,
  get,
) => {
  /** Le programme demandé, tel qu'il est en mémoire. */
  const trouver = (programmeId: string): Programme | undefined =>
    get().programmes.find((p) => p.id === programmeId)

  /** Remplace un programme dans la liste, sans toucher aux autres. */
  const remplacer = (programme: Programme): void => {
    set((state) => ({
      programmes: state.programmes.map((p) => (p.id === programme.id ? programme : p)),
    }))
  }

  /**
   * Réécrit la suite d'étapes : à l'écran tout de suite, en base ensuite.
   *
   * L'échec réseau n'annule pas ce qu'on voit. Le client met l'écriture de côté
   * et la rejouera au retour du serveur ; défaire le geste à l'écran serait la
   * seule vraie perte, puisque c'est lui qu'on est en train de composer.
   */
  const ecrireEtapes = async (programmeId: string, steps: ProgrammeStep[]): Promise<void> => {
    const programme = trouver(programmeId)
    if (!programme) return
    remplacer({ ...programme, steps })
    try {
      await api.updateProgramme(programmeId, { steps })
    } catch (e) {
      console.error('Failed to save programme steps', e)
    }
  }

  /** Applique une transformation à la liste d'étapes d'un programme. */
  const transformer = (
    programmeId: string,
    transformation: (steps: ProgrammeStep[]) => ProgrammeStep[],
  ): Promise<void> => {
    const programme = trouver(programmeId)
    if (!programme) return Promise.resolve()
    return ecrireEtapes(programmeId, transformation(programme.steps))
  }

  /** L'étape jouable portant cet identifiant, si le programme en scène la contient. */
  const etapeParId = (etapeId: string | null): EtapeJouable | null => {
    if (!etapeId) return null
    return get()
      .etapesEnScene()
      .find((e) => e.etape.id === etapeId) ?? null
  }

  /** L'étape qui suit celle-ci dans le déroulé, tous chants confondus. */
  const etapeApres = (etapeId: string | null): EtapeJouable | null => {
    const etapes = get().etapesEnScene()
    const index = etapes.findIndex((e) => e.etape.id === etapeId)
    return index >= 0 ? (etapes[index + 1] ?? null) : null
  }

  return {
    programmes: [],
    programmeActifId: null,
    programmeEditeId: null,
    etapeCouranteId: null,
    etapeEnFileId: null,
    programmeVerrouille: true,

    basculerVerrouProgramme: () => set({ programmeVerrouille: !get().programmeVerrouille }),

    programmeEnScene: () => programmeActif(get().programmes, get().programmeActifId),

    etapesEnScene: () => {
      const programme = get().programmeEnScene()
      return programme ? etapesJouables(programme.steps, get().songs) : []
    },

    blocsEnScene: () => {
      const programme = get().programmeEnScene()
      return programme ? blocsDuProgramme(programme.steps, get().songs) : []
    },

    etapesAtteignables: () => {
      const etapes = get().etapesEnScene()
      if (!get().programmeVerrouille) return etapes
      return etapesAtteignables(etapes, get().etapeCouranteId)
    },

    etapeAtteignable: (etapeId) =>
      get()
        .etapesAtteignables()
        .some((e) => e.etape.id === etapeId),

    derouleFige: () => {
      if (!get().programmeVerrouille) return false
      const programme = get().programmeEnScene()
      if (!programme) return false
      return rangsParSection(programme.steps, get().songs, get().currentSongId).size > 0
    },

    allerAEtape: (etapeId) => {
      const cible = etapeParId(etapeId)
      if (!cible) return
      // Le verrou se tient là où passent tous les gestes humains. Refuser en
      // silence : l'étape demandée n'est pas au programme *maintenant*, et il
      // n'y a rien à négocier — le bouton qui l'a demandée aurait dû être
      // éteint, et l'est presque toujours.
      if (!get().etapeAtteignable(etapeId)) return

      if (cible.song.id !== get().currentSongId) {
        void get().basculerVersEtape(etapeId)
        return
      }

      get().queueSection(cible.section.id, etapeId)
    },

    basculerVersEtape: async (etapeId) => {
      const cible = etapeParId(etapeId)
      if (!cible) return

      // Le chant décodé d'avance prend la main à l'instant même : la bascule ne
      // coûte alors que le raccord de 25 ms d'un saut de section. Sans lui, on
      // retombe sur le chargement ordinaire — le pad couvre le passage, comme
      // il l'a toujours fait.
      if (await get().basculerVers(cible.song, cible.section.start)) {
        set({
          activeSectionId: cible.section.id,
          selectedSectionId: cible.section.id,
        })
        get()._entrerDansEtape(etapeId)
        return
      }

      await get().loadSong(cible.song)
      // Le chargement pose lui-même la tête de lecture sur la première étape
      // programmée du chant ; il ne reste qu'à corriger si c'est une autre
      // qu'on visait — la reprise d'un chant en fin de culte, par exemple.
      if (get().etapeCouranteId !== etapeId) {
        get().seekToSection(cible.section.id, etapeId)
      }
    },

    _entrerDansEtape: (etapeId) => {
      set({ etapeCouranteId: etapeId, etapeEnFileId: null })
      const courante = etapeParId(etapeId)
      if (!courante) return

      // Une étape bouclée tourne au lieu de passer : rien n'est armé tant que
      // la boucle tient, et c'est `toggleLoop` qui redonnera la suite.
      if (courante.etape.loop) {
        get()._boucler(courante.section)
        return
      }

      // La boucle du chant d'avant ne vaut pas pour cette étape-ci : la laisser
      // tourner enfermerait le culte dans la section qu'on vient de quitter.
      if (get().isLooping) get().audioEngine.setLooping(false)
      set({ isLooping: false, loopCount: 0 })

      get().armerLaSuite()
    },

    armerLaSuite: () => {
      const state = get()
      const courante = etapeParId(state.etapeCouranteId)
      if (!courante) return
      // Une boucle en cours n'a pas de suite : le saut vivrait *dans* la région
      // bouclée et se déclencherait à chaque tour. C'est `toggleLoop` qui
      // rappellera d'ici même une fois la boucle coupée.
      if (state.isLooping) return

      const engine = state.audioEngine
      const suivante = etapeApres(courante.etape.id)

      // Fin du déroulé : on s'arrête là, et pas une note plus loin. Laisser
      // courir la bande jouerait la suite du fichier — un couplet que personne
      // n'a programmé, devant une assemblée qui attend la parole ; c'est
      // exactement ce que le déroulé sert à ne pas faire arriver.
      //
      // L'ordre part une seconde avant la fin, le temps du fondu, de sorte que
      // le silence tombe pile à la frontière de la dernière étape.
      if (!suivante) {
        engine.scheduleAt(Math.max(0, courante.section.end - PAUSE_FADE_SECONDS), () => {
          if (get().etapeCouranteId !== courante.etape.id) return
          get()._finirLeDeroule()
        })
        return
      }

      if (suivante.song.id !== courante.song.id) {
        // On tient la dernière étape de ce chant : c'est le moment de décoder
        // le suivant, et le seul où l'on a du temps devant soi. Sans lui la
        // bascule reste possible, elle coûte seulement une seconde de silence.
        get().preparerLeChant(suivante.song)

        // Le chant change : l'ordre part un raccord avant la fin, de sorte que
        // le son du chant suivant démarre à l'instant où celui-ci s'achève.
        engine.scheduleAt(Math.max(0, courante.section.end - SPLICE_FADE_SECONDS), () => {
          if (get().etapeCouranteId !== courante.etape.id) return
          void get().basculerVersEtape(suivante.etape.id)
        })
        return
      }

      // Même chant, et les deux sections se touchent : on ne fait rien. La tête
      // de lecture y coule seule, sans le moindre raccord.
      if (
        Math.abs(suivante.section.start - courante.section.end) <= ENCHAINEMENT_NATUREL_SECONDES
      ) {
        return
      }

      engine.armJump(suivante.section.start, courante.section.end, () => {
        // Le moteur a déplacé la tête de lecture ; l'état applicatif de la
        // section, lui, n'est connu que d'ici.
        set({
          activeSectionId: suivante.section.id,
          selectedSectionId: suivante.section.id,
          currentTime: suivante.section.start,
          queuedSectionId: null,
          jumpAt: null,
          beatsUntilJump: null,
        })
        get()._entrerDansEtape(suivante.etape.id)
      })
    },

    _entrerDansLeBloc: (songId) => {
      const etapes = get().etapesEnScene()
      if (etapes.length === 0) return

      // Le bloc *d'après*, quand le même chant revient plus tard dans le culte :
      // avancer dans le déroulé doit mener à la reprise, pas ramener au début.
      const depuis = etapes.findIndex((e) => e.etape.id === get().etapeCouranteId)
      const cible =
        etapes.find((e, rang) => rang > depuis && e.song.id === songId) ??
        etapes.find((e) => e.song.id === songId)

      // Un chant hors programme se joue en entier : on ne va pas lui imposer un
      // découpage qui ne le concerne pas.
      if (!cible) {
        set({ etapeCouranteId: null, etapeEnFileId: null })
        return
      }

      get().seek(cible.section.start)
      set({ activeSectionId: cible.section.id, selectedSectionId: cible.section.id })
      get()._entrerDansEtape(cible.etape.id)
    },

    recalerLEtapeSurLaPosition: (position) => {
      const songId = get().currentSongId
      if (!songId) return

      // La première étape du chant qui couvre cette position. « La première » :
      // une reprise plus loin dans le déroulé porte la même section, et rien
      // dans le temps ne permet de trancher — repartir du premier passage est
      // le choix qui ne saute rien.
      const cible = get()
        .etapesEnScene()
        .find(
          (e) =>
            e.song.id === songId && position >= e.section.start && position < e.section.end,
        )
      if (!cible || cible.etape.id === get().etapeCouranteId) return

      get()._entrerDansEtape(cible.etape.id)
    },

    _finirLeDeroule: () => {
      const state = get()
      const courante = etapeParId(state.etapeCouranteId)
      if (!courante) return
      // Déjà arrêté : l'échéance programmée et le garde-fou de la frontière
      // visent le même instant, et le second ne doit pas relancer un fondu que
      // le premier a lancé.
      if (!state.isPlaying) return

      set({ isPlaying: false })
      state.audioEngine.pause(PAUSE_FADE_SECONDS, () => {
        // Le culte s'est peut-être rouvert pendant le fondu — une reprise, une
        // étape demandée à la main : ce n'est plus cette fin-là qu'on scelle.
        if (get().etapeCouranteId !== courante.etape.id) return

        // La tête revient au début de la dernière étape. À l'arrêt elle se
        // trouve sur la première image de ce qui n'est pas programmé, et
        // rappuyer sur lecture jouerait justement ce que le déroulé écarte ;
        // ramenée ici, elle rejoue la dernière étape, qui s'arrêtera de même.
        get().seekToSection(courante.section.id, courante.etape.id)
      })

      // Le pad qui s'efface pendant la lecture redevient ce qui tient la salle,
      // comme à toute pause — et à la fin d'un culte plus qu'ailleurs.
      state.restorePadLevel(state.settings?.pad_fade_in_speed ?? 2)
    },

    _suivreLaFrontiere: (position) => {
      const courante = etapeParId(get().etapeCouranteId)
      if (!courante) return
      if (position < courante.section.end) return

      const suivante = etapeApres(courante.etape.id)
      // Fin du déroulé franchie sans que l'arrêt ait eu lieu : une étape
      // rejointe en cours de section — reprise de session, recalage — a son
      // échéance déjà derrière elle. On s'arrête ici plutôt que de laisser
      // courir la bande, au prix du fondu qui déborde la frontière.
      if (!suivante) {
        get()._finirLeDeroule()
        return
      }
      if (suivante.song.id !== courante.song.id) return
      if (Math.abs(suivante.section.start - courante.section.end) > ENCHAINEMENT_NATUREL_SECONDES) {
        return
      }

      get()._entrerDansEtape(suivante.etape.id)
    },

    fetchProgrammes: async () => {
      try {
        const programmes = await api.getProgrammes()
        const actif = programmes.find((p) => p.is_active) ?? null
        set({
          programmes,
          programmeActifId: actif?.id ?? null,
          // Ouvrir l'écran de programmation sur le programme actif est ce qu'on
          // veut neuf fois sur dix ; un choix déjà fait à la main l'emporte.
          programmeEditeId: get().programmeEditeId ?? actif?.id ?? programmes[0]?.id ?? null,
        })
      } catch (e) {
        console.error('Failed to load programmes', e)
      }
    },

    creerProgramme: async (name) => {
      try {
        const programme = await api.createProgramme({ name })
        set((state) => ({
          programmes: [programme, ...state.programmes],
          programmeEditeId: programme.id,
        }))
        return programme
      } catch (e) {
        console.error('Failed to create programme', e)
        return null
      }
    },

    renommerProgramme: async (programmeId, name) => {
      const programme = trouver(programmeId)
      if (!programme) return
      remplacer({ ...programme, name })
      try {
        await api.updateProgramme(programmeId, { name })
      } catch (e) {
        console.error('Failed to rename programme', e)
      }
    },

    supprimerProgramme: async (programmeId) => {
      try {
        await api.deleteProgramme(programmeId)
      } catch (e) {
        console.error('Failed to delete programme', e)
        return
      }
      set((state) => ({
        programmes: state.programmes.filter((p) => p.id !== programmeId),
        // Supprimer le programme actif remet la bibliothèque entière en scène,
        // ce qui vaut mieux qu'un écran de scène qui désigne un déroulé mort.
        programmeActifId: state.programmeActifId === programmeId ? null : state.programmeActifId,
        programmeEditeId:
          state.programmeEditeId === programmeId
            ? (state.programmes.find((p) => p.id !== programmeId)?.id ?? null)
            : state.programmeEditeId,
        etapeCouranteId: state.programmeActifId === programmeId ? null : state.etapeCouranteId,
      }))
    },

    activerProgramme: async (programmeId) => {
      const precedent = get().programmeActifId
      set((state) => ({
        programmeActifId: programmeId,
        programmes: state.programmes.map((p) => ({ ...p, is_active: p.id === programmeId })),
        // L'étape courante appartient au programme qu'on quitte.
        etapeCouranteId: programmeId === precedent ? state.etapeCouranteId : null,
      }))
      try {
        if (programmeId === null) await api.deactivateProgrammes()
        else await api.activateProgramme(programmeId)
      } catch (e) {
        console.error('Failed to activate programme', e)
      }
    },

    setProgrammeEdite: (programmeId) => set({ programmeEditeId: programmeId }),
    setEtapeCourante: (etapeId) => set({ etapeCouranteId: etapeId }),

    ajouterEtapes: (programmeId, etapes) =>
      transformer(programmeId, (steps) => [
        ...steps,
        ...etapes.map((e) => ({
          id: idLocal(),
          song_id: e.song_id,
          section_id: e.section_id,
          loop: e.loop ?? false,
        })),
      ]),

    retirerEtape: (programmeId, etapeId) =>
      transformer(programmeId, (steps) => steps.filter((e) => e.id !== etapeId)),

    deplacerEtape: (programmeId, etapeId, pas) =>
      transformer(programmeId, (steps) => {
        const index = steps.findIndex((e) => e.id === etapeId)
        const vise = index + pas
        if (index < 0 || vise < 0 || vise >= steps.length) return steps
        const deplacees = [...steps]
        ;[deplacees[index], deplacees[vise]] = [deplacees[vise], deplacees[index]]
        return deplacees
      }),

    dupliquerEtape: (programmeId, etapeId) =>
      transformer(programmeId, (steps) => {
        const index = steps.findIndex((e) => e.id === etapeId)
        if (index < 0) return steps
        // La copie se pose juste après l'originale : dupliquer sert à chanter
        // deux fois de suite, pas à préparer un déplacement.
        const copie = { ...steps[index], id: idLocal(), loop: false }
        return [...steps.slice(0, index + 1), copie, ...steps.slice(index + 1)]
      }),

    basculerBoucleEtape: (programmeId, etapeId) =>
      transformer(programmeId, (steps) =>
        steps.map((e) => (e.id === etapeId ? { ...e, loop: !e.loop } : e)),
      ),
  }
}
