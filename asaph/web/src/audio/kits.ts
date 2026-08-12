/**
 * Les kits de batterie disponibles, et ce qu'il faut savoir d'eux.
 *
 * Un manifeste de données, sans Tone ni logique : c'est le seul endroit du code
 * qui connaisse des noms de fichiers d'échantillons. Remplacer le kit embarqué
 * par un kit enregistré ne touche donc que ce fichier.
 *
 * ## Deux couches par pièce
 *
 * Une frappe forte n'est pas une frappe douce montée en volume : elle est plus
 * brillante et sonne plus longtemps. Sans deuxième couche, un morceau nuancé
 * s'entend comme une boîte à rythmes — exactement ce que la transcription
 * cherche à éviter, puisque tout son intérêt est de rejouer les nuances du
 * batteur d'origine.
 *
 * ## Pourquoi un sampler par pièce
 *
 * Chaque pièce a son propre `Tone.Sampler`, et chaque couche y occupe une note.
 * Un sampler est polyphonique là où un `Player` ne l'est pas : deux frappes qui
 * se chevauchent — une cymbale qui résonne pendant qu'on continue la charleston
 * — se superposent au lieu de se couper. Un sampler par pièce plutôt qu'un
 * seul pour tout le kit : le sampler transpose l'échantillon *voisin* quand la
 * note demandée manque, et ce voisin doit être une autre nuance de la même
 * pièce, jamais une autre pièce.
 */

/** Une nuance d'une pièce : le fichier, et à partir de quelle force on la joue. */
export interface KitLayer {
  /**
   * Note MIDI qui déclenche cette couche dans le sampler de sa pièce.
   *
   * Un numéro plutôt qu'un nom : le moteur en tire une fréquence par un calcul
   * de trois caractères, sans passer par les conversions de Tone. Les couches
   * d'une même pièce sont espacées d'une octave, largement plus que ce que
   * l'homothétie de vitesse peut faire dériver (±4,5 demi-tons au maximum) —
   * une frappe ne peut donc pas basculer sur la mauvaise nuance à 130 %.
   */
  midi: number
  /** Vélocité minimale, 1-127. La couche la plus douce commence à 1. */
  from: number
  url: string
}

export interface Kit {
  id: string
  name: string
  /** Où le kit vient, en une phrase. Affiché dans les réglages, à terme. */
  credit: string
  /**
   * Vrai pour un kit installé chez l'utilisateur, faux pour un kit embarqué.
   *
   * Sert à l'affichage, et seulement à cela : un kit local peut disparaître
   * d'une machine à l'autre — le dire évite qu'un réglage devenu sans objet
   * ressemble à une panne.
   */
  local?: boolean
  /**
   * Pièces reconnues, avec leurs couches de la plus douce à la plus forte.
   *
   * Les noms sont ceux que la transcription emploie. Une pièce absente d'ici
   * est simplement muette : mieux vaut ne rien jouer que jouer un tom à la
   * place d'une cymbale.
   */
  pieces: Record<string, KitLayer[]>
  /**
   * Correction de niveau par pièce, en dB.
   *
   * Les échantillons sont tous normalisés à la même crête, ce qui est commode
   * à fabriquer et faux à écouter : une charleston à la crête d'une grosse
   * caisse est assourdissante. Ces valeurs remettent le kit d'aplomb, et sont
   * le seul réglage de mixage *interne* au kit — tout le reste passe par la
   * tranche `drums`, comme pour le stem.
   */
  trim: Record<string, number>
}

const RACINE = '/kits/asaph'
const RACINE_MULDJORD = '/kits/muldjord'
const RACINE_HYBRIDE = '/kits/hybride'

/**
 * Le kit de repli, synthétisé.
 *
 * Fabriqué par `scripts/generer_kit.py`, dans ce dépôt : il n'a aucune licence
 * tierce, rien à créditer et rien à revérifier avant une distribution
 * commerciale. C'était la raison de le construire, et elle reste bonne — c'est
 * le kit qui joue si l'on ne veut rien devoir à personne. Le son est celui
 * d'une batterie synthétique, et deux nuances par pièce seulement.
 */
