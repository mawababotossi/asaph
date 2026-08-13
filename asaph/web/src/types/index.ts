/**
 * Types partagés pour le frontend Asaph.
 * Garantit la cohérence avec les modèles Pydantic du backend.
 */

export type SongStatus = 'importing' | 'separating' | 'analyzing' | 'ready' | 'error';
export type JobStatus = 'queued' | 'processing' | 'done' | 'error' | 'cancelled';
export type TabView = 'player' | 'library' | 'programme';
export type StemName = 'vocals' | 'drums' | 'bass' | 'guitar' | 'piano' | 'other';

export interface StemState {
  volume: number;      // 0-100
  muted: boolean;
  pan: number;         // -1 (left) to +1 (right), default 0 (center)
  color?: string;
  isCustom?: boolean;
}

export interface MixerState {
  stems: Record<StemName, StemState>;
  masterVolume: number;
}

export interface SongSection {
  id: string;
  label: string;
  start: number;
  end: number;
  type: string;
  color: string;
}

/**
 * Une étape du culte : une section d'un chant, jouée à ce moment-là.
 *
 * Elle porte une identité propre parce qu'une même section peut revenir —
 * « refrain, couplet, refrain » fait trois étapes et deux sections. Sans cet
 * identifiant, rien ne distinguerait la reprise de la première fois, ni sur la
 * grille de l'écran de scène ni pendant la lecture.
 */
export interface ProgrammeStep {
  id: string;
  song_id: string;
  section_id: string;
  /** L'étape tourne au lieu de passer, jusqu'à ce qu'on coupe la boucle. */
  loop: boolean;
}

/** Le déroulé d'un culte : une suite d'étapes, dans l'ordre où on les joue. */
export interface Programme {
  id: string;
  name: string;
  steps: ProgrammeStep[];
  /** Un seul actif à la fois : c'est celui que l'écran de scène joue. */
  is_active: boolean;
  created_at: string;
}

export type CueType = 'key_change' | 'dynamic_change' | 'solo_warning' | 'drum_break' | 'custom';

export interface BandCue {
  id: string;
  timestamp: number;
  type: CueType;
  message: string;
  countdown_seconds: number;
  visual_color: string;
}

/** Une ligne chantée. Le reste est décoration. */
export interface LyricLine {
  text: string;
  /** Ligne d'accords ChordPro, conservée à l'import. Rien ne l'affiche encore. */
  chords: string | null;
  /**
   * Horodatage absolu en secondes, quand il vient d'un `.lrc`. Sert au
   * surlignage de la ligne courante ; la navigation, elle, se fait par sections.
   */
  at: number | null;
}

/**
 * Un bloc de texte, et les sections où on le chante.
 *
 * Le sens de la relation est délibéré : un bloc désigne ses sections plutôt que
 * l'inverse, parce qu'un refrain se chante à plusieurs endroits et ne doit
 * s'écrire qu'une fois — et parce qu'une redétection de sections doit pouvoir
 * casser le rattachement sans emporter le texte.
 */
export interface LyricBlock {
  id: string;
  /** « Couplet 1 », « Refrain ». Distinct du libellé de la section. */
  label: string;
  lines: LyricLine[];
  /** Sections où ce bloc se chante. Vide = pas encore rattaché. */
  section_ids: string[];
  /** Vrai quand le rattachement vient d'un pari de l'import, pas d'un choix. */
  suppose: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  bpm: number | null;
  key: string | null;
  duration: number;
  stems: StemName[];
  sections: SongSection[];
  cues: BandCue[];
  lyrics: LyricBlock[];
  /** `null` pour un chant importé avant le Lot 5, ou dont la détection a échoué. */
  beatgrid: BeatGridData | null;
  fade_in: number;
  fade_out: number;
  mixer_state: MixerState | null;
  status: SongStatus;
  created_at: string;
  error?: string;
}

export interface ImportJob {
  id: string;
  song_id: string;
  status: JobStatus;
  progress: number;
  model: string;
  error?: string | null;
  created_at: string;
  started_at?: string | null;
  /** Tentatives déjà faites. Au-delà de trois, l'import est abandonné. */
  attempts: number;
}

