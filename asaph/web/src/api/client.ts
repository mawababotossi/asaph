import type { Song, ImportJob, FadeUpdate, MixerState, SongSection, BandCue, PadFile, PadPack, EngineStatus, EngineInstallEvent } from '../types';

/**
 * Couche API centralisée communiquant avec le backend FastAPI Asaph.
 */
class ApiClient {
  private baseUrl = '/api';

  private async fetch<T>(endpoint: string, options?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${endpoint}`, options);
    const data = await response.json();
    
    if (!response.ok) {
      throw new Error(data.detail || data.error || 'Erreur API');
    }
    
    return data;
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

  async importSong(file: File, title: string, artist: string, model: string = 'bs_roformer'): Promise<{ song_id: string; job_id: string }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', title);
    formData.append('artist', artist);
    formData.append('model', model);

    return this.fetch<{ song_id: string; job_id: string }>('/songs/import', {
      method: 'POST',
      body: formData,
    });
  }

  // --- Métadonnées Audio ---

  async updateMixerState(songId: string, mixerState: MixerState): Promise<void> {
    await this.fetch(`/songs/${songId}/mixer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mixerState),
    });
  }

  async updateFade(songId: string, fade: FadeUpdate): Promise<void> {
    await this.fetch(`/songs/${songId}/fade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fade),
    });
  }

  async updateSections(songId: string, sections: SongSection[]): Promise<void> {
    await this.fetch(`/songs/${songId}/sections`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sections),
    });
  }

  async addSection(songId: string, section: Partial<SongSection>): Promise<SongSection> {
    return this.fetch<SongSection>(`/songs/${songId}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(section),
    });
  }

  async updateSectionById(songId: string, sectionId: string, section: Partial<SongSection>): Promise<void> {
    await this.fetch(`/songs/${songId}/sections/${sectionId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(section),
    });
  }

  async deleteSectionById(songId: string, sectionId: string): Promise<void> {
    await this.fetch(`/songs/${songId}/sections/${sectionId}`, {
      method: 'DELETE',
    });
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
    await this.fetch(`/songs/${songId}/cues`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cues),
    });
  }

  async updateCueById(songId: string, cueId: string, cue: Partial<BandCue>): Promise<void> {
    await this.fetch(`/songs/${songId}/cues/${cueId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cue),
    });
  }

  async deleteCueById(songId: string, cueId: string): Promise<void> {
    await this.fetch(`/songs/${songId}/cues/${cueId}`, {
      method: 'DELETE',
    });
  }

  async redetectSections(songId: string): Promise<SongSection[]> {
    return this.fetch<SongSection[]>(`/songs/${songId}/sections/redetect`, {
      method: 'POST',
    });
  }

  // --- Jobs ---

  async getJob(jobId: string): Promise<ImportJob> {
    return this.fetch<ImportJob>(`/jobs/${jobId}`);
  }

  // --- Bibliothèque (Library Export/Import) ---

  async exportLibrary(): Promise<Blob> {
    const response = await fetch(`${this.baseUrl}/library/export`);
    if (!response.ok) throw new Error("Erreur lors de l'export de la bibliothèque");
    return response.blob();
  }

  async importLibraryZip(file: File): Promise<{ imported: number; songs: any[] }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.fetch<{ imported: number; songs: any[] }>('/library/import', {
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