export const KIT_SYNTHETISE: Kit = {
  id: 'asaph',
  name: 'Kit Asaph',
  credit: 'Synthétisé pour Asaph — aucune licence tierce.',
  pieces: {
    kick: [
      { midi: 48, from: 1, url: `${RACINE}/kick-doux.wav` },
      { midi: 60, from: 90, url: `${RACINE}/kick-fort.wav` },
    ],
    snare: [
      { midi: 48, from: 1, url: `${RACINE}/snare-doux.wav` },
      { midi: 60, from: 85, url: `${RACINE}/snare-fort.wav` },
    ],
    hihat: [
      { midi: 48, from: 1, url: `${RACINE}/hihat-doux.wav` },
      { midi: 60, from: 80, url: `${RACINE}/hihat-fort.wav` },
    ],
    crash: [
      { midi: 48, from: 1, url: `${RACINE}/crash-doux.wav` },
      { midi: 60, from: 95, url: `${RACINE}/crash-fort.wav` },
    ],
    tom: [
      { midi: 48, from: 1, url: `${RACINE}/tom-doux.wav` },
      { midi: 60, from: 90, url: `${RACINE}/tom-fort.wav` },
    ],
  },
  trim: { kick: 0, snare: -3, hihat: -13, crash: -9, tom: -5 },
}

/**
 * Une vraie batterie, jouée et enregistrée par Lars Muldjord en 2009.
 *
 * Fabriqué par `scripts/importer_kit_muldjord.py` depuis la banque MuldjordKit
 * du projet FreePats, sous licence Creative Commons Attribution 4.0 : usage
 * commercial autorisé, une seule obligation — créditer, ce que `credit` porte
 * et que l'onglet « Audio & pad » des réglages affiche.
 *
 * Ce qu'il apporte sur le kit synthétisé, et pourquoi c'est le bon défaut :
 *
 * - **Huit couches de vélocité par pièce** au lieu de deux. C'est ce qui décide
 *   qu'un batteur nuancé s'entende comme un batteur et non comme une machine —
 *   or rejouer les nuances de l'enregistrement d'origine est toute la raison
 *   d'être de la transcription. Huit et pas quatorze, comme la banque en offre :
 *   `KitEngine` transpose les couches d'une pièce dans un même échantillonneur
 *   et il faut une octave entre deux, ce qui plafonne l'étendue MIDI à huit.
 * - **Des queues entières.** La cymbale sonne huit secondes et demie, sans
 *   troncature : l'encodage en Opus, celui des stems, met les quarante fichiers
 *   sous deux mégaoctets et demi là où le WAV en demanderait vingt-trois.
 *
 * Le `trim` est repris du kit synthétisé. Il porte un jugement d'écoute sur la
 * place d'une charleston sous une grosse caisse dans le mixage d'Asaph, et
 * cette place ne dépend guère du kit ; il reste à ajuster à l'oreille.
 */
