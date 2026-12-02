import { EventEmitter } from 'node:events'
import type { EpisodeMeta, ItemMeta, MetaCandidate, TmdbStatus } from '@shared/types'
import type { DB } from '../db'
import { TmdbError, TTL, type TmdbClient } from './client'
import {
  pickBest,
  seasonNeedsEnglish,
  toCandidate,
  toEpisodeMetas,
  toItemMeta,
  type TmdbDetails,
  type TmdbSearchResult,
  type TmdbSeason
} from './match'

export type MetaKind = 'tv' | 'movie'

/** A show or movie of the library, as seen by the metadata sync. */
export interface MetaItem {
  key: string
  kind: MetaKind
  title: string
  year: number | null
  /** local episodes, for shows: [season, episode] */
  episodes: [number, number][]
}

export interface MetaRow {
  itemKey: string
  kind: MetaKind
  tmdbId: number | null
  /** chosen by hand: never re-matched automatically */
  locked: boolean
  meta: ItemMeta | null
  /** season number -> when its episodes were fetched */
  seasons: Record<string, number>
  status: 'ok' | 'none' | 'error'
  /** title|year the automatic match was made for */
  query: string | null
  fetchedAt: number
}

export interface MetaStore {
  get(key: string): MetaRow | null
  put(row: MetaRow): void
  putEpisodes(tmdbId: number, season: number, eps: Map<number, EpisodeMeta>): void
  episodeNumbers(tmdbId: number, season: number): Set<number>
}

const DAY = 24 * 3600 * 1000
const queryOf = (i: MetaItem): string => `${i.title}|${i.year ?? ''}`
const LANG = 'fr-FR'
const FALLBACK = 'en-US'

/**
 * Keeps TMDB details in sync with the library: automatic match by cleaned title
 * (+ year), French with English fallback, only the seasons the user has, and
 * the user's manual choice always wins. Emits 'changed' and 'status'.
 */
export class MetadataService extends EventEmitter {
  private running: Promise<void> | null = null
  private again = false
  private force = false
  private timer: NodeJS.Timeout | null = null
  private _status: TmdbStatus = { hasKey: false, pending: 0, error: null }

  constructor(
    private readonly client: TmdbClient,
    private readonly store: MetaStore,
    private readonly items: () => MetaItem[],
    private readonly now: () => number = Date.now
  ) {
    super()
  }

  get status(): TmdbStatus {
    return { ...this._status, hasKey: this.client.hasKey() }
  }

  private setStatus(patch: Partial<TmdbStatus>): void {
    this._status = { ...this._status, ...patch }
    this.emit('status', this.status)
  }

