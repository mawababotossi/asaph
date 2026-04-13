/**
 * Asaph — Transport controls (Prime-style topbar integration).
 */

class Transport {
  constructor(player) {
    this.player = player;
    this.sectionBar = null;

    this.btnPlay = document.getElementById('btn-play');
    this.btnBackward = document.getElementById('btn-backward');
    this.btnForward = document.getElementById('btn-forward');
    this.btnPrevSection = document.getElementById('btn-prev-section');
    this.btnNextSection = document.getElementById('btn-next-section');
    this.btnLoop = document.getElementById('btn-loop');

    this._bindEvents();
    this._bindKeyboard();

    // Hook time updates
    this.player.onTimeUpdate = (t) => this._updateDisplay(t);
  }

  _bindEvents() {
    this.btnPlay.addEventListener('click', () => this.togglePlay());

    this.btnBackward.addEventListener('click', () => {
      this.player.seek(this.player.currentTime - 5);
    });

    this.btnForward.addEventListener('click', () => {
      this.player.seek(this.player.currentTime + 5);
    });

    this.btnPrevSection.addEventListener('click', () => {
      if (this.sectionBar) this.sectionBar.prev();
    });

    this.btnNextSection.addEventListener('click', () => {
      if (this.sectionBar) this.sectionBar.next();
    });

    this.btnLoop.addEventListener('click', () => this._toggleLoop());
  }

  _bindKeyboard() {
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          this.togglePlay();
          break;
        case 'ArrowLeft':
          this.player.seek(this.player.currentTime - 5);
          break;
        case 'ArrowRight':
          this.player.seek(this.player.currentTime + 5);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (this.player.masterGain) {
            this.player.masterGain.gain.value = Math.min(1, this.player.masterGain.gain.value + 0.05);
          }
          break;
        case 'ArrowDown':
          e.preventDefault();
          if (this.player.masterGain) {
            this.player.masterGain.gain.value = Math.max(0, this.player.masterGain.gain.value - 0.05);
          }
          break;
        case 'BracketLeft':
          if (this.sectionBar) this.sectionBar.prev();
          break;
        case 'BracketRight':
          if (this.sectionBar) this.sectionBar.next();
          break;
        default:
          if (e.key === 'L' && e.shiftKey) {
            if (this.sectionBar) {
              this.sectionBar.clearLoop();
              this.btnLoop.classList.remove('active');
            }
          } else if (e.key === 'l' || e.key === 'L') {
            this._toggleLoop();
          } else if (e.key >= '1' && e.key <= '6') {
            const names = Object.keys(this.player.stems);
            const idx = parseInt(e.key) - 1;
            if (idx < names.length) {
              if (e.shiftKey) {
                app.toggleSolo(names[idx]);
              } else {
                app.toggleMute(names[idx]);
              }
            }
          }
      }
    });
  }

  togglePlay() {
    if (!this.player.duration) return;
    if (this.player.playing) {
      this.player.pause();
      this.btnPlay.textContent = '▶';
    } else {
      this.player.play();
      this.btnPlay.textContent = '⏸';
    }
  }

  _toggleLoop() {
    if (!this.sectionBar) return;
    const looping = this.sectionBar.toggleLoop();
    this.btnLoop.classList.toggle('active', looping);
  }

  _updateDisplay(currentTime) {
    if (!this.player.playing) {
      this.btnPlay.textContent = '▶';
    }

    // Update section bar
    if (this.sectionBar) {
      this.sectionBar.update(currentTime);
    }

    // Update playhead + topbar meta
    app.updatePlayhead(currentTime);
    app.updateMetaTime(currentTime);
  }

  updateDuration() {
    // Duration is shown in topbar meta, updated by app.updateMetaTime
  }
}