export const KIT_MULDJORD: Kit = {
  id: 'muldjord',
  name: 'Batterie acoustique',
  credit: 'MuldjordKit par Lars Muldjord, via FreePats — CC BY 4.0',
  pieces: {
    kick: [
      { midi: 24, from: 1, url: `${RACINE_MULDJORD}/kick-0.opus` },
      { midi: 36, from: 18, url: `${RACINE_MULDJORD}/kick-1.opus` },
      { midi: 48, from: 36, url: `${RACINE_MULDJORD}/kick-2.opus` },
      { midi: 60, from: 54, url: `${RACINE_MULDJORD}/kick-3.opus` },
      { midi: 72, from: 63, url: `${RACINE_MULDJORD}/kick-4.opus` },
      { midi: 84, from: 81, url: `${RACINE_MULDJORD}/kick-5.opus` },
      { midi: 96, from: 99, url: `${RACINE_MULDJORD}/kick-6.opus` },
      { midi: 108, from: 123, url: `${RACINE_MULDJORD}/kick-7.opus` },
    ],
    snare: [
      { midi: 24, from: 1, url: `${RACINE_MULDJORD}/snare-0.opus` },
      { midi: 36, from: 18, url: `${RACINE_MULDJORD}/snare-1.opus` },
      { midi: 48, from: 36, url: `${RACINE_MULDJORD}/snare-2.opus` },
      { midi: 60, from: 54, url: `${RACINE_MULDJORD}/snare-3.opus` },
      { midi: 72, from: 63, url: `${RACINE_MULDJORD}/snare-4.opus` },
      { midi: 84, from: 81, url: `${RACINE_MULDJORD}/snare-5.opus` },
      { midi: 96, from: 99, url: `${RACINE_MULDJORD}/snare-6.opus` },
      { midi: 108, from: 122, url: `${RACINE_MULDJORD}/snare-7.opus` },
    ],
    hihat: [
      { midi: 24, from: 1, url: `${RACINE_MULDJORD}/hihat-0.opus` },
      { midi: 36, from: 18, url: `${RACINE_MULDJORD}/hihat-1.opus` },
      { midi: 48, from: 36, url: `${RACINE_MULDJORD}/hihat-2.opus` },
      { midi: 60, from: 54, url: `${RACINE_MULDJORD}/hihat-3.opus` },
      { midi: 72, from: 63, url: `${RACINE_MULDJORD}/hihat-4.opus` },
      { midi: 84, from: 81, url: `${RACINE_MULDJORD}/hihat-5.opus` },
      { midi: 96, from: 99, url: `${RACINE_MULDJORD}/hihat-6.opus` },
      { midi: 108, from: 122, url: `${RACINE_MULDJORD}/hihat-7.opus` },
    ],
    crash: [
      { midi: 24, from: 1, url: `${RACINE_MULDJORD}/crash-0.opus` },
      { midi: 36, from: 12, url: `${RACINE_MULDJORD}/crash-1.opus` },
      { midi: 48, from: 36, url: `${RACINE_MULDJORD}/crash-2.opus` },
      { midi: 60, from: 48, url: `${RACINE_MULDJORD}/crash-3.opus` },
      { midi: 72, from: 72, url: `${RACINE_MULDJORD}/crash-4.opus` },
      { midi: 84, from: 84, url: `${RACINE_MULDJORD}/crash-5.opus` },
      { midi: 96, from: 110, url: `${RACINE_MULDJORD}/crash-6.opus` },
      { midi: 108, from: 123, url: `${RACINE_MULDJORD}/crash-7.opus` },
    ],
    tom: [
      { midi: 24, from: 1, url: `${RACINE_MULDJORD}/tom-0.opus` },
      { midi: 36, from: 12, url: `${RACINE_MULDJORD}/tom-1.opus` },
      { midi: 48, from: 36, url: `${RACINE_MULDJORD}/tom-2.opus` },
      { midi: 60, from: 49, url: `${RACINE_MULDJORD}/tom-3.opus` },
      { midi: 72, from: 75, url: `${RACINE_MULDJORD}/tom-4.opus` },
      { midi: 84, from: 88, url: `${RACINE_MULDJORD}/tom-5.opus` },
      { midi: 96, from: 114, url: `${RACINE_MULDJORD}/tom-6.opus` },
      { midi: 108, from: 122, url: `${RACINE_MULDJORD}/tom-7.opus` },
    ],
  },
  trim: { kick: 0, snare: -3, hihat: -13, crash: -9, tom: -5 },
}

/**
 * Un kit assemblé à la main, échantillon par échantillon.
 *
 * Fabriqué par `scripts/importer_kit_fichiers.py` depuis dix fichiers glanés un
 * par un — d'où son nom : la grosse caisse, la caisse claire, les charlestons et
 * le tom viennent d'une batterie acoustique, la cymbale douce d'une TR-707, les
 * rides d'ailleurs encore. Ce n'est pas une batterie, c'est un assemblage, et il
 * sonne comme tel. Sa provenance et sa licence sont dans
 * `public/kits/hybride/PROVENANCE.md`.
 *
 * **Ce qu'il apporte** : les seuls échantillons de *ride* du projet. C'est la
 * seule pièce qu'aucun autre kit ne porte.
 *
 * **Ce qu'il coûte, et il faut le savoir avant de le choisir** : une seule
 * couche sur la grosse caisse, la caisse claire et le tom. Là où la batterie
 * acoustique en offre huit, ces trois pièces-là n'ont aucune nuance de timbre —
 * une frappe forte n'est qu'une frappe douce montée en volume, ce que l'en-tête
 * de ce fichier décrit précisément comme le défaut à éviter. Sur ces pièces, un
 * batteur nuancé s'entendra comme une boîte à rythmes. La charleston, la
 * cymbale et le ride ont deux ou trois couches, et s'en tirent mieux.
 *
 * Trois réparations ont été nécessaires et elles sont documentées dans le
 * script, parce qu'aucune ne se voit à l'écoute d'un fichier isolé : deux rides
 * étaient des stéréos en opposition de phase qui **disparaissaient** dès qu'on
 * les sommait en mono, le tom portait un clic de troncature vingt-sept décibels
 * au-dessus de sa propre queue, et les dix fichiers traînaient 22 à 42 ms de
 * silence avant l'attaque — de quoi faire jouer tout le kit en retard.
 */
