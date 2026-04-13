/**
 * Asaph — Client API REST.
 */

const API = {
  async importSong(file, title = '', artist = '') {
    const form = new FormData();
    form.append('file', file);
    if (title) form.append('title', title);
    if (artist) form.append('artist', artist);
    const res = await fetch('/api/songs/import', { method: 'POST', body: form });
    if (!res.ok) throw new Error(`Import failed: ${res.status}`);
    return res.json();
  },

  async getSongs() {
    const res = await fetch('/api/songs');
    return res.json();
  },

  async getSong(id) {
    const res = await fetch(`/api/songs/${id}`);
    if (!res.ok) throw new Error(`Song not found: ${id}`);
    return res.json();
  },

  async getJobStatus(jobId) {
    const res = await fetch(`/api/jobs/${jobId}`);
    if (!res.ok) throw new Error(`Job not found: ${jobId}`);
    return res.json();
  },

  async deleteSong(id) {
    const res = await fetch(`/api/songs/${id}`, { method: 'DELETE' });
    return res.json();
  },

  stemUrl(songId, stemName) {
    return `/api/songs/${songId}/stems/${stemName}.wav`;
  },
};
