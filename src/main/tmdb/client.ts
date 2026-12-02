// Minimal TMDB v3 client. The only network access of the app (spec §8).
// - API key (v3) or read access token (v4, "eyJ…"), never written to the cache or logs
// - French first, English fallback done by the caller (metadata.ts)
// - responses cached (works offline once cached, no needless call)
// - rate limited, honours 429 Retry-After

export const TMDB_API = 'https://api.themoviedb.org/3'
export const TMDB_IMAGES = 'https://image.tmdb.org/t/p'

export interface HttpResponse {
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}
export type HttpFetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<HttpResponse>

export interface ResponseCache {
  get(key: string): { body: string; fetchedAt: number } | null
  set(key: string, body: string, fetchedAt: number): void
}

export class TmdbError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'offline' | 'notfound' | 'http'
  ) {
    super(message)
    this.name = 'TmdbError'
  }
}

export interface ClientOptions {
  key: () => string | null
  cache: ResponseCache
  fetch?: HttpFetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** requests per second (TMDB allows ~50; we stay far below) */
  ratePerSecond?: number
  maxConcurrent?: number
}

const DAY = 24 * 3600 * 1000
/** How long an answer is trusted before asking TMDB again. */
export const TTL = { search: 30 * DAY, details: 30 * DAY, season: 14 * DAY }

export class TmdbClient {
  private readonly fetchImpl: HttpFetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly minGap: number
  private readonly maxConcurrent: number
  private nextSlot = 0
  private running = 0
  private waiters: (() => void)[] = []

  constructor(private readonly opts: ClientOptions) {
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init) as Promise<HttpResponse>)
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.minGap = 1000 / (opts.ratePerSecond ?? 15)
    this.maxConcurrent = opts.maxConcurrent ?? 4
  }

  hasKey(): boolean {
    return !!this.opts.key()
  }

  /**
   * GET a TMDB path. Fresh cache wins; on network failure a stale cached answer
   * is still used. `ttl: 0` forces a call (key check).
   */
  async get<T>(path: string, params: Record<string, string | number | undefined> = {}, ttl = TTL.details): Promise<T> {
    const query = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    const cacheKey = `${path}?${query}`
    const cached = this.opts.cache.get(cacheKey)
    if (cached && ttl > 0 && this.now() - cached.fetchedAt < ttl) return JSON.parse(cached.body) as T
    try {
      const body = await this.request(path, query)
      this.opts.cache.set(cacheKey, JSON.stringify(body), this.now())
      return body as T
    } catch (err) {
      if (cached && err instanceof TmdbError && err.kind === 'offline') return JSON.parse(cached.body) as T
      throw err
    }
  }

  private async request(path: string, query: string): Promise<unknown> {
    const key = this.opts.key()
    if (!key) throw new TmdbError('Aucune clé TMDB.', 'auth')
    const bearer = key.startsWith('eyJ')
    const url = `${TMDB_API}${path}?${query}${bearer ? '' : `${query ? '&' : ''}api_key=${encodeURIComponent(key)}`}`
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (bearer) headers.Authorization = `Bearer ${key}`

    for (let attempt = 0; ; attempt++) {
      await this.acquire()
      let res: HttpResponse
      try {
        res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) })
      } catch {
        throw new TmdbError('TMDB est injoignable (pas de connexion ?).', 'offline')
      } finally {
        this.release()
      }
      if (res.status === 429 && attempt < 3) {
        const wait = Number(res.headers.get('retry-after')) || 2 ** attempt
        await this.sleep(Math.min(10, wait) * 1000)
        continue
      }
      if (res.status === 401) throw new TmdbError('TMDB refuse cette clé. Vérifie-la dans les réglages.', 'auth')
      if (res.status === 404) throw new TmdbError('Introuvable sur TMDB.', 'notfound')
      if (res.status >= 500 && attempt < 2) {
        await this.sleep(1000 * (attempt + 1))
        continue
      }
      if (res.status < 200 || res.status >= 300) throw new TmdbError(`TMDB a répondu ${res.status}.`, 'http')
      return res.json()
    }
  }

  /** Spaces calls out (rate) and caps parallel requests. */
  private async acquire(): Promise<void> {
    while (this.running >= this.maxConcurrent) await new Promise<void>((r) => this.waiters.push(r))
    this.running++
    const t = this.now()
    const slot = Math.max(t, this.nextSlot)
    this.nextSlot = slot + this.minGap
    if (slot > t) await this.sleep(slot - t)
  }

  private release(): void {
    this.running--
    this.waiters.shift()?.()
  }
}
