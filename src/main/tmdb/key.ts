import { safeStorage } from 'electron'
import type { DB } from '../db'

// The TMDB key is encrypted with safeStorage (macOS Keychain) before it touches the
// database; it is never stored in clear text, logged, or sent to the UI.

const SETTING = 'tmdb-key'

export function loadTmdbKey(db: DB): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTING) as { value: string } | undefined
  if (!row || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(row.value, 'base64')) || null
  } catch {
    return null
  }
}

export function saveTmdbKey(db: DB, key: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Le chiffrement du système n’est pas disponible : la clé ne peut pas être enregistrée de façon sûre.')
  }
  const value = safeStorage.encryptString(key).toString('base64')
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(SETTING, value)
}

export function clearTmdbKey(db: DB): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(SETTING)
}

/** Light sanity check before calling TMDB: v3 key (32 hex) or v4 read access token (JWT). */
export function looksLikeTmdbKey(k: string): boolean {
  return /^[a-f0-9]{32}$/i.test(k) || /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(k)
}
