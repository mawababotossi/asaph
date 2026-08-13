import type { Song, ImportJob, ImportResult, FadeUpdate, MixerState, SongSection, BandCue, BeatGridData, ImportLibraryResult, LyricBlock, PadFile, PadPack, Programme, ProgrammeStep, EngineStatus, EngineInstallEvent, PreflightServeur, RemotePairing, TranscriptionKind, TranscriptionPayload, TranscriptionSummary } from '../types';
import { FileEcriture, estUnePanneReseau } from './fileEcriture';
import type { Ecriture } from './fileEcriture';

/** Entêtes d'un corps JSON. Répétées à l'identique une dizaine de fois auparavant. */
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * Couche API centralisée communiquant avec le backend FastAPI Asaph.
 */
class ApiClient {
  private baseUrl = '/api';

  /**
   * Les écritures que le réseau n'a pas laissées partir.
   *
   * Vit ici et non dans le store : c'est le client qui sait laquelle de ses
   * méthodes est rejouable, et lui seul sait la refaire partir à l'identique.
   */
  private readonly file = new FileEcriture();

  private async fetch<T>(endpoint: string, options?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${endpoint}`, options);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.detail || data.error || 'Erreur API');
    }

    return data;
  }

  /**
   * Une écriture dont personne n'attend le résultat.
   *
   * Si le serveur est absent, elle est mise de côté au lieu d'échouer : c'est
   * ce qui permet de continuer à régler le mixage et les sections pendant que
   * le backend est arrêté. Un refus du serveur, lui, reste une erreur — la
   * rejouer le ferait refuser à l'identique pour toujours.
   */
  private async ecrire(endpoint: string, methode: string, corps?: unknown): Promise<void> {
    const body = corps === undefined ? null : JSON.stringify(corps);
    try {
      await this.fetch(endpoint, {
        method: methode,
        ...(body === null ? {} : { headers: JSON_HEADERS, body }),
      });
    } catch (erreur) {
      if (!estUnePanneReseau(erreur)) throw erreur;
      this.file.deposer({ methode, url: endpoint, corps: body });
    }
  }

  /** Combien d'écritures attendent le retour du serveur. */
  ecrituresEnAttente(): number {
    return this.file.taille();
  }

  /**
   * Fait repartir ce qui attendait.
   *
   * Une écriture refusée par le serveur — 404 sur un chant supprimé
   * entre-temps — est considérée comme traitée : la garder bloquerait la file
   * derrière elle indéfiniment.
   */
  async rejouerLesEcritures(): Promise<{ rejouees: number; restantes: number }> {
    return this.file.rejouer(async (ecriture: Ecriture) => {
      try {
        await this.fetch(ecriture.url, {
          method: ecriture.methode,
          ...(ecriture.corps === null
            ? {}
            : { headers: JSON_HEADERS, body: ecriture.corps }),
        });
        return true;
      } catch (erreur) {
        return !estUnePanneReseau(erreur);
      }
    });
  }

  // --- Chants (Songs) ---

  async getSongs(): Promise<Song[]> {
    return this.fetch<Song[]>('/songs');
  }

  async getSong(songId: string): Promise<Song> {
    return this.fetch<Song>(`/songs/${songId}`);
  }

  async deleteSong(songId: string): Promise<void> {
    await this.fetch(`/songs/${songId}`, { method: 'DELETE' });
  }

  async importSong(file: File, title: string, artist: string, model: string = 'bs_roformer'): Promise<ImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', title);
    formData.append('artist', artist);
    formData.append('model', model);

    return this.fetch<ImportResult>('/songs/import', {
      method: 'POST',
      body: formData,
    });
  }

  /**
   * Importe des stems déjà séparées — une archive de multitracks, ou les
   * pistes en vrac.
   *
   * Aucun modèle n'est transmis : il n'y a rien à séparer, et c'est le seul
   * chemin d'import qui fonctionne sur un poste sans moteur installé.
   */
  async importStems(files: File[], title: string, artist: string): Promise<ImportResult> {
    const formData = new FormData();
    for (const file of files) formData.append('files', file);
    formData.append('title', title);
    formData.append('artist', artist);

    return this.fetch<ImportResult>('/songs/import-stems', {
      method: 'POST',
      body: formData,
    });
  }

  // --- Métadonnées Audio ---

  // Les cinq écritures suivantes passent par `ecrire` : ce sont exactement
  // celles dont personne n'attend le résultat, donc celles qui peuvent être
  // mises en file quand le serveur est arrêté. `addSection` et `addCue` en
  // sont volontairement exclues — elles rendent un identifiant fabriqué par
  // le serveur, que rien ne peut inventer à sa place.

  async updateMixerState(songId: string, mixerState: MixerState): Promise<void> {
    await this.ecrire(`/songs/${songId}/mixer`, 'PUT', mixerState);
  }

  async updateFade(songId: string, fade: FadeUpdate): Promise<void> {
    await this.ecrire(`/songs/${songId}/fade`, 'PUT', fade);
  }

  async updateSections(songId: string, sections: SongSection[]): Promise<void> {
    await this.ecrire(`/songs/${songId}/sections`, 'PUT', sections);
  }

  async addSection(songId: string, section: Partial<SongSection>): Promise<SongSection> {
    return this.fetch<SongSection>(`/songs/${songId}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(section),
    });
  }

  async updateSectionById(songId: string, sectionId: string, section: Partial<SongSection>): Promise<void> {
    await this.ecrire(`/songs/${songId}/sections/${sectionId}`, 'PUT', section);
  }

  async deleteSectionById(songId: string, sectionId: string): Promise<void> {
    await this.ecrire(`/songs/${songId}/sections/${sectionId}`, 'DELETE');
  }

  // --- Band Cues ---

  async addCue(songId: string, cue: Partial<BandCue>): Promise<BandCue> {
    return this.fetch<BandCue>(`/songs/${songId}/cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cue),
    });
  }

  async updateCues(songId: string, cues: BandCue[]): Promise<void> {
    await this.ecrire(`/songs/${songId}/cues`, 'PUT', cues);
  }

  async updateCueById(songId: string, cueId: string, cue: Partial<BandCue>): Promise<void> {
    await this.ecrire(`/songs/${songId}/cues/${cueId}`, 'PUT', cue);
  }

  async deleteCueById(songId: string, cueId: string): Promise<void> {
    await this.ecrire(`/songs/${songId}/cues/${cueId}`, 'DELETE');
  }

  // --- Paroles ---

  /** Remplace toutes les paroles d'un chant. Passe par la file hors ligne. */
  async updateLyrics(songId: string, lyrics: LyricBlock[]): Promise<void> {
    await this.ecrire(`/songs/${songId}/lyrics`, 'PUT', lyrics);
  }

  /**
   * Convertit un fichier de paroles en blocs — sans rien enregistrer.
   *
   * Le serveur propose, l'éditeur dispose : l'analyse d'un texte libre se
   * trompe forcément quelque part, et c'est `updateLyrics` qui grave.
   */
  async importLyrics(songId: string, file: File): Promise<LyricBlock[]> {
    const formData = new FormData();
    formData.append('file', file);
    return this.fetch<LyricBlock[]>(`/songs/${songId}/lyrics/import`, {
      method: 'POST',
      body: formData,
    });
  }

  async redetectSections(songId: string): Promise<SongSection[]> {
    return this.fetch<SongSection[]>(`/songs/${songId}/sections/redetect`, {
      method: 'POST',
    });
  }

  // --- Grille rythmique ---

  /**
   * Pose une grille corrigée à la main.
   *
   * `source` n'est pas transmis : le serveur refuse toute autre valeur que
   * `manual` sur cette route, et c'est à lui de le décider — une grille qui
   * passe par là vient forcément d'une correction.
   */
  async updateBeatgrid(songId: string, beatgrid: BeatGridData): Promise<BeatGridData> {
    const { bpm, time_signature, beats, downbeats } = beatgrid;
    return this.fetch<BeatGridData>(`/songs/${songId}/beatgrid`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bpm, time_signature, beats, downbeats }),
    });
  }

  async redetectBeatgrid(songId: string): Promise<BeatGridData> {
    return this.fetch<BeatGridData>(`/songs/${songId}/beatgrid/redetect`, {
      method: 'POST',
    });
  }

  // --- Transcriptions ---

  /**
   * Ce que ce chant possède comme transcriptions, sans les données.
   *
   * Appelé au chargement de chaque chant : il faut que ce soit petit. Un chant
   * sans transcription — la quasi-totalité d'une bibliothèque existante — rend
   * une liste vide, ce qui n'est pas une erreur mais la réponse normale.
   */
  async getTranscriptions(songId: string): Promise<TranscriptionSummary[]> {
    return this.fetch<TranscriptionSummary[]>(`/songs/${songId}/transcriptions`);
  }

  /**
   * Une transcription entière. Appelée seulement quand on bascule dessus.
   *
   * Un 404 remonte comme une erreur ordinaire : l'appelant ne demande ceci
   * qu'après avoir vu la nature dans l'inventaire, donc une absence signale
   * vraiment quelque chose — une suppression concurrente, une base incohérente.
   */
  async getTranscription(
    songId: string,
    kind: TranscriptionKind,
  ): Promise<TranscriptionPayload> {
    return this.fetch<TranscriptionPayload>(`/songs/${songId}/transcriptions/${kind}`);
  }

  async redetectTranscription(
    songId: string,
    kind: TranscriptionKind,
  ): Promise<TranscriptionPayload> {
    return this.fetch<TranscriptionPayload>(
      `/songs/${songId}/transcriptions/${kind}/redetect`,
      { method: 'POST' },
    );
  }

  /**
   * Force la fondamentale de chaque accord détecté à la place de la basse
   * transcrite — un jugement humain, pas une redétection. Distinct de
   * `redetectTranscription('bass')` : celui-ci ne relance ni `pyin` ni
   * `crepe_notes`, il les remplace sans condition. Voir
   * `transcription_service.forcer_filet_accords`.
   */
  async forceBassChordFallback(songId: string): Promise<TranscriptionPayload> {
    return this.fetch<TranscriptionPayload>(
      `/songs/${songId}/transcriptions/bass/force-chords`,
      { method: 'POST' },
    );
  }

  /**
   * Enregistre une correction manuelle. Le serveur range toujours le résultat
   * en `source: 'manual'`, quelle que soit la provenance des données envoyées
   * — c'est le sens même de cet appel.
   */
  async putTranscription(
    songId: string,
    kind: TranscriptionKind,
    data: unknown,
    confidence: number | null,
  ): Promise<TranscriptionPayload> {
    return this.fetch<TranscriptionPayload>(`/songs/${songId}/transcriptions/${kind}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, confidence }),
    });
  }

  // --- File d'import ---

  async getJob(jobId: string): Promise<ImportJob> {
    return this.fetch<ImportJob>(`/jobs/${jobId}`);
  }

  /** La file complète : en attente et en cours, dans l'ordre de service. */
  async getJobs(): Promise<ImportJob[]> {
    return this.fetch<ImportJob[]>('/jobs');
  }

  /** Annule un import. Sans effet si la séparation vient de se terminer. */
  async cancelJob(jobId: string): Promise<{ cancelled: boolean; reason?: string }> {
    return this.fetch<{ cancelled: boolean; reason?: string }>(`/jobs/${jobId}`, {
      method: 'DELETE',
    });
  }

  // --- Bibliothèque (Library Export/Import) ---

  async exportLibrary(): Promise<Blob> {
    const response = await fetch(`${this.baseUrl}/library/export`);
    if (!response.ok) throw new Error("Erreur lors de l'export de la bibliothèque");
    return response.blob();
  }

  async importLibraryZip(file: File): Promise<ImportLibraryResult> {
    const formData = new FormData();
    formData.append('file', file);
    return this.fetch<ImportLibraryResult>('/library/import', {
      method: 'POST',
      body: formData,
    });
  }

  // --- Previews ---

  async createPreview(file: File, model: string, shifts: number, overlap: number): Promise<{ preview_id: string }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('model', model);
    formData.append('shifts', shifts.toString());
    formData.append('overlap', overlap.toString());

    return this.fetch<{ preview_id: string }>('/previews', {
      method: 'POST',
      body: formData,
    });
  }

  async getPreviewStatus(previewId: string): Promise<{ status: string; progress: number; error?: string }> {
    return this.fetch<{ status: string; progress: number; error?: string }>(`/previews/${previewId}/status`);
  }

  previewStemUrl(previewId: string, stemName: string): string {
    return `${this.baseUrl}/previews/${previewId}/stems/${stemName}.ogg`;
  }

  // --- Télécommande ---

  async getRemotePairing(): Promise<RemotePairing> {
    return this.fetch<RemotePairing>('/remote/pairing');
  }

  async rotateRemoteCode(): Promise<{ code: string }> {
    return this.fetch<{ code: string }>('/remote/pairing/rotate', { method: 'POST' });
  }

  // --- Pré-vol ---

  /**
   * Ce que seul le serveur peut constater : la place restante, et les stems
   * réellement présents sur le disque.
   */
  async getPreflight(): Promise<PreflightServeur> {
    return this.fetch<PreflightServeur>('/preflight');
  }

  /**
   * Les kits de batterie installés dans les données de l'utilisateur.
   *
   * Les kits embarqués n'y sont pas : le client les connaît déjà. Le typage
   * s'arrête à `unknown[]` volontairement — c'est `kitDepuisManifeste` qui
   * valide, parce que ces manifestes viennent de fichiers écrits à la main et
   * qu'un `Kit[]` déclaré ici serait une promesse que rien ne tient.
   */
  async getKits(): Promise<unknown[]> {
    return this.fetch<unknown[]>('/kits');
  }

  // --- Settings ---

  async getSettings(): Promise<Record<string, string>> {
    return this.fetch<Record<string, string>>('/settings');
  }

  async updateSettings(settings: Record<string, string>): Promise<Record<string, string>> {
    return this.fetch<Record<string, string>>('/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings }),
    });
  }

  async getPadFiles(): Promise<PadFile[]> {
    return this.fetch<PadFile[]>('/settings/pad-files');
  }

  async uploadPadFile(file: File, packId?: string, note?: string): Promise<PadFile> {
    const formData = new FormData();
    formData.append('file', file);
    if (packId) formData.append('pack_id', packId);
    if (note) formData.append('note', note);
    return this.fetch<PadFile>('/settings/pad-files', {
      method: 'POST',
      body: formData,
    });
  }

  async updatePadFile(fileId: string, updates: { note?: string; pack_id?: string }): Promise<PadFile> {
    return this.fetch<PadFile>(`/settings/pad-files/${fileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
  }

  async deletePadFile(fileId: string): Promise<void> {
    await this.fetch(`/settings/pad-files/${fileId}`, { method: 'DELETE' });
  }

  padFileAudioUrl(fileId: string): string {
    return `${this.baseUrl}/settings/pad-files/${fileId}/audio`;
  }

  // --- Pad Packs ---

  async getPadPacks(): Promise<PadPack[]> {
    return this.fetch<PadPack[]>('/settings/pad-packs');
  }

  async createPadPack(name: string): Promise<PadPack> {
    return this.fetch<PadPack>('/settings/pad-packs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  }

  async deletePadPack(packId: string): Promise<void> {
    await this.fetch(`/settings/pad-packs/${packId}`, { method: 'DELETE' });
  }

  async getPadPackFiles(packId: string): Promise<PadFile[]> {
    return this.fetch<PadFile[]>(`/settings/pad-packs/${packId}/files`);
  }

  // --- Programmes de culte ---

  async getProgrammes(): Promise<Programme[]> {
    return this.fetch<Programme[]>('/programmes');
  }

  async createProgramme(
    corps: { name?: string; steps?: Omit<ProgrammeStep, 'id'>[]; is_active?: boolean },
  ): Promise<Programme> {
    return this.fetch<Programme>('/programmes', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(corps),
    });
  }

  /**
   * Réécrit le nom et/ou la suite d'étapes.
   *
   * Les étapes partent toujours en entier : la liste est ordonnée, et la
   * modifier revient presque toujours à la réordonner.
   */
  async updateProgramme(
    programmeId: string,
    corps: { name?: string; steps?: ProgrammeStep[] },
  ): Promise<Programme> {
    return this.fetch<Programme>(`/programmes/${programmeId}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(corps),
    });
  }

  async activateProgramme(programmeId: string): Promise<Programme> {
    return this.fetch<Programme>(`/programmes/${programmeId}/active`, { method: 'PUT' });
  }

  /** Sort du mode programmé : toute la bibliothèque redevient jouable. */
  async deactivateProgrammes(): Promise<void> {
    await this.fetch('/programmes/active', { method: 'DELETE' });
  }

  async deleteProgramme(programmeId: string): Promise<void> {
    await this.fetch(`/programmes/${programmeId}`, { method: 'DELETE' });
  }

  // --- Moteur de séparation (composant optionnel) ---

  async getEngineStatus(): Promise<EngineStatus> {
    return this.fetch<EngineStatus>('/engine');
  }

  /**
   * Installe le moteur en suivant sa progression.
   *
   * `EventSource` ne sait faire que des GET, alors que l'installation est une
   * action : on lit donc le flux SSE à la main sur la réponse d'un POST. Le
   * découpage se fait sur la ligne vide qui sépare deux événements — un bloc
   * peut arriver en plusieurs morceaux, d'où le tampon.
   *
   * L'installation dure de longues minutes ; `signal` permet à l'appelant
   * d'abandonner l'écoute (fermeture de la fenêtre), sachant que cela
   * n'interrompt pas l'installation côté serveur.
   */
  async installEngine(
    onEvent: (event: EngineInstallEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/engine/install`, {
      method: 'POST',
      signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.detail || "L'installation n'a pas pu démarrer");
    }
    if (!response.body) {
      throw new Error('Le serveur ne diffuse pas la progression');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let separator = buffer.indexOf('\n\n');
      while (separator !== -1) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        separator = buffer.indexOf('\n\n');

        for (const line of block.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            onEvent(JSON.parse(line.slice(5).trim()));
          } catch {
            // Une ligne tronquée ne doit pas interrompre l'installation.
          }
        }
      }
    }
  }
}

export const api = new ApiClient();

/** Cadence des tentatives de renvoi tant qu'il reste quelque chose en attente. */
export const INTERVALLE_REJEU_MS = 15_000;

/**
 * Fait repartir les écritures en attente dès que c'est possible.
 *
 * Deux déclencheurs, parce qu'aucun des deux ne suffit : l'évènement `online`
 * du navigateur ne dit rien d'un serveur local arrêté puis relancé — la carte
 * réseau n'a jamais bougé — et une interrogation périodique seule mettrait
 * jusqu'à quinze secondes à réagir au retour d'un vrai réseau.
 *
 * L'appel initial n'est pas décoratif : après un crash, la file survit dans le
 * stockage et personne d'autre ne viendrait la vider.
 *
 * @returns la fonction qui débranche le rejeu.
 */
export function rejouerAuRetourDuReseau(
  intervalleMs: number = INTERVALLE_REJEU_MS,
): () => void {
  let enCours = false;

  const tenter = async (): Promise<void> => {
    if (enCours || api.ecrituresEnAttente() === 0) return;
    enCours = true;
    try {
      await api.rejouerLesEcritures();
    } finally {
      enCours = false;
    }
  };

  const horloge = setInterval(() => void tenter(), intervalleMs);
  const surRetour = () => void tenter();
  window.addEventListener('online', surRetour);
  void tenter();

  return () => {
    clearInterval(horloge);
    window.removeEventListener('online', surRetour);
  };
}
