import nodePath from 'node:path'

// Path comparisons that hold on both macOS ("/Volumes/Disque/Séries") and
// Windows ("D:\Séries", case-insensitive, drive roots end with a separator).

type PathMod = typeof nodePath.posix

const caseInsensitive = (p: PathMod): boolean => p.sep === '\\'
const key = (s: string, p: PathMod): string => (caseInsensitive(p) ? s.toLowerCase() : s)

/** Removes trailing separators, except on a root ("/", "D:\"). */
export function trimSep(path: string, p: PathMod = nodePath): string {
  if (p.parse(path).root === path) return path
  return path.replace(/[/\\]+$/, '') || p.sep
}

/** Normalized absolute folder path, as stored in the library. */
export function normalizeFolder(raw: string, p: PathMod = nodePath): string {
  return trimSep(p.normalize(raw), p)
}

export function samePath(a: string, b: string, p: PathMod = nodePath): boolean {
  return key(trimSep(a, p), p) === key(trimSep(b, p), p)
}

/** child is parent itself or anything below it. */
export function isInside(child: string, parent: string, p: PathMod = nodePath): boolean {
  if (samePath(child, parent, p)) return true
  return isStrictlyInside(child, parent, p)
}

/** child is below parent (never parent itself). */
export function isStrictlyInside(child: string, parent: string, p: PathMod = nodePath): boolean {
  const base = trimSep(parent, p)
  const prefix = base.endsWith(p.sep) ? base : base + p.sep
  const c = key(child, p)
  return c.startsWith(key(prefix, p)) && c.length > prefix.length
}