  /** Debounced sync after library changes. */
  schedule(ms = 4000): void {
    if (!this.client.hasKey()) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.sync()
    }, ms)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Fetches what is missing; `force` asks TMDB again for everything (« Mettre à jour »). */
  sync(force = false): Promise<void> {
    if (force) this.force = true
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.run().finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        void this.sync()
      }
    })
    return this.running
  }

  private async run(): Promise<void> {
    if (!this.client.hasKey()) return
    const force = this.force
    this.force = false
    const todo = this.items()
    this.setStatus({ pending: todo.length, error: null })
    let changed = 0
    for (let i = 0; i < todo.length; i++) {
      try {
        if (await this.syncItem(todo[i], force)) changed++
      } catch (err) {
        if (err instanceof TmdbError && (err.kind === 'auth' || err.kind === 'offline')) {
          this.setStatus({ pending: 0, error: err.message })
          if (changed) this.emit('changed')
          return
        }
        // one odd item never blocks the others
      }
      this.setStatus({ pending: todo.length - i - 1 })
      if (changed && changed % 5 === 0) this.emit('changed')
    }
    this.setStatus({ pending: 0 })
    if (changed) this.emit('changed')
  }

  /** Returns true when something new was stored. */
  private async syncItem(item: MetaItem, force: boolean): Promise<boolean> {
    const row = this.store.get(item.key)
    const query = queryOf(item)
    if (row?.locked && row.tmdbId === null) return false // "aucune correspondance"
    if (row && !row.locked && row.query !== query) return this.match(item, query) // title corrected: match again
    if (!row || (!row.locked && row.status !== 'ok')) {
      if (row?.status === 'none' && !force && this.now() - row.fetchedAt < 30 * DAY) return false
      return this.match(item, query)
    }
    // linked: refresh details when forced, fetch missing seasons
    let changed = false
    if (force || !row.meta) {
      row.meta = await this.details(item.kind, row.tmdbId!, force)
      row.fetchedAt = this.now()
      row.status = 'ok'
      this.store.put(row)
      changed = true
    }
    if (item.kind === 'tv') changed = (await this.syncSeasons(item, row, force)) || changed
    return changed
  }

  private async match(item: MetaItem, query: string): Promise<boolean> {
    const best = await this.searchBest(item)
    const row: MetaRow = {
      itemKey: item.key,
      kind: item.kind,
      tmdbId: best?.id ?? null,
      locked: false,
      meta: null,
      seasons: {},
      status: best ? 'ok' : 'none',
      query,
      fetchedAt: this.now()
    }
    if (best) row.meta = await this.details(item.kind, best.id, false)
    this.store.put(row)
    if (best && item.kind === 'tv') await this.syncSeasons(item, row, false)
    return true
  }

  private async searchBest(item: MetaItem): Promise<TmdbSearchResult | null> {
    const path = item.kind === 'tv' ? '/search/tv' : '/search/movie'
    const yearParam = item.kind === 'tv' ? 'first_air_date_year' : 'primary_release_year'
    const tries: Record<string, string | number | undefined>[] = item.year
      ? [{ [yearParam]: item.year }, {}]
      : [{}]
    for (const extra of tries) {
      const res = await this.client.get<{ results?: TmdbSearchResult[] }>(path, { query: item.title, language: LANG, include_adult: 'false', ...extra }, TTL.search)
      const best = pickBest(res.results ?? [], { title: item.title, year: item.year })
      if (best) return best
    }
    return null
  }

  private async details(kind: MetaKind, id: number, force: boolean): Promise<ItemMeta> {
    const ttl = force ? 0 : TTL.details
    const fr = await this.client.get<TmdbDetails>(`/${kind}/${id}`, { language: LANG }, ttl)
    const en = !fr.overview?.trim() || !fr.poster_path ? await this.client.get<TmdbDetails>(`/${kind}/${id}`, { language: FALLBACK }, ttl).catch(() => null) : null
    return toItemMeta(fr, en)
  }

  private async syncSeasons(item: MetaItem, row: MetaRow, force: boolean): Promise<boolean> {
    const id = row.tmdbId!
    const bySeason = new Map<number, number[]>()
    for (const [s, e] of item.episodes) bySeason.set(s, [...(bySeason.get(s) ?? []), e])
    let changed = false
    for (const [season, eps] of bySeason) {
      const fetchedAt = row.seasons[season]
      const known = this.store.episodeNumbers(id, season)
      const missing = eps.some((e) => !known.has(e))
      // new local episodes (or a season still airing): ask again at most once a day
      if (!force && fetchedAt && (!missing || this.now() - fetchedAt < DAY)) continue
      const ttl = force || (fetchedAt && missing) ? 0 : TTL.season
      try {
        const fr = await this.client.get<TmdbSeason>(`/tv/${id}/season/${season}`, { language: LANG }, ttl)
        const en = seasonNeedsEnglish(fr) ? await this.client.get<TmdbSeason>(`/tv/${id}/season/${season}`, { language: FALLBACK }, ttl).catch(() => null) : null
        this.store.putEpisodes(id, season, toEpisodeMetas(fr, en))
      } catch (err) {
        if (!(err instanceof TmdbError && err.kind === 'notfound')) throw err
      }
      row.seasons[season] = this.now()
      changed = true
    }
    if (changed) this.store.put(row)
    return changed
  }

  // -------------------------------------------------------------------------
  // Manual correction (« Ce n’est pas la bonne série ? »)
  // -------------------------------------------------------------------------

  async search(kind: MetaKind, query: string, year: number | null): Promise<MetaCandidate[]> {
    const path = kind === 'tv' ? '/search/tv' : '/search/movie'
    const yearParam = kind === 'tv' ? 'first_air_date_year' : 'primary_release_year'
    const res = await this.client.get<{ results?: TmdbSearchResult[] }>(path, { query, language: LANG, include_adult: 'false', [yearParam]: year ?? undefined }, TTL.search)
    return (res.results ?? []).slice(0, 12).map(toCandidate)
  }

  /** Links an item to a TMDB id chosen by the user, or to nothing (null). */
  async setMatch(item: MetaItem, tmdbId: number | null): Promise<void> {
    const row: MetaRow = {
      itemKey: item.key,
      kind: item.kind,
      tmdbId,
      locked: true,
      meta: null,
      seasons: {},
      status: tmdbId === null ? 'none' : 'ok',
      query: queryOf(item),
      fetchedAt: this.now()
    }
    if (tmdbId !== null) {
      row.meta = await this.details(item.kind, tmdbId, false)
      this.store.put(row)
      if (item.kind === 'tv') await this.syncSeasons(item, row, false)
    } else this.store.put(row)
    this.emit('changed')
  }

  /** Back to automatic matching. */
  async resetMatch(item: MetaItem): Promise<void> {
    await this.match(item, queryOf(item))
    this.emit('changed')
  }
}

