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

/** "1:02", "62", "1:02:03" -> seconds; null if not a time. */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return null
  return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
}

/** "2 sous-titres, 1 fichier nfo et 1 image" */
export function describeLeftovers(files: string[]): string {
  const groups: [RegExp, string, string][] = [
    [/\.(srt|ass|ssa|sub|idx|vtt|sup|smi)$/i, 'sous-titre', 'sous-titres'],
    [/\.nfo$/i, 'fichier nfo', 'fichiers nfo'],
    [/\.(jpe?g|png|gif|webp|bmp)$/i, 'image', 'images'],
    [/(sample|trailer)/i, 'extrait', 'extraits'],
    [/\.txt$/i, 'fichier texte', 'fichiers texte']
  ]
  const counts = new Map<string, [number, string, string]>()
  let other = 0
  for (const f of files) {
    const g = groups.find(([rx]) => rx.test(f))
    if (!g) other++
    else counts.set(g[1], [(counts.get(g[1])?.[0] ?? 0) + 1, g[1], g[2]])
  }
  const parts = [...counts.values()].map(([n, one, many]) => `${n} ${n > 1 ? many : one}`)
  if (other) parts.push(`${other} autre${other > 1 ? 's' : ''} fichier${other > 1 ? 's' : ''}`)
  if (!parts.length) return 'rien'
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`
}
