/**
 * Asaph — Song Library (carousel + card grid + import modal).
 */

class SongLibrary {
  constructor() {
    this.songs = [];
    this.pollTimers = {};
    this.carouselTrack = document.getElementById('carousel-track');
    this.libraryGrid = document.getElementById('library-grid');
    this.libraryEmpty = document.getElementById('library-empty');

    // Modal elements
    this.modal = document.getElementById('import-modal');
    this.dropZone = document.getElementById('drop-zone');
    this.fileInput = document.getElementById('file-input');
    this.inputTitle = document.getElementById('input-title');
    this.inputArtist = document.getElementById('input-artist');
    this.btnConfirm = document.getElementById('btn-confirm-import');
    this.btnCancel = document.getElementById('btn-cancel-import');

    // Both import buttons (topbar in player, header in library)
    this.btnImport = document.getElementById('btn-import-lib');

    this.selectedFile = null;
    this._bindEvents();
  }

  _bindEvents() {
    if (this.btnImport) this.btnImport.addEventListener('click', () => this._openModal());
    this.btnCancel.addEventListener('click', () => this._closeModal());

    this.dropZone.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) this._selectFile(e.target.files[0]);
    });
    this.dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropZone.classList.add('modal__drop-zone--dragover');
    });
    this.dropZone.addEventListener('dragleave', () => {
      this.dropZone.classList.remove('modal__drop-zone--dragover');
    });
    this.dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropZone.classList.remove('modal__drop-zone--dragover');
      if (e.dataTransfer.files.length) this._selectFile(e.dataTransfer.files[0]);
    });

    this.btnConfirm.addEventListener('click', () => this._doImport());
  }

  _openModal() {
    this.selectedFile = null;
    this.fileInput.value = '';
    this.inputTitle.value = '';
    this.inputArtist.value = '';
    this.btnConfirm.disabled = true;
    this.dropZone.querySelector('div').textContent = 'Glissez un fichier ici';
    this.modal.classList.add('modal-overlay--visible');
  }

  _closeModal() {
    this.modal.classList.remove('modal-overlay--visible');
  }

  _selectFile(file) {
    this.selectedFile = file;
    this.dropZone.querySelector('div').textContent = file.name;
    this.btnConfirm.disabled = false;
    if (!this.inputTitle.value) {
      this.inputTitle.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ');
    }
  }

  async _doImport() {
    if (!this.selectedFile) return;
    this.btnConfirm.disabled = true;
    this.btnConfirm.textContent = 'Import en cours...';

    try {
      const { song_id, job_id } = await API.importSong(
        this.selectedFile, this.inputTitle.value, this.inputArtist.value
      );
      this._closeModal();
      this.btnConfirm.textContent = 'Importer';
      await this.refresh();
      this._pollJob(song_id, job_id);
    } catch (err) {
      console.error('Import error:', err);
      this.btnConfirm.textContent = 'Importer';
      this.btnConfirm.disabled = false;
    }
  }

  _pollJob(songId, jobId) {
    const poll = async () => {
      try {
        const job = await API.getJobStatus(jobId);
        await this.refresh();
        if (job.status === 'done' || job.status === 'error') {
          clearInterval(this.pollTimers[jobId]);
          delete this.pollTimers[jobId];
        }
      } catch (e) {
        clearInterval(this.pollTimers[jobId]);
        delete this.pollTimers[jobId];
        await this.refresh();
      }
    };
    this.pollTimers[jobId] = setInterval(poll, 2000);
    poll();
  }

  async refresh() {
    this.songs = await API.getSongs();
    this.renderCarousel();
    this.renderLibrary();
  }

  // =====================================================
  // Song Carousel (Prime-style horizontal thumbnails)
  // =====================================================

  renderCarousel() {
    if (!this.carouselTrack) return;
    this.carouselTrack.innerHTML = '';

    for (const song of this.songs) {
      const item = document.createElement('div');
      item.className = 'carousel-item';
      if (app.currentSongId === song.id) item.classList.add('carousel-item--active');

      const keyText = song.key || '';
      const detail = [keyText, song.bpm ? `${Math.round(song.bpm)}` : ''].filter(Boolean).join(' · ');

      let statusHtml = '';
      if (song.status !== 'ready' && song.status !== 'error') {
        statusHtml = `<span class="carousel-item__status">⏳</span>`;
      }

      // Generate a color based on the song title for the art placeholder
      const hue = this._stringToHue(song.title || 'song');
      const artStyle = `background: linear-gradient(135deg, hsl(${hue},40%,15%) 0%, hsl(${hue},50%,25%) 100%);`;

      item.innerHTML = `
        <div class="carousel-item__art" style="${artStyle}">
          <span style="opacity:0.6; font-size:16px;">♪</span>
        </div>
        <div class="carousel-item__info">
          <div class="carousel-item__title">${song.title || 'Sans titre'}</div>
          <div class="carousel-item__detail">${detail}${statusHtml ? ' ' + statusHtml : ''}</div>
        </div>`;

      if (song.status === 'ready') {
        item.addEventListener('click', () => app.loadSong(song));
      }

      this.carouselTrack.appendChild(item);
    }

    // Scroll active item into view
    const active = this.carouselTrack.querySelector('.carousel-item--active');
    if (active) active.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }

  _stringToHue(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return Math.abs(hash) % 360;
  }

  // =====================================================
  // Library view — Card Grid
  // =====================================================

  renderLibrary() {
    if (!this.libraryGrid) return;
    this.libraryGrid.innerHTML = '';

    if (this.songs.length === 0) {
      this.libraryEmpty.classList.add('library-empty--visible');
      return;
    }

    this.libraryEmpty.classList.remove('library-empty--visible');

    for (const song of this.songs) {
      const card = document.createElement('div');
      card.className = 'song-card';
      if (song.status !== 'ready') card.classList.add('song-card--processing');

      let badgeClass = '', badgeText = '';
      if (song.status === 'ready') {
        badgeClass = 'song-card__status-badge--ready';
        badgeText = 'Ready';
      } else if (song.status === 'error') {
        badgeClass = 'song-card__status-badge--error';
        badgeText = 'Erreur';
      } else {
        badgeClass = 'song-card__status-badge--processing';
        badgeText = song.status === 'separating' ? 'Separation...' : song.status === 'analyzing' ? 'Analyse...' : 'Import...';
      }

      let tagsHtml = '';
      if (song.key) tagsHtml += `<span class="song-card__tag song-card__tag--key">${song.key}</span>`;
      if (song.bpm) tagsHtml += `<span class="song-card__tag song-card__tag--bpm">${Math.round(song.bpm)} BPM</span>`;
      if (song.duration) tagsHtml += `<span class="song-card__tag">${formatTime(song.duration)}</span>`;

      const hue = this._stringToHue(song.title || 'song');

      card.innerHTML = `
        <div class="song-card__artwork" style="background: linear-gradient(135deg, hsl(${hue},40%,12%) 0%, hsl(${hue},50%,22%) 100%);">
          <span style="font-size:36px; opacity:0.3;">♪</span>
          <span class="song-card__status-badge ${badgeClass}">${badgeText}</span>
        </div>
        ${song.status !== 'ready' && song.status !== 'error' ? '<div class="song-card__progress"><div class="song-card__progress-fill" style="width:0%"></div></div>' : ''}
        <div class="song-card__body">
          <div class="song-card__title">${song.title || 'Sans titre'}</div>
          <div class="song-card__artist">${song.artist || ''}</div>
          ${tagsHtml ? `<div class="song-card__tags">${tagsHtml}</div>` : ''}
        </div>`;

      if (song.status === 'ready') {
        card.addEventListener('click', () => app.loadSong(song));
      }

      this.libraryGrid.appendChild(card);
    }
  }
}