/** Réponse de `POST /songs/import`. `job_id` est nul quand le fichier était déjà là. */
export interface ImportResult {
  song_id: string;
  job_id: string | null;
  duplicate: boolean;
  /** Titre du chant déjà présent, quand c'est un doublon. */
  title?: string;
}

/** Réponse de `POST /library/import` : ce que le serveur a réellement recréé. */
export interface ImportLibraryResult {
  imported: number;
  songs: { id: string; title: string }[];
}

export interface FadeUpdate {
  fade_in: number;
  fade_out: number;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface PadPack {
  id: string;
  name: string;
  created_at: string;
}

export interface PadFile {
  id: string;
  filename: string;
  filepath: string;
  pack_id: string | null;
  note: string | null;       // 'C' | 'C#' | 'D' | ... | 'B'
  created_at: string;
}

export interface AppSettings {
  // Pad & Fades
  default_fade_in: number;
  default_fade_out: number;
  pad_fade_in_speed: number;     // seconds
  pad_fade_out_speed: number;    // seconds
  pad_auto_transition: boolean;
  /**
   * Le pad tient tout le culte : la lecture ne l'efface plus, il suit la
   * tonalité des chants et ne s'arrête qu'au bouton PAD.
   */
  pad_continuous: boolean;
  default_pad_preset: 'warm' | 'bright' | 'strings';
  default_pad_volume: number;    // 0-100
  crossfade_duration: number;    // seconds, shared by dynamic presets / setlist transitions

  // Séparation IA
  default_model: string;         // 'bs_roformer' | 'htdemucs_6s'
  default_shifts: number;        // 1-5
  default_overlap: number;       // 0.1-0.9

  // UI & Display
  waveform_zoom: number;         // 1 = default
  stem_color_vocals: string;
  stem_color_drums: string;
  stem_color_bass: string;
  stem_color_guitar: string;
  stem_color_piano: string;
  stem_color_other: string;

  // Pad source
  pad_source: 'synth' | string;  // 'synth' or pad_file id

  /** Identifiant du kit de batterie rejouée — voir `audio/kits.ts`. */
  drum_kit: string;
  bass_instrument: string;
  /**
   * Méthode de transcription de la basse. `crepe_notes` est expérimental et
   * plus coûteux en calcul ; sans le composant serveur installé, l'import se
   * replie automatiquement sur `pyin`, sans erreur visible.
   */
  bass_transcriber: 'pyin' | 'crepe_notes';

  // Navigation
  section_nav_mode: SectionNavMode;  // default: 'finish_first'

  // Paroles
  lyrics_display: LyricsDisplay;     // default: 'amorces'
  /**
   * Superpose les paroles aux formes d'onde, dans PRÉPARER — sur la seule
   * section en cours et celle qui suit. Faux par défaut : la forme d'onde est
   * d'abord un outil de découpage, et on ne recouvre pas un outil sans le
   * demander.
   */
  lyrics_on_waveform: boolean;       // default: false

  // Chargement
  preload_mode: PreloadMode;         // default: 'auto'
  keep_source_wav: boolean;          // default: false