export const KIT_HYBRIDE: Kit = {
  id: 'hybride',
  name: 'Batterie hybride',
  credit:
    'Échantillons de la communauté Freesound (soundreality, freesound_community) ' +
    '— voir PROVENANCE.md',
  pieces: {
    kick: [{ midi: 24, from: 1, url: `${RACINE_HYBRIDE}/kick-0.opus` }],
    snare: [{ midi: 24, from: 1, url: `${RACINE_HYBRIDE}/snare-0.opus` }],
    hihat: [
      { midi: 24, from: 1, url: `${RACINE_HYBRIDE}/hihat-0.opus` },
      { midi: 36, from: 64, url: `${RACINE_HYBRIDE}/hihat-1.opus` },
    ],
    crash: [
      { midi: 24, from: 1, url: `${RACINE_HYBRIDE}/crash-0.opus` },
      { midi: 36, from: 64, url: `${RACINE_HYBRIDE}/crash-1.opus` },
    ],
    tom: [{ midi: 24, from: 1, url: `${RACINE_HYBRIDE}/tom-0.opus` }],
    ride: [
      { midi: 24, from: 1, url: `${RACINE_HYBRIDE}/ride-0.opus` },
      { midi: 36, from: 42, url: `${RACINE_HYBRIDE}/ride-1.opus` },
      { midi: 48, from: 85, url: `${RACINE_HYBRIDE}/ride-2.opus` },
    ],
  },
  trim: { kick: 0, snare: -3, hihat: -13, crash: -9, tom: -5, ride: -10 },
}

/** Les kits qui voyagent avec le paquet, dans l'ordre où les proposer. */
export const KITS_EMBARQUES: readonly Kit[] = [
  KIT_MULDJORD,
  KIT_HYBRIDE,
  KIT_SYNTHETISE,
]

/**
 * Le kit joué faute de choix explicite.
 *
 * La batterie acoustique, parce que c'est celle qu'on veut entendre : huit
 * nuances par pièce contre deux, et un vrai fût plutôt qu'une synthèse. Sa
 * licence ne demande qu'une attribution, et l'onglet « Audio & pad » l'affiche.
 *
 * Un kit embarqué, et cela n'est pas négociable : le défaut doit exister sur
 * toute installation, y compris celle qui n'a jamais rien installé.
 */
export const KIT_PAR_DEFAUT: Kit = KIT_MULDJORD

/**
 * Les kits installés dans les données de l'utilisateur, servis par le serveur.
 *
 * Une variable de module plutôt qu'un état du store : ce catalogue est lu par
 * `kitParId`, que le moteur audio appelle au moment de basculer, et faire
 * remonter le store jusque-là pour une liste qui ne change qu'au démarrage
 * coûterait plus qu'il ne rapporte.
 */
let kitsLocaux: readonly Kit[] = []

/**
 * Écart minimal entre deux couches d'une pièce, en demi-tons.
 *
 * `KitEngine` demande au sampler la note de la couche multipliée par le taux de
 * lecture (0,7 à 1,3, soit ±4,5 demi-tons). En deçà de dix demi-tons, une
 * frappe jouée à 130 % franchit la frontière et le sampler sert la couche
 * voisine — une nuance douce à la place d'une forte, sur les seules frappes
 * marquées. C'est une contrainte du moteur, donc elle vaut aussi pour un kit
 * qu'on n'a pas écrit soi-même.
 */
const ECART_MINIMAL = 10

/**
 * Valide un kit venu du serveur. `null` s'il est inexploitable.
 *
 * Le serveur vérifie déjà la forme du manifeste et l'existence des fichiers ;
 * ce qu'il ne peut pas vérifier, ce sont les contraintes du **moteur audio**,
 * qui vivent ici. Un kit dont les couches sont trop rapprochées ne planterait
 * rien — il jouerait la mauvaise nuance une fois sur dix, ce qui est le genre
 * de défaut qu'on met un mois à identifier. Autant le refuser tout de suite.
 */
