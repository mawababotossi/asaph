/**
 * Asaph — Section Bar component.
 *
 * Affiche les sections detectees comme des blocs colores proportionnels.
 * Permet la navigation, la boucle et le renommage.
 */

class SectionBar {
  constructor(player, container) {
    this.player = player;
    this.container = container;
    this.sections = [];
    this.currentIndex = -1;
    this.looping = false;
    this.onSectionsChanged = null; // callback(sections) pour sauvegarder
  }

  /** Couleurs pour les sections (cycle). */
  static COLORS = [
    '#4a9eff', '#ff6b6b', '#4aff7a', '#ffa94a',
    '#c084fc', '#94a3b8', '#f472b6', '#22d3ee',
    '#a3e635', '#fb923c',
  ];

  /** Recoit les sections du backend. */
  setSections(sections) {
    this.sections = sections || [];
    this.currentIndex = -1;
    this.looping = false;
    this.player.clearLoop();
    this.render();
  }

  /** Dessine les blocs colores dans le conteneur. */
  render() {
    this.container.innerHTML = '';
    if (!this.sections.length) {
      this.container.style.display = 'none';
      return;
    }

    this.container.style.display = 'flex';
    const totalDuration = this.sections[this.sections.length - 1].end - this.sections[0].start;
    if (totalDuration <= 0) return;

    for (let i = 0; i < this.sections.length; i++) {
      const s = this.sections[i];
      const widthPct = ((s.end - s.start) / totalDuration) * 100;
      const color = SectionBar.COLORS[i % SectionBar.COLORS.length];

      const block = document.createElement('div');
      block.className = 'section-block';
      if (i === this.currentIndex) block.classList.add('section-block--active');
      block.style.width = `${widthPct}%`;
      block.style.setProperty('--section-color', color);
      block.dataset.index = i;

      const label = document.createElement('span');
      label.className = 'section-block__label';
      label.textContent = s.label;
      block.appendChild(label);

      const time = document.createElement('span');
      time.className = 'section-block__time';
      time.textContent = formatTime(s.start);
      block.appendChild(time);

      // Clic = jump
      block.addEventListener('click', () => this.jumpTo(i));

      // Double-clic = renommer
      block.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this._startRename(i, label);
      });

      this.container.appendChild(block);
    }

    // Indicateur de boucle
    this._updateLoopIndicator();
  }

  /** Met a jour la section courante en fonction du temps. */
  update(currentTime) {
    let newIndex = -1;
    for (let i = 0; i < this.sections.length; i++) {
      if (currentTime >= this.sections[i].start && currentTime < this.sections[i].end) {
        newIndex = i;
        break;
      }
    }
    // Si on est exactement a la fin de la derniere section
    if (newIndex === -1 && this.sections.length > 0) {
      const last = this.sections[this.sections.length - 1];
      if (currentTime >= last.start) newIndex = this.sections.length - 1;
    }

    if (newIndex !== this.currentIndex) {
      this.currentIndex = newIndex;
      // Mettre a jour les classes active
      const blocks = this.container.querySelectorAll('.section-block');
      blocks.forEach((b, i) => b.classList.toggle('section-block--active', i === newIndex));
    }
  }

  /** Seek au debut de la section a l'index donne. */
  jumpTo(index) {
    if (index < 0 || index >= this.sections.length) return;
    this.player.seek(this.sections[index].start);

    // Si boucle active, mettre a jour les bornes
    if (this.looping) {
      this.player.setLoop(this.sections[index].start, this.sections[index].end);
    }
  }

  /** Section suivante. */
  next() {
    if (!this.sections.length) return;
    const nextIdx = Math.min(this.currentIndex + 1, this.sections.length - 1);
    this.jumpTo(nextIdx);
  }

  /** Section precedente. */
  prev() {
    if (!this.sections.length) return;
    const prevIdx = Math.max(this.currentIndex - 1, 0);
    this.jumpTo(prevIdx);
  }

  /** Active/desactive la boucle sur la section courante. */
  toggleLoop() {
    if (this.currentIndex < 0) return;

    this.looping = !this.looping;
    if (this.looping) {
      const s = this.sections[this.currentIndex];
      this.player.setLoop(s.start, s.end);
    } else {
      this.player.clearLoop();
    }
    this._updateLoopIndicator();
    return this.looping;
  }

  /** Desactive la boucle. */
  clearLoop() {
    this.looping = false;
    this.player.clearLoop();
    this._updateLoopIndicator();
  }

  /** Met a jour l'indicateur visuel de boucle. */
  _updateLoopIndicator() {
    const blocks = this.container.querySelectorAll('.section-block');
    blocks.forEach((b, i) => {
      b.classList.toggle('section-block--looping', this.looping && i === this.currentIndex);
    });
  }

  /** Demarre l'edition inline du label d'une section. */
  _startRename(index, labelEl) {
    const section = this.sections[index];
    const input = document.createElement('input');
    input.className = 'section-block__rename';
    input.type = 'text';
    input.value = section.label;
    input.maxLength = 30;

    labelEl.replaceWith(input);
    input.focus();
    input.select();

    const finish = () => {
      const newLabel = input.value.trim() || section.label;
      section.label = newLabel;

      const span = document.createElement('span');
      span.className = 'section-block__label';
      span.textContent = newLabel;
      input.replaceWith(span);

      // Double-clic pour re-editer
      span.parentElement.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this._startRename(index, span);
      });

      // Notifier pour sauvegarde
      if (this.onSectionsChanged) {
        this.onSectionsChanged(this.sections);
      }
    };

    input.addEventListener('blur', finish);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') {
        input.value = section.label;
        input.blur();
      }
    });
  }
}
