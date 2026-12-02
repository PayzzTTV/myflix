import { promises as fs } from 'node:fs'
import { dirname, extname, join, relative, sep } from 'node:path'

/** Files that come with a download but are useless once the video is gone. */
const ANNEX_EXTENSIONS = new Set([
  'nfo', 'srt', 'ass', 'ssa', 'sub', 'idx', 'vtt', 'sup', 'smi',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp',
  'txt', 'url', 'sfv', 'md5', 'sha1', 'nzb', 'torrent', 'db', 'xml', 'htm', 'html'
])
const RX_SAMPLE = /(^|[^a-z])(sample|trailer)([^a-z]|$)/i
const MAX_ENTRIES = 200
const MAX_DEPTH = 3

export function isAnnexFile(name: string): boolean {
  if (name.startsWith('.')) return true // .DS_Store & co
  if (RX_SAMPLE.test(name)) return true
  return ANNEX_EXTENSIONS.has(extname(name).slice(1).toLowerCase())
}

/**
 * Lists what is left in `dir` if it only holds annex files (sub-titles, nfo,
 * images, samples…), or returns null as soon as something else is found.
 */
export async function annexOnlyContent(dir: string): Promise<string[] | null> {
  const found: string[] = []
  const walk = async (d: string, depth: number): Promise<boolean> => {
    let entries
    try {
      entries = await fs.readdir(d, { withFileTypes: true })
    } catch {
      return false
    }
    for (const e of entries) {
      if (found.length > MAX_ENTRIES) return false
      const p = join(d, e.name)
      if (e.isDirectory()) {
        if (depth >= MAX_DEPTH || !(await walk(p, depth + 1))) return false
      } else if (e.isFile() || e.isSymbolicLink()) {
        if (!isAnnexFile(e.name)) return false
        if (!e.name.startsWith('.')) found.push(relative(dir, p))
      } else return false
    }
    return true
  }
  return (await walk(dir, 0)) ? found.sort() : null
}

/**
 * Folder to propose for the Trash once `removedPath` is gone: the highest
 * folder strictly inside the library root that holds nothing but annex files.
 */
export async function leftoverFolder(removedPath: string, libraryRoot: string): Promise<{ path: string; leftovers: string[] } | null> {
  const root = libraryRoot.endsWith(sep) ? libraryRoot.slice(0, -1) : libraryRoot
  let dir = dirname(removedPath)
  let best: { path: string; leftovers: string[] } | null = null
  while (dir !== root && dir.startsWith(root + sep)) {
    const left = await annexOnlyContent(dir)
    if (!left) break
    best = { path: dir, leftovers: left }
    dir = dirname(dir)
  }
  return best
}