export function kitDepuisManifeste(brut: unknown): Kit | null {
  if (!brut || typeof brut !== 'object') return null
  const o = brut as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id) return null
  if (typeof o.name !== 'string' || !o.name) return null
  if (typeof o.credit !== 'string' || !o.credit) return null
  if (!o.pieces || typeof o.pieces !== 'object') return null

  const pieces: Record<string, KitLayer[]> = {}
  for (const [piece, valeur] of Object.entries(o.pieces as Record<string, unknown>)) {
    if (!Array.isArray(valeur) || valeur.length === 0) return null
    const couches: KitLayer[] = []
    for (const c of valeur) {
      if (!c || typeof c !== 'object') return null
      const { midi, from, url } = c as Record<string, unknown>
      if (typeof midi !== 'number' || !Number.isInteger(midi) || midi < 0 || midi > 127) return null
      if (typeof from !== 'number' || !Number.isInteger(from) || from < 1 || from > 127) return null
      if (typeof url !== 'string' || !url) return null
      couches.push({ midi, from, url })
    }
    // La couche la plus douce doit partir de 1, sans quoi une frappe très
    // discrète ne trouverait aucune couche et la pièce serait muette là où
    // elle devrait justement être discrète.
    if (couches[0].from !== 1) return null
    for (let i = 1; i < couches.length; i += 1) {
      if (couches[i].from <= couches[i - 1].from) return null
      if (couches[i].midi - couches[i - 1].midi < ECART_MINIMAL) return null
    }
    pieces[piece] = couches
  }
  if (Object.keys(pieces).length === 0) return null

  const trim: Record<string, number> = {}
  for (const [piece, valeur] of Object.entries((o.trim ?? {}) as Record<string, unknown>)) {
    if (typeof valeur === 'number' && Number.isFinite(valeur)) trim[piece] = valeur
  }

  return { id: o.id, name: o.name, credit: o.credit, local: true, pieces, trim }
}

/**
 * Remplace le catalogue local par ce que le serveur vient de rendre.
 *
 * Les manifestes invalides sont écartés un par un, jamais l'inventaire entier :
 * un kit mal formé ne doit pas emporter les autres. Rend le nombre de kits
 * retenus — c'est ce qu'un appelant peut vouloir journaliser.
 *
 * Un identifiant qui collisionne avec un kit embarqué est refusé : le défaut
 * doit rester atteignable, et un kit local qui masquerait la batterie
 * acoustique la rendrait introuvable sans rien dire.
 */
export function enregistrerKitsLocaux(bruts: readonly unknown[]): number {
  const reserves = new Set(KITS_EMBARQUES.map((kit) => kit.id))
  const retenus: Kit[] = []
  for (const brut of bruts) {
    const kit = kitDepuisManifeste(brut)
    if (!kit) {
      console.warn('Kit local ignoré : manifeste inexploitable', brut)
      continue
    }
    if (reserves.has(kit.id)) {
      console.warn(`Kit local ignoré : « ${kit.id} » est déjà un kit embarqué`)
      continue
    }
    reserves.add(kit.id)
    retenus.push(kit)
  }
  kitsLocaux = retenus
  return retenus.length
}

/** Tous les kits proposables : les embarqués d'abord, puis les locaux. */
export function tousLesKits(): readonly Kit[] {
  return [...KITS_EMBARQUES, ...kitsLocaux]
}

/**
 * Le kit portant cet identifiant, ou le kit par défaut.
 *
 * Le repli n'est pas de la prudence de principe : le réglage est une chaîne
 * libre venue de la base, elle peut nommer un kit retiré depuis — ou un kit
 * local installé sur une autre machine — et une batterie muette serait la pire
 * réponse possible en plein culte.
 */
export function kitParId(id: string | undefined): Kit {
  return tousLesKits().find((kit) => kit.id === id) ?? KIT_PAR_DEFAUT
}

/** Toutes les URLs d'un kit, sans doublon. Sert au préchargement. */
export function urlsDuKit(kit: Kit): string[] {
  return [...new Set(Object.values(kit.pieces).flatMap((couches) => couches.map((c) => c.url)))]
}

/**
 * La couche à jouer pour cette force de frappe.
 *
 * La plus forte dont le seuil est atteint. `null` quand la pièce est inconnue
 * du kit — le moteur ne joue alors rien, ce qui est le bon silence.
 */
export function couchePour(kit: Kit, piece: string, velocity: number): KitLayer | null {
  const couches = kit.pieces[piece]
  if (!couches || couches.length === 0) return null

  let choisie = couches[0]
  for (const couche of couches) {
    if (velocity >= couche.from) choisie = couche
  }
  return choisie
}
