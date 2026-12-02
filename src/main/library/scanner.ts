import { promises as fs, type Dirent } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import { VIDEO_EXTENSIONS } from './parser'

export interface ScannedFile {
  /** absolute path */
  path: string
  /** path relative to the library root, with '/' separators */
  relPath: string
  size: number
  mtimeMs: number
  /** stable identity across moves/renames of folders: "<file name>|<size>" */
  fingerprint: string
}

export interface ScanOptions {
  /** files smaller than this are ignored unless they are the only video in their folder */
  minSizeBytes?: number
  /** a file modified less than this long ago is considered still downloading */
  settleMs?: number
  now?: number
}

export interface ScanResult {
  files: ScannedFile[]
  /** videos skipped because they are still being written/downloaded */
  inProgress: string[]
}

const SKIPPED_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', 'lost+found'])
const SAMPLE_DIR = /^(samples?|trailers?)$/i
const SAMPLE_FILE = /(?:^|[ ._\-[(])(sample|trailer)(?:[ ._\-\])]|$)/i
/** Download clients' "still downloading" side files, keyed by the extension appended to the video name. */
const PARTIAL_SUFFIXES = ['.aria2', '.part', '.!qb', '.!ut', '.crdownload', '.download']

export const DEFAULT_MIN_SIZE = 50 * 1024 * 1024
export const DEFAULT_SETTLE_MS = 60_000

export function isVideoFileName(name: string): boolean {
  if (name.startsWith('.')) return false
  return VIDEO_EXTENSIONS.has(extname(name).slice(1).toLowerCase())
}

export function isSampleName(name: string): boolean {
  return SAMPLE_FILE.test(name)
}

/**
 * Recursively walks a library root and returns candidate video files.
 * Never modifies anything. Symlinked directories are not followed (avoids loops).
 */
export async function scanLibraryFolder(root: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const minSize = opts.minSizeBytes ?? DEFAULT_MIN_SIZE
  const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS
  const now = opts.now ?? Date.now()
  const files: ScannedFile[] = []
  const inProgress: string[] = []
  const stack: string[] = [root]

  while (stack.length) {
    const dir = stack.pop()!
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue // permission denied, vanished folder...
    }
    const names = new Set(entries.map((e) => e.name.toLowerCase()))
    const videos: { name: string; size: number; mtimeMs: number }[] = []

    for (const e of entries) {
      const name = e.name
      if (name.startsWith('.')) continue // hidden files/dirs, AppleDouble "._" files
      if (e.isDirectory()) {
        const lower = name.toLowerCase()
        if (SKIPPED_DIRS.has(lower) || SAMPLE_DIR.test(name) || lower.endsWith('.download')) continue
        stack.push(join(dir, name))
        continue
      }
      if (!(e.isFile() || e.isSymbolicLink())) continue
      if (!isVideoFileName(name) || isSampleName(name)) continue
      const full = join(dir, name)
      if (PARTIAL_SUFFIXES.some((s) => names.has((name + s).toLowerCase()))) {
        inProgress.push(full)
        continue
      }
      try {
        const st = await fs.stat(full)
        if (!st.isFile()) continue
        if (now - st.mtimeMs < settleMs) {
          inProgress.push(full)
          continue
        }
        videos.push({ name, size: st.size, mtimeMs: st.mtimeMs })
      } catch {
        continue
      }
    }

    for (const v of videos) {
      const isTs = extname(v.name).toLowerCase() === '.ts'
      const onlyVideo = videos.length === 1
      // ".ts" is also TypeScript: never accept small .ts files.
      if (v.size < minSize && (isTs || !onlyVideo)) continue
      if (v.size === 0) continue
      const full = join(dir, v.name)
      files.push({
        path: full,
        relPath: relative(root, full).split('\\').join('/'),
        size: v.size,
        mtimeMs: Math.round(v.mtimeMs),
        fingerprint: `${basename(v.name)}|${v.size}`
      })
    }
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath, 'fr', { numeric: true }))
  return { files, inProgress }
}
