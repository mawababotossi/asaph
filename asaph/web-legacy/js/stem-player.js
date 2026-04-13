/**
 * Asaph — Stem Player (Web Audio API).
 *
 * Gere le chargement et la lecture synchronisee de N stems.
 */

class StemPlayer {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.stems = {};        // { name: { buffer, source, gain, muted, solo, volume } }
    this.playing = false;
    this.startTime = 0;     // AudioContext time when started
    this.offset = 0;        // Position in the song (seconds)
    this.duration = 0;
    this._animFrame = null;
    this.onTimeUpdate = null; // callback(currentTime)
    this.loopStart = null;
    this.loopEnd = null;
  }

  /** Initialise l'AudioContext (doit etre appele apres un geste utilisateur). */
  _ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 48000 });
      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /** Charge tous les stems d'un chant. */
  async loadSong(songId, stemNames) {
    this._ensureContext();
    this.stop();
    this.stems = {};

    // Charger tous les stems en parallele
    const loads = stemNames.map(async (name) => {
      const url = API.stemUrl(songId, name);
      const res = await fetch(url);
      const arrayBuf = await res.arrayBuffer();
      const audioBuf = await this.ctx.decodeAudioData(arrayBuf);

      const gainNode = this.ctx.createGain();
      gainNode.connect(this.masterGain);

      this.stems[name] = {
        buffer: audioBuf,
        source: null,
        gain: gainNode,
        muted: false,
        solo: false,
        volume: 1.0,
      };
    });

    await Promise.all(loads);

    // Duree = duree du plus long stem
    this.duration = Math.max(...Object.values(this.stems).map(s => s.buffer.duration));
    this.offset = 0;
  }

  /** Demarre la lecture de tous les stems au meme instant. */
  play() {
    if (this.playing) return;
    this._ensureContext();

    for (const [name, stem] of Object.entries(this.stems)) {
      const source = this.ctx.createBufferSource();
      source.buffer = stem.buffer;
      source.connect(stem.gain);
      source.start(0, this.offset);
      stem.source = source;

      // Quand le premier stem finit, on arrete tout
      source.onended = () => {
        if (this.playing && this.currentTime >= this.duration - 0.1) {
          this.stop();
        }
      };
    }

    this.startTime = this.ctx.currentTime - this.offset;
    this.playing = true;
    this._trackTime();
  }

  /** Met en pause. */
  pause() {
    if (!this.playing) return;
    this.offset = this.currentTime;
    this._stopSources();
    this.playing = false;
    cancelAnimationFrame(this._animFrame);
  }

  /** Arrete completement. */
  stop() {
    this.offset = 0;
    this._stopSources();
    this.playing = false;
    cancelAnimationFrame(this._animFrame);
    if (this.onTimeUpdate) this.onTimeUpdate(0);
  }

  /** Seek a une position donnee (secondes). */
  seek(time) {
    const wasPlaying = this.playing;
    if (this.playing) {
      this._stopSources();
    }
    this.offset = Math.max(0, Math.min(time, this.duration));
    if (wasPlaying) {
      this.playing = false;
      this.play();
    }
    if (this.onTimeUpdate) this.onTimeUpdate(this.offset);
  }

  /** Position actuelle en secondes. */
  get currentTime() {
    if (!this.playing || !this.ctx) return this.offset;
    return this.ctx.currentTime - this.startTime;
  }

  /** Mute/unmute un stem. */
  toggleMute(name) {
    const stem = this.stems[name];
    if (!stem) return;
    stem.muted = !stem.muted;
    this._applyGains();
    return stem.muted;
  }

  /** Solo un stem (desactive les autres). */
  toggleSolo(name) {
    const stem = this.stems[name];
    if (!stem) return;
    stem.solo = !stem.solo;

    // Si on desactive le solo et qu'aucun autre n'est en solo, tout revient normal
    const anySolo = Object.values(this.stems).some(s => s.solo);
    if (!anySolo) {
      for (const s of Object.values(this.stems)) {
        s.solo = false;
      }
    }

    this._applyGains();
    return stem.solo;
  }

  /** Change le volume d'un stem (0.0 - 1.0). */
  setVolume(name, vol) {
    const stem = this.stems[name];
    if (!stem) return;
    stem.volume = vol;
    this._applyGains();
  }

  /** Active la boucle entre start et end (en secondes). */
  setLoop(start, end) {
    this.loopStart = start;
    this.loopEnd = end;
  }

  /** Desactive la boucle. */
  clearLoop() {
    this.loopStart = null;
    this.loopEnd = null;
  }

  /** Applique les gains en tenant compte de mute/solo/volume. */
  _applyGains() {
    const anySolo = Object.values(this.stems).some(s => s.solo);
    for (const [name, stem] of Object.entries(this.stems)) {
      let targetGain = stem.volume;
      if (stem.muted) targetGain = 0;
      if (anySolo && !stem.solo) targetGain = 0;
      stem.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.01);
    }
  }

  /** Arrete toutes les sources audio. */
  _stopSources() {
    for (const stem of Object.values(this.stems)) {
      if (stem.source) {
        try { stem.source.stop(); } catch (e) { /* ignore */ }
        stem.source = null;
      }
    }
  }

  /** Boucle de suivi du temps pour l'UI. */
  _trackTime() {
    if (!this.playing) return;
    const t = this.currentTime;

    // Check boucle
    if (this.loopEnd !== null && t >= this.loopEnd) {
      this.seek(this.loopStart);
      return; // seek relance _trackTime via play()
    }

    if (this.onTimeUpdate) {
      this.onTimeUpdate(t);
    }
    this._animFrame = requestAnimationFrame(() => this._trackTime());
  }
}