  // Télécommande
  /** Correspondances pédale MIDI → geste, en JSON. Vide tant que rien n'est appris. */
  midi_mappings: string;
}

/**
 * Ce qu'Asaph met en cache disque avant qu'on en ait besoin.
 *
 * - `auto` : `complet` si la machine annonce au moins 8 Go, `suivant` sinon.
 * - `complet` : toute la bibliothèque, à l'entrée dans JOUER. Le réseau peut
 *   tomber ensuite, le culte continue.
 * - `suivant` : le chant d'après seulement, pendant la lecture du courant.
 * - `desactive` : rien, chaque chant est téléchargé au moment où on l'ouvre.
 */
export type PreloadMode = 'auto' | 'complet' | 'suivant' | 'desactive';

/**
 * Ce que l'écran JOUER fait des paroles.
 *
 * Le choix se prend le samedi soir, dans PRÉPARER : l'écran de scène ne gagne
 * aucune bascule, aucun menu, aucun appui long. C'est le principe P2 — ce qui
 * demande de la réflexion ne vit pas là où l'on joue.
 *
 * - `amorces` : chaque pastille de section porte sa première ligne. On navigue
 *   par les mots qu'on va chanter plutôt que par « COUPLET 2 ».
 * - `plein` : le texte de la section courante en grand, au-dessus des pastilles
 *   réduites à leur libellé. Pour un chant qu'on ne connaît pas par cœur.
 * - `aucune` : la grille d'avant le Lot 10, à l'identique.
 */
export type LyricsDisplay = 'amorces' | 'plein' | 'aucune';

// Types worship (Feature 3)
export type LoopMode = 'section' | 'custom' | 'off';
export type WorshipMode = 'normal' | 'prayer';
export type DynamicPreset = 'full' | 'soft' | null;
/**
 * Ce qui se passe quand on touche une autre section pendant la lecture.
 *
 * - `immediate` : tout de suite. L'échappatoire, toujours disponible — c'est le
 *   seul mode qui n'a besoin d'aucune grille rythmique.
 * - `next_beat` : au prochain temps.
 * - `next_bar` : à la prochaine mesure. Le plus musical, et le plus attendu par
 *   un groupe qui joue.
 * - `finish_first` : à la fin de la section en cours. Défaut historique,
 *   conservé — c'est un choix de conduite, pas un défaut de quantification.
 *
 * Les deux modes du milieu retombent sur `immediate` quand le chant n'a pas de
 * grille exploitable : mieux vaut un saut brut qu'un saut qui n'arrive pas.
 */
export type SectionNavMode = 'immediate' | 'next_beat' | 'next_bar' | 'finish_first';

// --- Transcriptions ---

/** Ce qu'une transcription décrit. Une par canal transcriptible. */
export type TranscriptionKind = 'drums' | 'bass' | 'chords' | 'melody';

/**
 * Ce que l'inventaire annonce, sans les données.
 *
 * Une batterie transcrite pèse deux à trois mille frappes ; savoir qu'elle
 * existe et à quel point s'y fier n'a aucune raison de coûter ce poids-là. Le
 * mixeur lit ce résumé au chargement du chant, et ne va chercher les frappes
 * que si on bascule effectivement dessus.
 */
export interface TranscriptionSummary {
  kind: TranscriptionKind;
  /** 0 à 1. `null` quand elle n'est pas mesurable, faute de grille rythmique. */
  confidence: number | null;
  source: 'auto' | 'manual';
}

/**
 * Une batterie transcrite, telle que le serveur la sérialise.
 *
 * Des tuples et non des objets nommés : sur trois mille frappes, les clés
 * répétées tripleraient le poids du JSON. `hits` est `[instant, index dans
 * pieces, vélocité 1-127, confiance 0-1 ?]`, et les instants sont dans le
 * **temps du contenu**, à vitesse 1 — la conversion vers le temps du Transport
 * est le travail de `Transcription.withRate`, et d'elle seule.
 *
 * Le quatrième élément est optionnel : seule la détection par sous-stems le
 * produit, et une frappe corrigée à la main n'en porte plus — le doute d'une
 * machine n'a pas de sens sur un geste humain.
 */
export interface DrumsData {
  pieces: string[];
  hits: [number, number, number, number?][];
}

/**
 * Une grille d'accords transcrite, telle que le serveur la sérialise.
 *
 * `[début, fin, label]` — mêmes tuples et même échelle de temps que la batterie
 * et la basse : le temps du contenu, à vitesse 1. Le label est un accord
 * majeur ou mineur, `"C"` ou `"Am"` : c'est tout ce que la détection sait
 * distinguer, faute de gabarit pour le reste.
 *
 * Des intervalles et non des instants, parce qu'un accord dure — deux temps
 * consécutifs portant le même accord sont fusionnés à la détection.
 */
export interface ChordsData {
  chords: [number, number, string][];
}

/**
 * Une basse transcrite, telle que le serveur la sérialise.
 *
 * `notes` est `[instant, durée, note MIDI, vélocité 1-127, confiance 0-1 ?]`,
 * mêmes tuples et même échelle de temps que la batterie : le temps du contenu,
 * à vitesse 1. Le cinquième élément est optionnel, comme le quatrième des
 * frappes : seule la voie crepe_notes le produit.
 *
 * Une **durée** et non un instant de relâchement : c'est ce qui distingue une
 * note d'une frappe. Une frappe a un son propre qui s'éteint tout seul ; une
 * corde de basse sonne tant qu'on ne l'étouffe pas, et l'étouffement fait partie
 * du jeu qu'on rejoue.
 */
export interface BassData {
  notes: [number, number, number, number, number?][];
}

/** Une transcription complète, telle que la rend `GET .../transcriptions/{kind}`. */
export interface TranscriptionPayload {
  song_id: string;
  kind: TranscriptionKind;
  /** Le format dépend de la nature. Voir `DrumsData` pour la batterie. */
  data: unknown;
  confidence: number | null;
  source: 'auto' | 'manual';
  created_at: string;
}

/**
 * Ce qui sonne sur un canal de mixage.
 *
 * Deux sources pour un même canal, jamais deux canaux : le kit se branche sur
 * le `PanVol` de `drums`, si bien que le fader, la coupure et les
 * presets d'ambiance continuent sans une ligne de plus, et l'écran de scène ne
 * gagne aucune commande. La basse échantillonnée se branche de la même façon
 * sur `bass` — d'où un type commun, et non un `'kit' | 'bass'` qui obligerait
 * `StemGraph` à savoir quel instrument il transporte.
 */
export type ChannelSource = 'audio' | 'kit';

/** Grille rythmique d'un chant, telle que le serveur la sérialise. */
export interface BeatGridData {
  bpm: number;
  time_signature: number;
  beats: number[];
  downbeats: number[];
  source: 'auto' | 'manual';
}

// --- Moteur de séparation (composant optionnel) ---

/**
 * État du moteur de séparation, tel que rapporté par GET /api/engine.
 *
 * Asaph se lance sans lui : la bibliothèque, le mixage et la lecture n'en ont
 * pas besoin. Seul l'import d'un nouveau chant l'exige.
 */
export interface EngineStatus {
  separation: boolean;
  separation_location: 'inprocess' | 'venv' | null;
  missing_modules: string[];
  engine_dir: string;
  ffmpeg: boolean;
  installing: boolean;
  /** Faux si aucun interpréteur Python n'a été trouvé pour créer l'environnement. */
  can_install: boolean;
}

/** Événement du flux SSE de POST /api/engine/install. */
export interface EngineInstallEvent {
  stage?: 'venv' | 'download' | 'done';
  message?: string;
  done?: boolean;
  error?: string;
}

// --- Télécommande (Lot 7) ---

/**
 * Ce qu'il faut pour appairer un téléphone, tel que le sert GET /api/remote/pairing.
 *
 * `obstacle` porte la mauvaise nouvelle quand il y en a une : machine hors
 * ligne, ou serveur qui n'écoute que la boucle locale. Dans ces deux cas
 * `url` et `qr` sont nuls — mieux vaut expliquer que d'afficher un QR code qui
 * ne mènera nulle part.
 */
export interface RemotePairing {
  code: string;
  url: string | null;
  /** Data URI SVG du QR code, ou `null` faute d'adresse à encoder. */
  qr: string | null;
  adresse: string | null;
  port: number;
  obstacle: string | null;
  poste_connecte: boolean;
  telecommandes: number;
}

// --- Pré-vol (Lot 8) ---

export interface PreflightChant {
  id: string;
  titre: string;
  statut: SongStatus;
  stems: StemName[];
  /**
   * Stems annoncés par la base dont aucun fichier n'existe sur le disque.
   *
   * C'est la seule information de cette réponse que rien d'autre ne produit :
   * la base peut dire `ready` sur un chant amputé, et l'application ne s'en
   * apercevrait qu'au moment de le charger.
   */
  manquants: StemName[];
}

/** Réponse de `GET /api/preflight` : ce que seul le serveur peut constater. */
export interface PreflightServeur {
  version: string;
  disque: {
    /** Octets libres, ou `null` si le volume n'a pas pu être interrogé. */
    libre: number | null;
    total: number | null;
    chemin: string;
  };
  chants: PreflightChant[];
}