// ---------------------------------------------------------------------------
// SQLite storage
// ---------------------------------------------------------------------------

interface DbRow {
  item_key: string
  kind: MetaKind
  tmdb_id: number | null
  locked: number
  data: string | null
  status: 'ok' | 'none' | 'error'
  query: string | null
  fetched_at: number
}

function parse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export function dbMetaStore(db: DB): MetaStore {
  const getRow = db.prepare('SELECT * FROM metadata WHERE item_key = ?')
  const putRow = db.prepare(`
    INSERT INTO metadata (item_key, kind, tmdb_id, locked, data, status, query, fetched_at)
    VALUES (@itemKey, @kind, @tmdbId, @locked, @data, @status, @query, @fetchedAt)
    ON CONFLICT(item_key) DO UPDATE SET kind = excluded.kind, tmdb_id = excluded.tmdb_id, locked = excluded.locked,
      data = excluded.data, status = excluded.status, query = excluded.query, fetched_at = excluded.fetched_at`)
  const putEp = db.prepare(`
    INSERT INTO episode_meta (tmdb_id, season, episode, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(tmdb_id, season, episode) DO UPDATE SET data = excluded.data`)
  const epNums = db.prepare('SELECT episode FROM episode_meta WHERE tmdb_id = ? AND season = ?')
  return {
    get(key) {
      const r = getRow.get(key) as DbRow | undefined
      if (!r) return null
      const data = parse<{ meta?: ItemMeta | null; seasons?: Record<string, number> }>(r.data, {})
      return {
        itemKey: r.item_key,
        kind: r.kind,
        tmdbId: r.tmdb_id,
        locked: !!r.locked,
        meta: data.meta ?? null,
        seasons: data.seasons ?? {},
        status: r.status,
        query: r.query,
        fetchedAt: r.fetched_at
      }
    },
    put(row) {
      putRow.run({
        itemKey: row.itemKey,
        kind: row.kind,
        tmdbId: row.tmdbId,
        locked: row.locked ? 1 : 0,
        data: JSON.stringify({ meta: row.meta, seasons: row.seasons }),
        status: row.status,
        query: row.query,
        fetchedAt: row.fetchedAt
      })
    },
    putEpisodes(tmdbId, season, eps) {
      db.transaction(() => {
        for (const [n, m] of eps) putEp.run(tmdbId, season, n, JSON.stringify(m))
      })()
    },
    episodeNumbers(tmdbId, season) {
      return new Set((epNums.all(tmdbId, season) as { episode: number }[]).map((r) => r.episode))
    }
  }
}

/** Read side used by the library snapshot: item details + episode details. */
export function readItemMetas(db: DB): Map<string, { meta: ItemMeta | null; tmdbId: number | null; unlinked: boolean }> {
  const rows = db.prepare('SELECT item_key, tmdb_id, locked, data, status FROM metadata').all() as DbRow[]
  return new Map(
    rows.map((r) => [
      r.item_key,
      {
        meta: r.status === 'ok' ? (parse<{ meta?: ItemMeta | null }>(r.data, {}).meta ?? null) : null,
        tmdbId: r.tmdb_id,
        unlinked: !!r.locked && r.tmdb_id === null
      }
    ])
  )
}

export function readEpisodeMetas(db: DB, tmdbId: number): Map<string, EpisodeMeta> {
  const rows = db.prepare('SELECT season, episode, data FROM episode_meta WHERE tmdb_id = ?').all(tmdbId) as { season: number; episode: number; data: string }[]
  return new Map(rows.map((r) => [`${r.season}:${r.episode}`, parse<EpisodeMeta>(r.data, { title: null, overview: null, still: null, runtime: null, airDate: null })]))
}

export function dbResponseCache(db: DB): { get(key: string): { body: string; fetchedAt: number } | null; set(key: string, body: string, at: number): void } {
  const g = db.prepare('SELECT body, fetched_at FROM http_cache WHERE key = ?')
  const s = db.prepare('INSERT INTO http_cache (key, body, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at')
  return {
    get(key) {
      const r = g.get(key) as { body: string; fetched_at: number } | undefined
      return r ? { body: r.body, fetchedAt: r.fetched_at } : null
    },
    set(key, body, at) {
      s.run(key, body, at)
    }
  }
}
