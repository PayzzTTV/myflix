import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import { basename } from 'node:path'
import { osText } from '@shared/os'
import { isStrictlyInside as insideStrict } from '../platform/paths'
import type { AppSettings, EndAction, FolderProposal, TrashNotice, TrashState } from '@shared/types'
import type { TrashedItem } from '../platform/trash'
import type { ReleasedFile } from '../player/player'

/** Delay before acting on a released file, so mpv has really let go of it. */
export const RELEASE_DELAY_MS = 2500

export interface EndActionDeps {
  endActionFor(showKey: string): EndAction
  /** reachable library folder containing the path, or null */
  libraryRootOf(path: string): string | null
  /** what the last scan recorded for this path */
  fileRecord(path: string): { size: number; kind: 'episode' | 'movie' } | null
  rescan(): void
  /** path mpv has open right now */
  playingPath(): string | null
  /** mpv is running (we never interrupt playback with a dialog) */
  playerActive(): boolean
  osd(text: string): void
  settings(): AppSettings
  setConfirmTrash(value: boolean): void
  /** native confirmation; `keepAsking` is the "Me demander confirmation" checkbox */
  confirm(labels: string[]): Promise<{ accepted: boolean; keepAsking: boolean }>
  trash(path: string): Promise<TrashedItem>
  restore(item: TrashedItem): Promise<'restored' | 'manual'>
  reveal(item: TrashedItem): Promise<void>
  /** highest leftover folder (only sub-titles, nfo, images…) once `path` is gone */
  leftoverFolder(path: string, root: string): Promise<{ path: string; leftovers: string[] } | null>
  /** re-checked just before trashing a proposed folder */
  annexOnly(dir: string): Promise<string[] | null>
}

interface UndoEntry {
  label: string
  item: TrashedItem
}

function isStrictlyInside(child: string, parent: string): boolean {
  return insideStrict(child, parent)
}

/**
 * What happens to a finished episode: keep it, or move it to the macOS Trash
 * for shows set to "corbeille" — never during playback, only inside a library
 * folder, with confirmation (batched until mpv closes) and undo.
 * Emits 'state' (TrashState).
 */
export class EndActions extends EventEmitter {
  private queue: ReleasedFile[] = []
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private undoStack: UndoEntry[] = []
  private folders: FolderProposal[] = []
  private notice: TrashNotice | null = null
  private nextId = 1

  constructor(private readonly deps: EndActionDeps) {
    super()
  }

  get state(): TrashState {
    const last = this.undoStack[this.undoStack.length - 1]
    return {
      undo: last ? { label: last.label, count: this.undoStack.length } : null,
      notice: this.notice,
      folders: this.folders
    }
  }

  private emitState(): void {
    this.emit('state', this.state)
  }

  private say(kind: TrashNotice['kind'], text: string): void {
    this.notice = { id: this.nextId++, kind, text }
    this.emitState()
  }

  dismissNotice(): void {
    this.notice = null
    this.emitState()
  }

  // -------------------------------------------------------------------------
  // Finished episodes
  // -------------------------------------------------------------------------

  /** mpv let go of a file (next episode loaded, or window closed). */
  onReleased(r: ReleasedFile): void {
    if (r.target.kind !== 'episode' || !r.showKey || !r.watched) return
    if (this.deps.endActionFor(r.showKey) !== 'trash') return
    if (this.queue.some((q) => q.path === r.path)) return
    this.queue.push(r)
    this.schedule()
  }

  /** mpv closed: time to ask about the episodes waiting for a confirmation. */
  onPlayerClosed(): void {
    this.schedule(300)
  }

