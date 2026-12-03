import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// "Nouvelle version disponible": the installed app knows the commit it was built from
// and the folder of its source code (both set at build time). When that folder has
// moved on to another commit, Myflix offers to rebuild itself with scripts/install-app.sh.
// Everything stays on this Mac: files are read directly (no git process, no network).

export interface BuildInfo {
  /** commit the app was built from (null: unknown, e.g. a DMG built elsewhere) */
  commit: string | null
  /** absolute path of the source folder at build time */
  sourceDir: string | null
}

export interface UpdateInfo {
  available: boolean
  /** short id of the newer commit, for display */
  latest: string | null
}

const RX_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

type Read = (path: string) => string | null
const readText: Read = (p) => {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return null
  }
}

/** Commit HEAD points to in a repository, read from .git without running git. */
export function readHeadCommit(repoDir: string, read: Read = readText): string | null {
  let gitDir = join(repoDir, '.git')
  const gitFile = read(gitDir) // worktrees: ".git" is a file "gitdir: <path>"
  if (gitFile?.startsWith('gitdir:')) gitDir = gitFile.slice(7).trim()
  const head = read(join(gitDir, 'HEAD'))?.trim()
  if (!head) return null
  if (RX_SHA.test(head)) return head // detached HEAD
  const ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1]
  if (!ref || ref.includes('..')) return null
  const loose = read(join(gitDir, ref))?.trim()
  if (loose && RX_SHA.test(loose)) return loose
  for (const line of (read(join(gitDir, 'packed-refs')) ?? '').split('\n')) {
    const [sha, name] = line.trim().split(' ')
    if (name === ref && sha && RX_SHA.test(sha)) return sha
  }
  return null
}

export function checkUpdate(info: BuildInfo, dismissed: string | null, read: Read = readText): UpdateInfo {
  if (!info.commit || !info.sourceDir) return { available: false, latest: null }
  const head = readHeadCommit(info.sourceDir, read)
  if (!head || head === info.commit || head === dismissed) return { available: false, latest: null }
  // the source folder must still hold the installer
  if (read(join(info.sourceDir, 'scripts', 'install-app.sh')) === null) return { available: false, latest: null }
  return { available: true, latest: head.slice(0, 7) }
}

/** Terminal script that runs the installer from the source folder. */
export function installCommand(sourceDir: string): string {
  const quoted = `'${sourceDir.replace(/'/g, `'\\''`)}'`
  return `#!/bin/zsh -l
cd ${quoted} || exit 1
zsh scripts/install-app.sh
echo
echo "Tu peux fermer cette fenêtre."
`
}
