import { statSync } from 'node:fs'
import type { DB } from '../db'
import { looksLikeMpv } from '../platform/mpvLocate'

// mpv picked by hand (« Choisir mpv… »), for installs Myflix cannot find on its own.
// Kept apart from the UI settings: only the file picker in the main process can set it.

const SETTING = 'mpv-path'

export function loadMpvPath(db: DB): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTING) as { value: string } | undefined
  return row?.value || null
}

/** Saves a picked file if it really is the mpv executable. */
export function saveMpvPath(db: DB, path: string, platform = process.platform): void {
  let isFile = false
  try {
    isFile = statSync(path).isFile()
  } catch {
    /* missing */
  }
  if (!isFile || !looksLikeMpv(path, platform)) {
    throw new Error(platform === 'win32' ? 'Choisis le fichier mpv.exe.' : 'Choisis le programme « mpv ».')
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(SETTING, path)
}