  private schedule(ms = RELEASE_DELAY_MS): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.process()
    }, ms)
  }

  /** Runs pending work now (tests). */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.process()
  }

  private async process(): Promise<void> {
    if (this.busy || !this.queue.length) return
    this.busy = true
    try {
      // Never the file being played (e.g. the user went back to it).
      const ready = this.queue.filter((q) => q.path !== this.deps.playingPath())
      if (!ready.length) return
      let keepAsking = this.deps.settings().confirmTrash
      if (keepAsking) {
        if (this.deps.playerActive()) return // asked when mpv closes, never over the video
        this.queue = this.queue.filter((q) => !ready.includes(q))
        const answer = await this.deps.confirm(ready.map((r) => r.label))
        keepAsking = answer.keepAsking
        if (!keepAsking) this.deps.setConfirmTrash(false)
        if (!answer.accepted) {
          this.say('kept', ready.length > 1 ? 'Les épisodes vus sont gardés.' : `${ready[0].label} est gardé.`)
          return
        }
      } else {
        this.queue = this.queue.filter((q) => !ready.includes(q))
      }
      const done: string[] = []
      for (const r of ready) if (await this.trashEpisode(r)) done.push(r.label)
      if (done.length) {
        this.deps.rescan()
        const text = done.length > 1 ? `${done.length} épisodes vus mis à la corbeille` : `${done[0]} mis à la corbeille`
        this.say('trashed', text)
        if (this.deps.playerActive()) this.deps.osd(text)
      }
    } finally {
      this.busy = false
      if (this.queue.some((q) => q.path !== this.deps.playingPath()) && !(this.deps.settings().confirmTrash && this.deps.playerActive())) this.schedule()
    }
  }

  /** Guard rails, then Trash. Returns false (with a notice) when anything looks wrong. */
  private async trashEpisode(r: ReleasedFile): Promise<boolean> {
    const fail = (why: string): false => {
      this.say('error', `${r.label} n’a pas été mis à la corbeille : ${why}`)
      return false
    }
    const root = this.deps.libraryRootOf(r.path)
    if (!root || !isStrictlyInside(r.path, root)) return fail('il n’est pas dans un dossier de la bibliothèque.')
    if (r.path === this.deps.playingPath()) return fail('il est en cours de lecture.')
    const rec = this.deps.fileRecord(r.path)
    if (!rec || rec.kind !== 'episode') return fail('il n’est plus reconnu comme un épisode.')
    const st = await fs.lstat(r.path).catch(() => null)
    if (!st) return false // already gone (moved by the user): nothing to do
    if (!st.isFile()) return fail('ce n’est pas un fichier vidéo.')
    if (st.size !== rec.size) return fail('le fichier a changé depuis l’analyse.')
    try {
      const item = await this.deps.trash(r.path)
      this.undoStack.push({ label: r.label, item })
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'erreur inconnue.')
    }
    await this.proposeFolder(r.path, root)
    return true
  }

  private async proposeFolder(removed: string, root: string): Promise<void> {
    const left = await this.deps.leftoverFolder(removed, root).catch(() => null)
    if (!left) return
    // A higher folder replaces the proposals inside it; a proposal already covering it wins.
    this.folders = this.folders.filter((f) => f.path !== left.path && !isStrictlyInside(f.path, left.path))
    if (!this.folders.some((f) => isStrictlyInside(left.path, f.path))) {
      this.folders.push({ id: this.nextId++, path: left.path, name: basename(left.path), leftovers: left.leftovers })
    }
    this.emitState()
  }

  // -------------------------------------------------------------------------
  // Leftover folders
  // -------------------------------------------------------------------------

  async answerFolder(id: number, trash: boolean): Promise<void> {
    const f = this.folders.find((x) => x.id === id)
    if (!f) return
    this.folders = this.folders.filter((x) => x.id !== id)
    if (!trash) {
      this.emitState()
      return
    }
    const root = this.deps.libraryRootOf(f.path)
    if (!root || !isStrictlyInside(f.path, root)) return this.say('error', `Le dossier « ${f.name} » n’est pas dans la bibliothèque : il est gardé.`)
    if (!(await this.deps.annexOnly(f.path))) return this.say('error', `Le dossier « ${f.name} » contient de nouveau une vidéo : il est gardé.`)
    const playing = this.deps.playingPath()
    if (playing && isStrictlyInside(playing, f.path)) return this.say('error', `Le dossier « ${f.name} » est en cours de lecture : il est gardé.`)
    try {
      const item = await this.deps.trash(f.path)
      this.undoStack.push({ label: `le dossier « ${f.name} »`, item })
      this.deps.rescan()
      this.say('trashed', `Dossier « ${f.name} » mis à la corbeille`)
    } catch (err) {
      this.say('error', `Le dossier « ${f.name} » n’a pas été mis à la corbeille : ${err instanceof Error ? err.message : 'erreur inconnue.'}`)
    }
  }

  // -------------------------------------------------------------------------
  // Undo (as long as the app is open)
  // -------------------------------------------------------------------------

  async undo(): Promise<void> {
    const last = this.undoStack.pop()
    if (!last) {
      this.say('error', 'Rien à annuler.')
      return
    }
    try {
      const res = await this.deps.restore(last.item)
      if (res === 'restored') {
        this.folders = this.folders.filter((f) => !isStrictlyInside(last.item.original, f.path))
        this.deps.rescan()
        this.say('restored', `${capitalize(last.label)} est revenu à sa place.`)
      } else {
        await this.deps.reveal(last.item).catch(() => undefined)
        this.say('manual', `Pour remettre ${last.label} à sa place : dans la Corbeille, clic droit dessus puis ${osText(process.platform).restoreAction}.`)
      }
    } catch (err) {
      this.say('error', `Impossible de remettre ${last.label} à sa place : ${err instanceof Error ? err.message : 'erreur inconnue.'}`)
    }
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
