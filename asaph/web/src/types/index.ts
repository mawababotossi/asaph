/**
 * Types partagés pour le frontend Asaph.
 * Garantit la cohérence avec les modèles Pydantic du backend.
 */

export type SongStatus = 'importing' | 'separating' | 'analyzing' | 'ready' | 'error';
export type JobStatus = 'queued' | 'processing' | 'done' | 'error';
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
  error?: string;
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
}

// Types worship (Feature 3)
export type LoopMode = 'section' | 'custom' | 'off';
export type WorshipMode = 'normal' | 'prayer';
export type DynamicPreset = 'full' | 'soft' | null;
export type SectionNavMode = 'immediate' | 'finish_first';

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
