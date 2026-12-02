import { DEFAULT_SETTINGS, type AppSettings } from '@shared/types'
import type { DB } from './db'

const KEY = 'app'

export function loadSettings(db: DB): AppSettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  if (!row) return { ...DEFAULT_SETTINGS }
  try {
    return sanitizeSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(row.value) })
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** Validates every field coming from the UI; unknown keys are dropped. */
export function sanitizeSettings(input: Record<string, unknown>): AppSettings {
  const d = DEFAULT_SETTINGS
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def)
  const int = (v: unknown, min: number, max: number, def: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def
  const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def)
  return {
    endActionDefault: oneOf(input.endActionDefault, ['keep', 'mark', 'trash'] as const, d.endActionDefault),
    countdownSeconds: int(input.countdownSeconds, 0, 60, d.countdownSeconds),
    stillWatchingAfter: int(input.stillWatchingAfter, 0, 50, d.stillWatchingAfter),
    confirmTrash: bool(input.confirmTrash, d.confirmTrash),
    audioPref: oneOf(input.audioPref, ['vf', 'vo'] as const, d.audioPref),
    subtitlePref: oneOf(input.subtitlePref, ['fr', 'en', 'none'] as const, d.subtitlePref),
    forcedSubsOnlyWithVF: bool(input.forcedSubsOnlyWithVF, d.forcedSubsOnlyWithVF),
    alwaysVOWithFrSubs: bool(input.alwaysVOWithFrSubs, d.alwaysVOWithFrSubs),
    minFileSizeMB: int(input.minFileSizeMB, 0, 5000, d.minFileSizeMB),
    tmdbBannerDismissed: bool(input.tmdbBannerDismissed, d.tmdbBannerDismissed)
  }
}

export function saveSettings(db: DB, patch: unknown): AppSettings {
  if (!patch || typeof patch !== 'object') throw new Error('Réglages invalides')
  const next = sanitizeSettings({ ...loadSettings(db), ...(patch as Record<string, unknown>) })
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    KEY,
    JSON.stringify(next)
  )
  return next
}
