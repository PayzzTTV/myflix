import { promises as fs } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'

// Moving files to the system Trash (macOS) or Recycle Bin (Windows) and putting them back.
// On Windows the Recycle Bin renames what it holds, so putting an item back is left
// to the Explorer (« Restaurer »); everything OS-specific lives here.

export interface TrashedItem {
  original: string
  /** where the item landed in the Trash, when it could be located for sure */
  trashPath: string | null
  isDir: boolean
}

export type TrashFn = (path: string) => Promise<void>

async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p)
    return true
  } catch {
    return false
  }
}

/** Trash folder macOS uses for a path: ~/.Trash, or /Volumes/<disk>/.Trashes/<uid> on another disk. */
export function trashDirFor(path: string, home = homedir(), uid = userInfo().uid): string {
  const vol = /^\/Volumes\/[^/]+/.exec(path)
  if (vol && !(path + sep).startsWith(home + sep)) return join(vol[0], '.Trashes', String(uid))
  return join(home, '.Trash')
}

const electronTrash: TrashFn = async (p) => {
  const { shell } = await import('electron')
  await shell.trashItem(p)
}

/**
 * Moves a file or folder to the Trash (never deletes). The Trash cannot be listed
 * without Full Disk Access, but an item is found back by its exact name + inode.
 * If an item with the same name was already in the Trash, macOS renames ours:
 * then `trashPath` is null and putting it back is left to the Finder.
 */
export async function moveToTrash(
  path: string,
  opts: { trash?: TrashFn; trashDir?: string; platform?: string } = {}
): Promise<TrashedItem> {
  const st = await fs.lstat(path)
  if ((opts.platform ?? process.platform) === 'win32') {
    await (opts.trash ?? electronTrash)(path)
    return { original: path, trashPath: null, isDir: st.isDirectory() }
  }
  const candidate = join(opts.trashDir ?? trashDirFor(path), basename(path))
  const collision = await exists(candidate)
  await (opts.trash ?? electronTrash)(path)
  let trashPath: string | null = null
  if (!collision) {
    const t = await fs.lstat(candidate).catch(() => null)
    if (t && t.ino === st.ino && t.dev === st.dev) trashPath = candidate
  }
  return { original: path, trashPath, isDir: st.isDirectory() }
}

/** 'restored', or 'manual' when the user has to put it back from the Trash ("Remettre en place" / "Restaurer"). */
export async function restoreFromTrash(item: TrashedItem): Promise<'restored' | 'manual'> {
  if (!item.trashPath) return 'manual'
  if (await exists(item.original)) throw new Error('Un élément du même nom est déjà revenu à cet endroit.')
  try {
    await fs.mkdir(dirname(item.original), { recursive: true })
    await fs.rename(item.trashPath, item.original)
    return 'restored'
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new Error('Il n’est plus dans la Corbeille (elle a peut-être été vidée).')
    if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') return 'manual'
    throw err
  }
}

/** Opens the Finder on the item in the Trash (or on the Trash / Recycle Bin itself). */
export async function revealInTrash(item: TrashedItem): Promise<void> {
  if (process.platform === 'win32') {
    const { spawn } = await import('node:child_process')
    spawn('explorer.exe', ['shell:RecycleBinFolder'], { detached: true, stdio: 'ignore' }).unref()
    return
  }
  const { shell } = await import('electron')
  if (item.trashPath && (await exists(item.trashPath))) shell.showItemInFolder(item.trashPath)
  else await shell.openPath(trashDirFor(item.original))
}
