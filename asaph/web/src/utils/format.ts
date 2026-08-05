import type { SongStatus } from '../types'

/**
 * Libellés français des étapes de séparation, affichés à l'identique dans la
 * liste et le panneau de détails — un chant en cours ne doit pas montrer deux
 * mots différents pour le même état selon l'endroit où on le regarde.
 */
const SONG_STATUS_LABELS: Partial<Record<SongStatus, string>> = {
  importing: 'Import',
  separating: 'Séparation',
  analyzing: 'Analyse',
}

export function songStatusLabel(status: SongStatus): string {
  return SONG_STATUS_LABELS[status] ?? status
}

/**
 * Format duration in seconds to MM:SS format
 */
export function formatDuration(seconds: number): string {
  if (!seconds || seconds < 0) return '0:00'

  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)

  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/**
 * Format file size in bytes to human readable format
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B'

  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))

  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}
