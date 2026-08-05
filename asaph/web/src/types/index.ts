/**
 * Types partagés pour le frontend Asaph.
 * Garantit la cohérence avec les modèles Pydantic du backend.
 */

export type SongStatus = 'importing' | 'separating' | 'analyzing' | 'ready' | 'error';
export type JobStatus = 'queued' | 'processing' | 'done' | 'error' | 'cancelled';
export type TabView = 'player' | 'library';
export type StemName = 'vocals' | 'drums' | 'bass' | 'guitar' | 'piano' | 'other';

export interface StemState {
  volume: number;      // 0-100
  muted: boolean;
  solo: boolean;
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

export type CueType = 'key_change' | 'dynamic_change' | 'solo_warning' | 'drum_break' | 'custom';

export interface BandCue {
  id: string;
  timestamp: number;
  type: CueType;
  message: string;
  countdown_seconds: number;
  visual_color: string;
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

  // Navigation
  section_nav_mode: SectionNavMode;  // default: 'finish_first'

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
