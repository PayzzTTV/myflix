import { EventEmitter } from 'node:events'
import { promises as fs, watch, type FSWatcher } from 'node:fs'
import { basename, dirname, isAbsolute, normalize } from 'node:path'
import { isStrictlyInside, normalizeFolder, samePath } from '../platform/paths'
import type {
  AppSettings,
  Correction,
  EndAction,
  EpisodeItem,
  FileCorrection,
  FileInfo,
  LibraryFolder,
  LibrarySnapshot,
  MovieSummary,
  PlayTarget,
  ReviewItem,
  ReviewReason,
  ScanStatus,
  ShowCorrection,
  ShowDetail,
  ShowPrefs,
  ShowPrefsPatch,
  ShowSummary
} from '@shared/types'
import type { DB } from '../db'
import { homedir } from 'node:os'
import { classify, rankFiles, showKeyFor, type Corrections } from './classify'
import { isGenericFolder, matchEpisode, matchSeasonFolder } from './parser'
import { computeNextUp } from './progress'
import { makeIntroMarkers } from '../player/intro'
import { readEpisodeMetas, readItemMetas, type MetaItem } from '../tmdb/metadata'
import { DEFAULT_SETTLE_MS, scanLibraryFolder, type ScannedFile } from './scanner'
import { osText } from '@shared/os'

interface FolderRow {
  id: number
  path: string
  added_at: number
  last_scan_at: number | null
  online: number
}

interface FileRow {
  id: number
  path: string
  folder_id: number
  rel_path: string
  fingerprint: string
  size: number
  mtime: number
  present: number
  kind: 'episode' | 'movie'
  show_key: string | null
  season: number | null
  episode: number | null
  episode_end: number | null
  episode_title: string | null
  movie_key: string | null
  resolution: number | null
  absolute: number
  review: string
  added_at: number
}

interface EpisodeRow {
  id: number
  show_key: string
  season: number
  episode: number
  title: string | null
  watched: number
  position: number
  duration: number | null
  last_played_at: number | null
}

interface ShowRow {
  key: string
  title: string
  year: number | null
  prefs: string
  created_at: number
}

interface MovieRow {
  key: string
  title: string
  year: number | null
  watched: number
  position: number
  duration: number | null
  last_played_at: number | null
  created_at: number
}

const WATCH_DEBOUNCE_MS = 3000
const OFFLINE_POLL_MS = 30_000

function parseJson<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

function isInside(child: string, parent: string): boolean {
  return isStrictlyInside(child, parent)
}

function isShowSubFolder(name: string): boolean {
  const em = matchEpisode(name)
  return (em !== null && em.style !== 'dash' && em.style !== 'ep') || matchSeasonFolder(name) !== null
}

/**
 * Folder to add when the user picks a single video: climbs out of per-episode
 * and season folders up to the show folder, but never into a generic folder
 * ("Downloads", "Séries"...), the home folder or a disk root.
 */
export function libraryRootForVideo(file: string, home = homedir()): string {
  let dir = dirname(file)
  const stop = (p: string): boolean => p === home || p === dirname(p) || dirname(p) === '/Volumes' || isGenericFolder(basename(p))
  while (isShowSubFolder(basename(dir))) {
    const parent = dirname(dir)
    if (stop(parent)) break
    dir = parent
    if (!isShowSubFolder(basename(dir))) break // reached the show folder itself
  }
  return dir
}

/** Picker results -> library folders: a chosen video stands for its show folder. */
export async function foldersFromPicks(paths: string[], home = homedir()): Promise<string[]> {
  const out = new Set<string>()
  for (const p of paths) {
    const st = await fs.stat(p).catch(() => null)
    out.add(st?.isFile() ? libraryRootForVideo(p, home) : p)
  }
  return [...out]
}

/** Throws a human-readable error when a folder cannot be listed (missing, or blocked by macOS privacy). */
async function assertReadableDir(path: string): Promise<void> {
  try {
    if (!(await fs.stat(path)).isDirectory()) throw new Error("Ce chemin n'est pas un dossier.")
    await fs.readdir(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') {
      throw new Error(osText(process.platform).folderBlocked)
    }
    if (code === 'ENOENT') throw new Error("Ce dossier n'existe pas (ou le disque n'est pas branché).")
    throw err
  }
}

