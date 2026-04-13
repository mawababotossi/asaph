/**
 * Asaph — Application controller (Prime-style mixer).
 */

const app = {
  player: null,
  transport: null,
  sectionBar: null,
  library: null,
  currentSongId: null,
  currentView: 'player',

  async init() {
    this.player = new StemPlayer();
    this.transport = new Transport(this.player);
    this.sectionBar = new SectionBar(
      this.player,
      document.getElementById('section-bar')
    );
    this.transport.sectionBar = this.sectionBar;
    this.sectionBar.onSectionsChanged = (sections) => this._saveSections(sections);

    this.library = new SongLibrary();

    // Bind view tabs
    document.getElementById('tab-library').addEventListener('click', () => this.switchView('library'));
    document.getElementById('tab-player').addEventListener('click', () => this.switchView('player'));

    // Master fader
    const masterFader = document.getElementById('master-fader');
    if (masterFader) {
      masterFader.addEventListener('input', (e) => {
        const vol = parseInt(e.target.value) / 100;
        if (this.player.masterGain) {
          this.player.masterGain.gain.setTargetAtTime(vol, this.player.ctx.currentTime, 0.01);
        }
        this._updateFaderFill('master-fader-fill', e.target.value);
      });
    }

    // Master mute
    const masterMute = document.getElementById('master-mute');
    if (masterMute) {
      masterMute._muted = false;
      masterMute.addEventListener('click', () => {
        masterMute._muted = !masterMute._muted;
        masterMute.classList.toggle('active', masterMute._muted);
        if (this.player.masterGain) {
          this.player.masterGain.gain.setTargetAtTime(
            masterMute._muted ? 0 : masterFader.value / 100,
            this.player.ctx.currentTime, 0.01
          );
        }
      });
    }

    // Waveform seek (click to seek)
    const waveformSeek = document.getElementById('waveform-seek');
    if (waveformSeek) {
      waveformSeek.addEventListener('click', (e) => {
        if (!this.player.duration) return;
        const rect = waveformSeek.getBoundingClientRect();
        const pct = (e.clientX - rect.left) / rect.width;
        this.player.seek(pct * this.player.duration);
      });
    }

    // Load songs
    await this.library.refresh();
  },

  switchView(view) {
    this.currentView = view;
    const viewPlayer = document.getElementById('view-player');
    const viewLibrary = document.getElementById('view-library');
    const tabPlayer = document.getElementById('tab-player');
    const tabLibrary = document.getElementById('tab-library');

    if (view === 'library') {
      viewPlayer.style.display = 'none';
      viewLibrary.style.display = '';
      tabLibrary.classList.add('tab-btn--active');
      tabPlayer.classList.remove('tab-btn--active');
    } else {
      viewPlayer.style.display = '';
      viewLibrary.style.display = 'none';
      tabPlayer.classList.add('tab-btn--active');
      tabLibrary.classList.remove('tab-btn--active');
    }
  },

  async loadSong(song) {
    this.currentSongId = song.id;

    // Switch to player view
    this.switchView('player');

    // Show player content, hide empty state
    document.getElementById('player-empty').style.display = 'none';
    const content = document.getElementById('player-content');
    content.style.display = 'flex';

    // Update topbar meta
    document.getElementById('meta-bpm').textContent = song.bpm ? Math.round(song.bpm) : '—';
    document.getElementById('meta-key').textContent = song.key || '—';
    document.getElementById('meta-time-range').textContent = `0:00 / ${formatTime(song.duration)}`;
    document.getElementById('meta-time-current').textContent = '0:00';

    // Load stems
    await this.player.loadSong(song.id, song.stems);
    this.transport.updateDuration();

    // Render mixer channels
    this._renderMixer(song.stems);

    // Render master waveform
    this._renderMasterWaveform();

    // Load sections
    this.sectionBar.setSections(song.sections || []);
    this._renderWaveformSections(song.sections || []);
    document.getElementById('btn-loop').classList.remove('active');

    // Update carousel active state
    this.library.renderCarousel();
  },

  /** Render vertical mixer channels (Prime style). */
  _renderMixer(stemNames) {
    const container = document.getElementById('mixer-channels');
    container.innerHTML = '';

    for (const name of stemNames) {
      const color = stemColor(name);

      const channel = document.createElement('div');
      channel.className = 'channel';
      channel.id = `channel-${name}`;

      channel.innerHTML = `
        <div class="channel__top">
          <button class="channel__solo-btn" data-stem="${name}" title="Solo">S</button>
          <button class="channel__mute-btn" data-stem="${name}" title="Mute">M</button>
        </div>
        <canvas class="channel__waveform" id="ch-waveform-${name}"></canvas>
        <div class="fader-track">
          <input type="range" class="fader" data-stem="${name}"
                 min="0" max="100" value="100" orient="vertical">
          <div class="fader-track__fill" id="fader-fill-${name}" style="background:${color};height:100%"></div>
        </div>
        <span class="channel__label" style="color:${color}">${name}</span>`;

      // Events
      const soloBtn = channel.querySelector('.channel__solo-btn');
      const muteBtn = channel.querySelector('.channel__mute-btn');
      const fader = channel.querySelector('.fader');

      soloBtn.addEventListener('click', () => this.toggleSolo(name));
      muteBtn.addEventListener('click', () => this.toggleMute(name));
      fader.addEventListener('input', (e) => {
        const vol = parseInt(e.target.value) / 100;
        this.player.setVolume(name, vol);
        this._updateFaderFill(`fader-fill-${name}`, e.target.value);
      });

      container.appendChild(channel);

      // Draw mini waveform
      const canvas = channel.querySelector('canvas');
      const stem = this.player.stems[name];
      if (stem && stem.buffer) {
        WaveformRenderer.draw(canvas, stem.buffer, color);
      }
    }

    // Init master fader fill
    this._updateFaderFill('master-fader-fill', 100);
  },

  _updateFaderFill(id, value) {
    const fill = document.getElementById(id);
    if (fill) fill.style.height = `${value}%`;
  },

  _renderMasterWaveform() {
    const canvas = document.getElementById('master-waveform-canvas');
    if (!canvas) return;

    const stems = Object.values(this.player.stems);
    if (stems.length === 0) return;
    WaveformRenderer.drawMaster(canvas, stems.map(s => s.buffer), this.player.duration);
  },

  _renderWaveformSections(sections) {
    const container = document.getElementById('waveform-sections');
    if (!container) return;
    container.innerHTML = '';

    const duration = this.player.duration;
    if (!duration) return;

    for (const s of sections) {
      if (s.start <= 0) continue;
      const mark = document.createElement('div');
      mark.className = 'master-waveform__section-mark';
      mark.style.left = `${(s.start / duration) * 100}%`;
      container.appendChild(mark);
    }
  },

  updatePlayhead(currentTime) {
    const playhead = document.getElementById('playhead');
    if (!playhead || !this.player.duration) return;
    playhead.style.left = `${(currentTime / this.player.duration) * 100}%`;
  },

  updateMetaTime(currentTime) {
    const timer = document.getElementById('meta-time-current');
    if (timer) timer.textContent = formatTime(currentTime);
    const range = document.getElementById('meta-time-range');
    if (range) range.textContent = `${formatTime(currentTime)} / ${formatTime(this.player.duration)}`;
  },

  async _saveSections(sections) {
    if (!this.currentSongId) return;
    try {
      await fetch(`/api/songs/${this.currentSongId}/sections`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sections),
      });
    } catch (err) {
      console.error('Erreur sauvegarde sections:', err);
    }
  },

  toggleMute(name) {
    const muted = this.player.toggleMute(name);
    const channel = document.getElementById(`channel-${name}`);
    if (!channel) return;
    const btn = channel.querySelector('.channel__mute-btn');
    btn.classList.toggle('active', muted);
  },

  toggleSolo(name) {
    this.player.toggleSolo(name);
    for (const [n, stem] of Object.entries(this.player.stems)) {
      const channel = document.getElementById(`channel-${n}`);
      if (!channel) continue;
      const btn = channel.querySelector('.channel__solo-btn');
      btn.classList.toggle('active', stem.solo);
    }
  },
};

document.addEventListener('DOMContentLoaded', () => app.init());
