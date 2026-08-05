/**
 * Deux secondes de bruit rose, pour répondre à « est-ce que ça sort ? ».
 *
 * Le bruit rose plutôt qu'un chant : il occupe tout le spectre à niveau
 * constant, ce qui fait entendre immédiatement un haut-parleur muet, un canal
 * manquant ou une enceinte débranchée. Un extrait de chant peut passer pour
 * correct alors que la moitié de la diffusion est morte.
 *
 * **Ce que le vumètre prouve, et ce qu'il ne prouve pas.** Le niveau mesuré ici
 * est celui du signal *dans le graphe*, avant la carte son. Un vumètre qui
 * bouge dit « l'application produit du son » — pas « la salle l'entend ». La
 * seule preuve du second est l'oreille de celui qui appuie sur le bouton, et
 * c'est pour cela que le panneau de pré-vol lui pose la question. Le vumètre
 * sert à distinguer les deux pannes : rien dans le mètre et rien dans la salle,
 * c'est l'application ; du niveau dans le mètre et rien dans la salle, c'est en
 * aval — câble, ampli, ou console.
 *
 * Le son part au niveau de référence, puis traverse le volume général : c'est
 * la même chaîne que la musique, et c'est ce qui rend le test représentatif.
 */

import * as Tone from 'tone'

/** Durée du test, en secondes. Assez pour juger, assez court pour recommencer. */
export const DUREE_SECONDES = 2

/**
 * Niveau du bruit rose avant le volume général, en dB.
 *
 * −18 dBFS est le niveau nominal usuel d'un bruit rose de calibration : à pleine
 * échelle il serait bien plus fort que n'importe quel chant, et le premier test
 * de son d'un dimanche matin ne doit pas faire sursauter l'assemblée.
 */
export const NIVEAU_REFERENCE_DB = -18

/** Période de lecture du vumètre, en millisecondes. 20 images par seconde suffisent. */
const RAFRAICHISSEMENT_MS = 50

/** Niveau en dessous duquel l'affichage considère qu'il n'y a rien. */
export const PLANCHER_DB = -60

export interface ResultatTestSon {
  /** Niveau le plus fort observé pendant le test, en dB. */
  maxDb: number
  /** Vrai si le graphe a réellement produit du signal. */
  duSignal: boolean
}

export interface OptionsTestSon {
  /** Appelé à chaque rafraîchissement, avec le niveau courant en dB. */
  onNiveau?: (db: number) => void
  /** Appelé à la fin des deux secondes, ou à l'arrêt anticipé. */
  onFin?: (resultat: ResultatTestSon) => void
}

/**
 * Convertit un niveau en dB en une position de 0 à 1, pour un vumètre.
 *
 * Fonction pure et exportée : c'est la seule partie de ce fichier qu'un test
 * peut vérifier autrement qu'en comptant des appels, et l'échelle d'un vumètre
 * est exactement le genre de calcul qu'on croit trivial jusqu'à ce qu'un
 * `-Infinity` traverse l'affichage.
 */
export function positionDuVumetre(db: number, plancher: number = PLANCHER_DB): number {
  if (!Number.isFinite(db)) return 0
  if (db <= plancher) return 0
  if (db >= 0) return 1
  return (db - plancher) / -plancher
}

export class TestSon {
  private bruit: Tone.Noise | null = null
  private volume: Tone.Volume | null = null
  private metre: Tone.Meter | null = null
  private horloge: ReturnType<typeof setInterval> | null = null
  private minuteur: ReturnType<typeof setTimeout> | null = null
  private maxDb = -Infinity
  private fin: OptionsTestSon['onFin']

  get enCours(): boolean {
    return this.bruit !== null
  }

  /**
   * Lance le test. Un test déjà en cours est arrêté d'abord — appuyer deux fois
   * sur le bouton doit redémarrer, pas empiler deux bruits.
   *
   * `Tone.start()` est attendu ici et non ailleurs : le bouton du test de son
   * est souvent le tout premier geste de la session, donc le geste utilisateur
   * qui autorise le contexte audio à démarrer. C'est un avantage discret du
   * pré-vol — il réveille l'audio avant que ça compte.
   */
  async demarrer(options: OptionsTestSon = {}): Promise<void> {
    this.arreter()
    await Tone.start()

    this.fin = options.onFin
    this.maxDb = -Infinity

    const metre = new Tone.Meter()
    const volume = new Tone.Volume(NIVEAU_REFERENCE_DB)
    const bruit = new Tone.Noise('pink')

    // Le mètre est branché en dérivation sur le volume, pas en série : un
    // analyseur inséré dans le chemin du son mesurerait ce qui sort de
    // lui-même, et non ce qui part vers la carte son.
    bruit.connect(volume)
    volume.connect(metre)
    volume.toDestination()
    bruit.start()

    this.metre = metre
    this.volume = volume
    this.bruit = bruit

    this.horloge = setInterval(() => {
      const brut = metre.getValue()
      const db = typeof brut === 'number' ? brut : brut[0]
      if (db > this.maxDb) this.maxDb = db
      options.onNiveau?.(db)
    }, RAFRAICHISSEMENT_MS)

    this.minuteur = setTimeout(() => this.arreter(), DUREE_SECONDES * 1000)
  }

  /** Coupe le son et libère les nœuds. Idempotent. */
  arreter(): void {
    if (this.horloge !== null) {
      clearInterval(this.horloge)
      this.horloge = null
    }
    if (this.minuteur !== null) {
      clearTimeout(this.minuteur)
      this.minuteur = null
    }

    const tournait = this.bruit !== null

    this.bruit?.stop()
    this.bruit?.dispose()
    this.volume?.dispose()
    this.metre?.dispose()
    this.bruit = null
    this.volume = null
    this.metre = null

    if (!tournait) return
    const rappel = this.fin
    this.fin = undefined
    rappel?.({ maxDb: this.maxDb, duSignal: this.maxDb > PLANCHER_DB })
  }
}