async function isReachableDir(path: string): Promise<boolean> {
  try {
    return (await fs.stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Owns the library: folders, scanning, classification, corrections and the
 * read model used by the UI. Emits 'changed' after each sync and 'status'
 * whenever the scan status changes.
 */
export class LibraryService extends EventEmitter {
  private watchers = new Map<number, FSWatcher>()
  private debounce: NodeJS.Timeout | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private settleTimer: NodeJS.Timeout | null = null
  private scanning: Promise<void> | null = null
  private rescanQueued = false
  private _status: ScanStatus = { running: false, lastScanAt: null, filesFound: 0, inProgress: 0, error: null }

  constructor(
    private readonly db: DB,
    private readonly getSettings: () => AppSettings
  ) {
    super()
  }

  get status(): ScanStatus {
    return this._status
  }

  private setStatus(patch: Partial<ScanStatus>): void {
    this._status = { ...this._status, ...patch }
    this.emit('status', this._status)
  }

  // -------------------------------------------------------------------------
  // Folders
  // -------------------------------------------------------------------------

  listFolders(): LibraryFolder[] {
    const rows = this.db.prepare('SELECT * FROM library_folders ORDER BY path').all() as FolderRow[]
    const counts = new Map(
      (this.db.prepare('SELECT folder_id, COUNT(*) AS n FROM files GROUP BY folder_id').all() as { folder_id: number; n: number }[]).map(
        (r) => [r.folder_id, r.n]
      )
    )
    return rows.map((r) => ({
      id: r.id,
      path: r.path,
      name: basename(r.path) || r.path,
      online: !!r.online,
      lastScanAt: r.last_scan_at,
      fileCount: counts.get(r.id) ?? 0
    }))
  }

  /**
   * Adds a library folder. With `acceptCovered`, a folder that is already in the
   * library (or inside one) is not an error: the existing folder is rescanned and returned.
   */
  async addFolder(rawPath: string, opts: { acceptCovered?: boolean } = {}): Promise<LibraryFolder> {
    if (typeof rawPath !== 'string' || !isAbsolute(rawPath)) throw new Error('Chemin de dossier invalide.')
    const path = normalizeFolder(rawPath)
    await assertReadableDir(path)
    const existing = this.db.prepare('SELECT * FROM library_folders').all() as FolderRow[]
    for (const f of existing) {
      if (samePath(f.path, path) || isInside(path, f.path)) {
        if (opts.acceptCovered) {
          void this.rescan()
          return this.listFolders().find((x) => x.id === f.id)!
        }
        throw new Error(samePath(f.path, path) ? 'Ce dossier est déjà dans la bibliothèque.' : `Ce dossier est déjà inclus dans « ${basename(f.path)} ».`)
      }
    }
    this.db.transaction(() => {
      // A new parent folder replaces the folders it contains (nothing is lost: history is per episode/movie).
      for (const f of existing) if (isInside(f.path, path)) this.db.prepare('DELETE FROM library_folders WHERE id = ?').run(f.id)
      this.db.prepare('INSERT INTO library_folders (path, added_at, online) VALUES (?, ?, 1)').run(path, Date.now())
    })()
    this.restartWatchers()
    void this.rescan()
    return this.listFolders().find((f) => samePath(f.path, path))!
  }

  removeFolder(id: number): void {
    if (!Number.isInteger(id)) throw new Error('Identifiant invalide.')
    this.db.prepare('DELETE FROM library_folders WHERE id = ?').run(id)
    this.restartWatchers()
    this.reclassify()
  }

  // -------------------------------------------------------------------------
  // Scan
  // -------------------------------------------------------------------------

  /** Full rescan of every folder. Concurrent calls are coalesced. */
  rescan(): Promise<void> {
    if (this.scanning) {
      this.rescanQueued = true
      return this.scanning
    }
    this.scanning = this.doScan()
      .catch((err: unknown) => this.setStatus({ error: err instanceof Error ? err.message : String(err) }))
      .finally(() => {
        this.scanning = null
        this.setStatus({ running: false })
        if (this.rescanQueued) {
          this.rescanQueued = false
          void this.rescan()
        }
      })
    return this.scanning
  }

  private async doScan(): Promise<void> {
    this.setStatus({ running: true, error: null })
    const settings = this.getSettings()
    const folders = this.db.prepare('SELECT * FROM library_folders').all() as FolderRow[]
    let found = 0
    let inProgress = 0
    for (const folder of folders) {
      const online = await isReachableDir(folder.path)
      if (!online) {
        // Unplugged disk: keep everything, just mark it unavailable.
        this.db.prepare('UPDATE library_folders SET online = 0 WHERE id = ?').run(folder.id)
        this.db.prepare('UPDATE files SET present = 0 WHERE folder_id = ?').run(folder.id)
        continue
      }
      const res = await scanLibraryFolder(folder.path, { minSizeBytes: settings.minFileSizeMB * 1024 * 1024 })
      found += res.files.length
      inProgress += res.inProgress.length
      this.syncRawFiles(folder, res.files)
    }
    this.reclassify()
    this.setStatus({ lastScanAt: Date.now(), filesFound: found, inProgress })
    if (inProgress > 0) this.scheduleSettleRescan()
    if (this.watchers.size !== folders.filter((f) => f.online).length) this.restartWatchers()
  }

  private scheduleSettleRescan(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => void this.rescan(), DEFAULT_SETTLE_MS + 5000)
  }

  private syncRawFiles(folder: FolderRow, scanned: ScannedFile[]): void {
    const now = Date.now()
    const upsert = this.db.prepare(`
      INSERT INTO files (path, folder_id, rel_path, fingerprint, size, mtime, present, kind, added_at, last_seen_at)
      VALUES (@path, @folderId, @relPath, @fingerprint, @size, @mtime, 1, 'movie', @now, @now)
      ON CONFLICT(path) DO UPDATE SET
        folder_id = excluded.folder_id, rel_path = excluded.rel_path, fingerprint = excluded.fingerprint,
        size = excluded.size, mtime = excluded.mtime, present = 1, last_seen_at = excluded.last_seen_at`)
    const existing = this.db.prepare('SELECT id, path FROM files WHERE folder_id = ?').all(folder.id) as { id: number; path: string }[]
    const seen = new Set(scanned.map((f) => f.path))
    this.db.transaction(() => {
      this.db.prepare('UPDATE library_folders SET online = 1, last_scan_at = ? WHERE id = ?').run(now, folder.id)
      for (const f of scanned) {
        upsert.run({ path: f.path, folderId: folder.id, relPath: f.relPath, fingerprint: f.fingerprint, size: f.size, mtime: f.mtimeMs, now })
      }
      // Files gone from a reachable folder: forget the file, keep the episode/movie history.
      const del = this.db.prepare('DELETE FROM files WHERE id = ?')
      for (const e of existing) if (!seen.has(e.path)) del.run(e.id)
    })()
  }

  private loadCorrections(): Corrections {
    const rows = this.db.prepare("SELECT scope, target, data FROM corrections WHERE scope IN ('file', 'show', 'prefer')").all() as {
      scope: string
      target: string
      data: string
    }[]
    const files = new Map<string, FileCorrection>()
    const shows = new Map<string, ShowCorrection>()
    const preferred = new Set<string>()
    for (const r of rows) {
      if (r.scope === 'file') files.set(r.target, parseJson(r.data, {}))
      else if (r.scope === 'show') shows.set(r.target, parseJson(r.data, {}))
      else preferred.add(r.target)
    }
    return { files, shows, preferred }
  }

  /** Re-runs detection over every known file (no disk access) and updates the logical items. */
  reclassify(): void {
    const rows = this.db
      .prepare('SELECT f.*, lf.path AS root FROM files f JOIN library_folders lf ON lf.id = f.folder_id')
      .all() as (FileRow & { root: string })[]
    const result = classify(
      rows.map((r) => ({
        path: r.path,
        relPath: r.rel_path,
        size: r.size,
        mtimeMs: r.mtime,
        fingerprint: r.fingerprint,
        folderId: r.folder_id,
        rootName: basename(r.root)
      })),
      this.loadCorrections()
    )
    const now = Date.now()
    const updFile = this.db.prepare(`
      UPDATE files SET kind = @kind, show_key = @showKey, season = @season, episode = @episode, episode_end = @episodeEnd,
        episode_title = @episodeTitle, movie_key = @movieKey, resolution = @resolution, absolute = @absolute, review = @review
      WHERE path = @path`)
    const upShow = this.db.prepare(`
      INSERT INTO shows (key, title, year, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET title = excluded.title, year = COALESCE(excluded.year, shows.year), updated_at = excluded.updated_at`)
    const insEpisode = this.db.prepare(`
      INSERT INTO episodes (show_key, season, episode, title, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(show_key, season, episode) DO UPDATE SET title = COALESCE(episodes.title, excluded.title)`)
    const upMovie = this.db.prepare(`
      INSERT INTO movies (key, title, year, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET title = excluded.title, year = COALESCE(excluded.year, movies.year), updated_at = excluded.updated_at`)

    this.db.transaction(() => {
      for (const c of result.files) {
        updFile.run({
          path: c.file.path,
          kind: c.kind,
          showKey: c.showKey,
          season: c.season,
          episode: c.episode,
          episodeEnd: c.episodeEnd,
          episodeTitle: c.episodeTitle,
          movieKey: c.movieKey,
          resolution: c.resolution,
          absolute: c.absolute ? 1 : 0,
          review: JSON.stringify(c.reasons)
        })
        if (c.kind === 'episode') {
          for (let n = c.episode!; n <= (c.episodeEnd ?? c.episode!); n++) {
            insEpisode.run(c.showKey, c.season, n, n === c.episode ? c.episodeTitle : null, now)
          }
        }
      }
      for (const [key, t] of result.shows) upShow.run(key, t.title, t.year, now, now)
      for (const [key, t] of result.movies) upMovie.run(key, t.title, t.year, now, now)
    })()
    this.emit('changed')
  }

  // -------------------------------------------------------------------------
  // Watching (real time) + unplugged disks
  // -------------------------------------------------------------------------

  startWatching(): void {
    this.restartWatchers()
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => void this.checkFoldersReachability(), OFFLINE_POLL_MS)
    }
  }

  stopWatching(): void {
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.debounce) clearTimeout(this.debounce)
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.pollTimer = this.debounce = this.settleTimer = null
  }

  private restartWatchers(): void {
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
    const folders = this.db.prepare('SELECT * FROM library_folders WHERE online = 1').all() as FolderRow[]
    for (const f of folders) {
      try {
        const w = watch(f.path, { recursive: true, persistent: false }, (_event, name) => {
          const n = typeof name === 'string' ? basename(name) : ''
          if (n.startsWith('.')) return // .DS_Store & co
          this.queueRescan()
        })
        w.on('error', () => {
          w.close()
          this.watchers.delete(f.id)
          this.queueRescan()
        })
        this.watchers.set(f.id, w)
      } catch {
        // folder vanished between the query and the watch: the poller will notice
      }
    }
  }

  private queueRescan(): void {
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      this.debounce = null
      void this.rescan()
    }, WATCH_DEBOUNCE_MS)
  }

  private async checkFoldersReachability(): Promise<void> {
    const folders = this.db.prepare('SELECT * FROM library_folders').all() as FolderRow[]
    for (const f of folders) {
      if ((await isReachableDir(f.path)) !== !!f.online) {
        void this.rescan()
        return
      }
    }
  }

  // -------------------------------------------------------------------------
  // Corrections ("À vérifier")
  // -------------------------------------------------------------------------

  applyCorrection(c: Correction): void {
    const now = Date.now()
    const set = (scope: string, target: string, data: unknown): void => {
      if (data === null) this.db.prepare('DELETE FROM corrections WHERE scope = ? AND target = ?').run(scope, target)
      else
        this.db
          .prepare(
            'INSERT INTO corrections (scope, target, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(scope, target) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
          )
          .run(scope, target, JSON.stringify(data), now)
    }
    if (c.type === 'file') set('file', c.fingerprint, c.data)
    else if (c.type === 'prefer') set('prefer', c.fingerprint, c.preferred ? {} : null)
    else if (c.type === 'show') {
      let data = c.data
      // Renaming a show onto the name of another show merges them.
      if (data?.title) {
        const target = showKeyFor(data.title)
        if (target !== c.showKey && this.db.prepare('SELECT 1 FROM shows WHERE key = ?').get(target)) data = { mergeInto: target }
      }
      set('show', c.showKey, data)
    }
    this.reclassify()
  }

  private readPrefs(showKey: string): ShowPrefs {
    const row = this.db.prepare('SELECT prefs FROM shows WHERE key = ?').get(showKey) as { prefs: string } | undefined
    if (!row) throw new Error('Série inconnue.')
    return parseJson<ShowPrefs>(row.prefs, {})
  }

  private writePrefs(showKey: string, prefs: ShowPrefs): void {
    this.db.prepare('UPDATE shows SET prefs = ? WHERE key = ?').run(JSON.stringify(prefs), showKey)
  }

  /** Applies a validated patch from the UI; `null` puts a value back to its default. */
  setShowPrefs(showKey: string, patch: ShowPrefsPatch): ShowPrefs {
    const next: ShowPrefs = { ...this.readPrefs(showKey) }
    if (typeof patch.autoplay === 'boolean') next.autoplay = patch.autoplay
    if (patch.endAction === null) delete next.endAction
    else if (patch.endAction && ['keep', 'mark', 'trash'].includes(patch.endAction)) next.endAction = patch.endAction
    if (typeof patch.absoluteNumbering === 'boolean') next.absoluteNumbering = patch.absoluteNumbering
    if (typeof patch.autoSkipIntro === 'boolean') next.autoSkipIntro = patch.autoSkipIntro
    if (patch.intro === null) {
      delete next.intro
      delete next.introManual
    } else if (patch.intro) {
      next.intro = makeIntroMarkers(patch.intro.start, patch.intro.end, next.intro?.refDuration ?? this.typicalDuration(showKey))
      next.introManual = true
    }
    this.writePrefs(showKey, next)
    this.emit('changed')
    return next
  }

  getShowPrefs(showKey: string): ShowPrefs {
    try {
      return this.readPrefs(showKey)
    } catch {
      return {}
    }
  }

  /** Intro markers set with the "i" key during playback. */
  setIntroMarkers(showKey: string, start: number, end: number, duration: number | null): ShowPrefs {
    const next: ShowPrefs = { ...this.readPrefs(showKey), intro: makeIntroMarkers(start, end, duration), introManual: true }
    this.writePrefs(showKey, next)
    this.emit('changed')
    return next
  }

  private typicalDuration(showKey: string): number | null {
    const rows = this.db.prepare('SELECT duration FROM episodes WHERE show_key = ? AND duration > 0 ORDER BY duration').all(showKey) as { duration: number }[]
    return rows.length ? rows[Math.floor(rows.length / 2)].duration : null
  }

  /** What to do with a finished episode of this show (its own setting, else the global default). */
  endActionFor(showKey: string): EndAction {
    try {
      return this.readPrefs(showKey).endAction ?? this.getSettings().endActionDefault
    } catch {
      return 'keep'
    }
  }

  /** Library folder (reachable right now) that contains `path`, or null. */
  libraryRootOf(path: string): string | null {
    const p = normalize(path)
    const folders = this.db.prepare('SELECT path FROM library_folders WHERE online = 1').all() as { path: string }[]
    return folders.find((f) => isInside(p, f.path))?.path ?? null
  }

  /** What the last scan recorded for this file (to make sure it was not replaced since). */
  fileRecord(path: string): { size: number; kind: 'episode' | 'movie' } | null {
    return (this.db.prepare('SELECT size, kind FROM files WHERE path = ?').get(path) as { size: number; kind: 'episode' | 'movie' } | undefined) ?? null
  }

  setWatched(target: { episodeId?: number; movieKey?: string }, watched: boolean): void {
    const now = Date.now()
    if (target.episodeId !== undefined) {
      this.db
        .prepare('UPDATE episodes SET watched = ?, watched_at = ?, position = CASE WHEN ? THEN 0 ELSE position END WHERE id = ?')
        .run(watched ? 1 : 0, watched ? now : null, watched ? 1 : 0, target.episodeId)
    } else if (target.movieKey) {
      this.db
        .prepare('UPDATE movies SET watched = ?, watched_at = ?, position = CASE WHEN ? THEN 0 ELSE position END WHERE key = ?')
        .run(watched ? 1 : 0, watched ? now : null, watched ? 1 : 0, target.movieKey)
    }
    this.emit('changed')
  }

  // -------------------------------------------------------------------------
  // Read model
  // -------------------------------------------------------------------------

  getSnapshot(): LibrarySnapshot {
    const folders = this.listFolders()
    const offlineFolders = new Set(folders.filter((f) => !f.online).map((f) => f.id))
    const preferred = new Set(
      (this.db.prepare("SELECT target FROM corrections WHERE scope = 'prefer'").all() as { target: string }[]).map((r) => r.target)
    )
    const files = this.db.prepare('SELECT * FROM files').all() as FileRow[]
    const toInfo = (f: FileRow): FileInfo & { reviewReasons: ReviewReason[] } => ({
      id: f.id,
      path: f.path,
      fingerprint: f.fingerprint,
      relPath: f.rel_path,
      folderId: f.folder_id,
      size: f.size,
      resolution: f.resolution,
      present: !!f.present,
      offline: offlineFolders.has(f.folder_id),
      preferred: preferred.has(f.fingerprint),
      reviewReasons: parseJson<ReviewReason[]>(f.review, [])
    })

    const filesByShow = new Map<string, FileRow[]>()
    const filesByMovie = new Map<string, FileRow[]>()
    const addedByShow = new Map<string, number>()
    for (const f of files) {
      if (f.kind === 'episode' && f.show_key) {
        filesByShow.set(f.show_key, [...(filesByShow.get(f.show_key) ?? []), f])
        addedByShow.set(f.show_key, Math.max(addedByShow.get(f.show_key) ?? 0, f.added_at))
      } else if (f.kind === 'movie' && f.movie_key) filesByMovie.set(f.movie_key, [...(filesByMovie.get(f.movie_key) ?? []), f])
    }

    const showRows = this.db.prepare('SELECT * FROM shows').all() as ShowRow[]
    const episodeRows = this.db.prepare('SELECT * FROM episodes').all() as EpisodeRow[]
    const episodesByShow = new Map<string, EpisodeRow[]>()
    for (const e of episodeRows) episodesByShow.set(e.show_key, [...(episodesByShow.get(e.show_key) ?? []), e])

    const metas = readItemMetas(this.db)
    const customTitles = this.customShowTitles()
    const shows: ShowSummary[] = []
    for (const s of showRows) {
      const sFiles = filesByShow.get(s.key)
      if (!sFiles?.length) continue // no file left: hidden, history kept
      const detail = this.buildShow(s, episodesByShow.get(s.key) ?? [], sFiles, toInfo, addedByShow.get(s.key) ?? s.created_at, metas, customTitles, false)
      const { episodes: _episodes, ...summary } = detail
      shows.push(summary)
    }

    const movieRows = this.db.prepare('SELECT * FROM movies').all() as MovieRow[]
    const movies: MovieSummary[] = []
    for (const m of movieRows) {
      const mFiles = filesByMovie.get(m.key)
      if (!mFiles?.length) continue
      const infos = rankFiles(mFiles.map(toInfo))
      const mm = metas.get(m.key)
      movies.push({
        key: m.key,
        title: mm?.meta?.title ?? m.title,
        year: m.year,
        watched: !!m.watched,
        position: m.position,
        duration: m.duration,
        addedAt: Math.max(...mFiles.map((f) => f.added_at)),
        lastPlayedAt: m.last_played_at,
        offline: infos.every((i) => !i.present) && infos.some((i) => i.offline),
        available: infos.some((i) => i.present),
        files: infos.map(({ reviewReasons: _r, ...i }) => i),
        needsReview: infos.some((i) => i.reviewReasons.length > 0),
        meta: mm?.meta ?? null,
        metaUnlinked: mm?.unlinked ?? false,
        fileTitle: m.title
      })
    }

    const showTitles = new Map(showRows.map((s) => [s.key, s.title]))
    const movieTitles = new Map(movieRows.map((m) => [m.key, m.title]))
    const review: ReviewItem[] = files
      .filter((f) => f.review !== '[]')
      .map((f) => ({
        fileId: f.id,
        path: f.path,
        relPath: f.rel_path,
        fingerprint: f.fingerprint,
        reasons: parseJson<ReviewReason[]>(f.review, []),
        kind: f.kind,
        showKey: f.show_key,
        movieKey: f.movie_key,
        title: (f.kind === 'episode' ? showTitles.get(f.show_key ?? '') : movieTitles.get(f.movie_key ?? '')) ?? '',
        season: f.season,
        episode: f.episode
      }))

    const byTitle = (a: { title: string }, b: { title: string }): number => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
    return { shows: shows.sort(byTitle), movies: movies.sort(byTitle), review, folders }
  }

  getShow(key: string): ShowDetail | null {
    const s = this.db.prepare('SELECT * FROM shows WHERE key = ?').get(key) as ShowRow | undefined
    if (!s) return null
    const snapshotFolders = this.listFolders()
    const offlineFolders = new Set(snapshotFolders.filter((f) => !f.online).map((f) => f.id))
    const preferred = new Set(
      (this.db.prepare("SELECT target FROM corrections WHERE scope = 'prefer'").all() as { target: string }[]).map((r) => r.target)
    )
    const files = this.db.prepare("SELECT * FROM files WHERE kind = 'episode' AND show_key = ?").all(key) as FileRow[]
    const episodes = this.db.prepare('SELECT * FROM episodes WHERE show_key = ?').all(key) as EpisodeRow[]
    const toInfo = (f: FileRow): FileInfo & { reviewReasons: ReviewReason[] } => ({
      id: f.id,
      path: f.path,
      fingerprint: f.fingerprint,
      relPath: f.rel_path,
      folderId: f.folder_id,
      size: f.size,
      resolution: f.resolution,
      present: !!f.present,
      offline: offlineFolders.has(f.folder_id),
      preferred: preferred.has(f.fingerprint),
      reviewReasons: parseJson<ReviewReason[]>(f.review, [])
    })
    return this.buildShow(s, episodes, files, toInfo, Math.max(s.created_at, ...files.map((f) => f.added_at)), readItemMetas(this.db), this.customShowTitles(), true)
  }

  private buildShow(
    s: ShowRow,
    episodeRows: EpisodeRow[],
    files: FileRow[],
    toInfo: (f: FileRow) => FileInfo & { reviewReasons: ReviewReason[] },
    addedAt: number,
    metas: ReturnType<typeof readItemMetas>,
    customTitles: Set<string>,
    withEpisodeMeta: boolean
  ): ShowDetail {
    const m = metas.get(s.key)
    const epMetas = withEpisodeMeta && m?.meta ? readEpisodeMetas(this.db, m.meta.tmdbId) : null
    const items: EpisodeItem[] = []
    let needsReview = false
    for (const e of episodeRows) {
      const eFiles = files.filter(
        (f) => f.season === e.season && f.episode !== null && f.episode <= e.episode && (f.episode_end ?? f.episode) >= e.episode
      )
      // Episodes with neither a file nor any history are leftovers from an old detection.
      if (!eFiles.length && !e.watched && !e.position) continue
      const infos = rankFiles(eFiles.map(toInfo))
      if (infos.some((i) => i.reviewReasons.length)) needsReview = true
      const main = eFiles.find((f) => f.episode === e.episode) ?? eFiles[0]
      const em = epMetas?.get(`${e.season}:${e.episode}`) ?? null
      items.push({
        id: e.id,
        showKey: s.key,
        season: e.season,
        episode: e.episode,
        episodeEnd: main?.episode_end ?? null,
        title: em?.title ?? e.title,
        watched: !!e.watched,
        position: e.position,
        duration: e.duration ?? (em?.runtime ? em.runtime * 60 : null),
        lastPlayedAt: e.last_played_at,
        files: infos.map(({ reviewReasons: _r, ...i }) => i),
        available: infos.some((i) => i.present),
        meta: em
      })
    }
    items.sort((a, b) => a.season - b.season || a.episode - b.episode)
    const fileInfos = files.map(toInfo)
    return {
      key: s.key,
      // the user's own title wins, then TMDB's official one, then the one read from file names
      title: customTitles.has(s.key) ? s.title : (m?.meta?.title ?? s.title),
      year: m?.meta?.year ?? s.year,
      seasons: [...new Set(items.filter((i) => i.files.length).map((i) => i.season))].sort((a, b) => a - b),
      episodeCount: items.length,
      watchedCount: items.filter((i) => i.watched).length,
      offline: fileInfos.every((i) => !i.present) && fileInfos.some((i) => i.offline),
      needsReview,
      addedAt,
      lastPlayedAt: items.reduce<number | null>((m, i) => (i.lastPlayedAt && (!m || i.lastPlayedAt > m) ? i.lastPlayedAt : m), null),
      next: computeNextUp(items),
      prefs: parseJson<ShowPrefs>(s.prefs, {}),
      meta: m?.meta ?? null,
      metaUnlinked: m?.unlinked ?? false,
      fileTitle: s.title,
      episodes: items
    }
  }

  private customShowTitles(): Set<string> {
    const rows = this.db.prepare("SELECT target, data FROM corrections WHERE scope = 'show'").all() as { target: string; data: string }[]
    return new Set(rows.filter((r) => parseJson<ShowCorrection>(r.data, {}).title).map((r) => r.target))
  }

  /** Shows and movies that have files, with the local title (never TMDB's) used to search TMDB. */
  metaItems(): MetaItem[] {
    const shows = this.db
      .prepare(
        "SELECT s.key, s.title, s.year FROM shows s WHERE EXISTS (SELECT 1 FROM files f WHERE f.kind = 'episode' AND f.show_key = s.key) ORDER BY s.title"
      )
      .all() as { key: string; title: string; year: number | null }[]
    const eps = this.db.prepare("SELECT DISTINCT show_key, season, episode FROM files WHERE kind = 'episode' AND show_key IS NOT NULL").all() as {
      show_key: string
      season: number
      episode: number
    }[]
    const byShow = new Map<string, [number, number][]>()
    for (const e of eps) byShow.set(e.show_key, [...(byShow.get(e.show_key) ?? []), [e.season, e.episode]])
    const movies = this.db
      .prepare("SELECT m.key, m.title, m.year FROM movies m WHERE EXISTS (SELECT 1 FROM files f WHERE f.kind = 'movie' AND f.movie_key = m.key) ORDER BY m.title")
      .all() as { key: string; title: string; year: number | null }[]
    return [
      ...shows.map((s) => ({ key: s.key, kind: 'tv' as const, title: s.title, year: s.year, episodes: byShow.get(s.key) ?? [] })),
      ...movies.map((m) => ({ key: m.key, kind: 'movie' as const, title: m.title, year: m.year, episodes: [] }))
    ]
  }

  // -------------------------------------------------------------------------
  // Playback support
  // -------------------------------------------------------------------------

  getEpisodeContext(episodeId: number): { show: ShowDetail; episode: EpisodeItem } | null {
    const row = this.db.prepare('SELECT show_key FROM episodes WHERE id = ?').get(episodeId) as { show_key: string } | undefined
    if (!row) return null
    const show = this.getShow(row.show_key)
    const episode = show?.episodes.find((e) => e.id === episodeId)
    return show && episode ? { show, episode } : null
  }

  getMovie(key: string): MovieSummary | null {
    return this.getSnapshot().movies.find((m) => m.key === key) ?? null
  }

  /**
   * Next (dir = 1) or previous (dir = -1) playable episode in watch order,
   * across seasons, skipping episodes held by the same file (S01E01-E02).
   */
  adjacentEpisode(showKey: string, from: { season: number; episode: number; episodeEnd: number | null }, dir: 1 | -1): EpisodeItem | null {
    const show = this.getShow(showKey)
    if (!show) return null
    const regular = show.episodes.filter((e) => e.available && (e.season > 0 || from.season === 0))
    const end = from.episodeEnd ?? from.episode
    if (dir === 1) return regular.find((e) => e.season > from.season || (e.season === from.season && e.episode > end)) ?? null
    const before = regular.filter((e) => e.season < from.season || (e.season === from.season && e.episode < from.episode))
    return before[before.length - 1] ?? null
  }

  private episodeIdsCovering(episodeId: number): number[] {
    const ctx = this.getEpisodeContext(episodeId)
    if (!ctx) return [episodeId]
    const { episode, show } = ctx
    const end = episode.episodeEnd ?? episode.episode
    return show.episodes.filter((e) => e.season === episode.season && e.episode >= episode.episode && e.episode <= end).map((e) => e.id)
  }

  touchPlayed(t: PlayTarget): void {
    const now = Date.now()
    if (t.kind === 'episode') this.db.prepare('UPDATE episodes SET last_played_at = ? WHERE id = ?').run(now, t.episodeId)
    else this.db.prepare('UPDATE movies SET last_played_at = ? WHERE key = ?').run(now, t.movieKey)
  }

  /** Saves the playback position (called every few seconds and when mpv closes). */
  recordProgress(t: PlayTarget, position: number, duration: number | null): void {
    const now = Date.now()
    const pos = Math.max(0, Math.round(position * 10) / 10)
    if (t.kind === 'episode') {
      this.db
        .prepare('UPDATE episodes SET position = ?, duration = COALESCE(?, duration), last_played_at = ? WHERE id = ?')
        .run(pos, duration, now, t.episodeId)
    } else {
      this.db
        .prepare('UPDATE movies SET position = ?, duration = COALESCE(?, duration), last_played_at = ? WHERE key = ?')
        .run(pos, duration, now, t.movieKey)
    }
    this.emit('progress', t)
  }

  /** Marks as watched (>= 92 % or end of file); a range file marks every episode it holds. */
  markFinished(t: PlayTarget, duration: number | null): void {
    const now = Date.now()
    if (t.kind === 'episode') {
      const upd = this.db.prepare(
        'UPDATE episodes SET watched = 1, watched_at = ?, position = 0, duration = COALESCE(?, duration), last_played_at = ? WHERE id = ?'
      )
      this.db.transaction(() => {
        for (const id of this.episodeIdsCovering(t.episodeId)) upd.run(now, id === t.episodeId ? duration : null, now, id)
      })()
    } else {
      this.db
        .prepare('UPDATE movies SET watched = 1, watched_at = ?, position = 0, duration = COALESCE(?, duration), last_played_at = ? WHERE key = ?')
        .run(now, duration, now, t.movieKey)
    }
    this.emit('changed')
  }

  /** Remembers a manual audio/subtitle choice for a whole show. */
  setTrackPref(showKey: string, pref: { audioLang?: string; subLang?: string }): void {
    try {
      this.writePrefs(showKey, { ...this.readPrefs(showKey), ...pref })
    } catch {
      /* show gone meanwhile */
    }
  }
}
