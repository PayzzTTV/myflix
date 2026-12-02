export function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function episodeCode(season: number, episode: number, end?: number | null): string {
  return `S${pad(season)} · E${pad(episode)}${end ? `-${pad(end)}` : ''}`
}

/** "42 min", "1 h 05" */
export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return ''
  const m = Math.round(seconds / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${pad(m % 60)}`
}

/** "12:34" or "1:02:03" */
export function formatClock(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.floor(seconds ?? 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go`
  return `${Math.round(bytes / 1024 ** 2)} Mo`
}

/** Strips Electron's "Error invoking remote method ..." prefix. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': /, '').replace(/^\w*Error: /, '')
}

export function isMpvMissing(err: unknown): boolean {
  return String(err instanceof Error ? err.message : err).includes('MpvMissingError')
}

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}
