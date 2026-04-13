/**
 * Asaph — Helpers utilitaires.
 */

/** Formate des secondes en "M:SS". */
function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Couleur associee a un stem. */
function stemColor(name) {
  const colors = {
    vocals: '#4a9eff',
    drums:  '#ff6b6b',
    bass:   '#4aff7a',
    guitar: '#ffa94a',
    piano:  '#c084fc',
    other:  '#94a3b8',
  };
  return colors[name] || '#94a3b8';
}

/** Emoji associe a un stem. */
function stemEmoji(name) {
  const emojis = {
    vocals: '🎤',
    drums:  '🥁',
    bass:   '🎸',
    guitar: '🎸',
    piano:  '🎹',
    other:  '🎶',
  };
  return emojis[name] || '🎶';
}
