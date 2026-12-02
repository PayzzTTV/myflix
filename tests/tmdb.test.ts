import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EpisodeMeta } from '../src/shared/types'
import { TmdbClient, TmdbError, type HttpFetch, type ResponseCache } from '../src/main/tmdb/client'
import { ImageCache, isValidImageRequest } from '../src/main/tmdb/images'
import { looksLikeTmdbKey as looksLikeTmdbKeyForTest } from '../src/main/tmdb/key'
import { pickBest, titleScore, toEpisodeMetas, toItemMeta, type TmdbSearchResult } from '../src/main/tmdb/match'
import { MetadataService, type MetaItem, type MetaRow, type MetaStore } from '../src/main/tmdb/metadata'

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const KEY = 'a'.repeat(32)

function memCache(): ResponseCache & { map: Map<string, { body: string; fetchedAt: number }> } {
  const map = new Map<string, { body: string; fetchedAt: number }>()
  return { map, get: (k) => map.get(k) ?? null, set: (k, body, fetchedAt) => void map.set(k, { body, fetchedAt }) }
}

/** Fake TMDB: routes "path?sortedParams-without-key" -> JSON (or a status number). */
function fakeTmdb(routes: Record<string, unknown>): { fetch: HttpFetch; calls: string[] } {
  const calls: string[] = []
  const fetch: HttpFetch = async (url) => {
    const u = new URL(url)
    u.searchParams.delete('api_key')
    const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`)
    const key = `${u.pathname.replace('/3', '')}?${params.join('&')}`
    calls.push(key)
    const hit = routes[key] ?? routes[u.pathname.replace('/3', '')]
    if (hit === undefined) return { status: 404, headers: { get: () => null }, json: async () => ({}) }
    if (typeof hit === 'number') return { status: hit, headers: { get: () => null }, json: async () => ({}) }
    if (hit instanceof Error) throw hit
    return { status: 200, headers: { get: () => null }, json: async () => hit }
  }
  return { fetch, calls }
}

const client = (fetch: HttpFetch, cache = memCache(), now = () => 1_000_000): TmdbClient =>
  new TmdbClient({ key: () => KEY, cache, fetch, now, sleep: async () => undefined, ratePerSecond: 1000 })

function memStore(): MetaStore & { rows: Map<string, MetaRow>; eps: Map<string, EpisodeMeta> } {
  const rows = new Map<string, MetaRow>()
  const eps = new Map<string, EpisodeMeta>()
  return {
    rows,
    eps,
    get: (k) => (rows.has(k) ? structuredClone(rows.get(k)!) : null),
    put: (r) => void rows.set(r.itemKey, structuredClone(r)),
    putEpisodes: (id, s, m) => {
      for (const [n, e] of m) eps.set(`${id}:${s}:${n}`, e)
    },
    episodeNumbers: (id, s) => new Set([...eps.keys()].filter((k) => k.startsWith(`${id}:${s}:`)).map((k) => Number(k.split(':')[2])))
  }
}

// ---------------------------------------------------------------------------
describe('Choix du bon résultat TMDB', () => {
  const r = (id: number, name: string, date: string, popularity = 10, extra: Partial<TmdbSearchResult> = {}): TmdbSearchResult => ({
    id,
    name,
    first_air_date: date,
    popularity,
    vote_count: 100,
    ...extra
  })

  it('titre exact', () => {
    expect(pickBest([r(1, 'Breaking Bad', '2008-01-20')], { title: 'Breaking Bad', year: null })?.id).toBe(1)
  })

  it('l’année départage les remakes', () => {
    const res = [r(1, 'Doctor Who', '2005-03-26', 80), r(2, 'Doctor Who', '1963-11-23', 30)]
    expect(pickBest(res, { title: 'Doctor Who', year: 1963 })?.id).toBe(2)
    expect(pickBest(res, { title: 'Doctor Who', year: null })?.id).toBe(1) // most popular
  })

  it('reconnaît le titre original quand le titre français diffère', () => {
    const res = [r(7, 'La Casa de Papel', '2017-05-02', 50, { original_name: 'La casa de papel' }), r(8, 'Money Heist: Korea', '2022-06-24', 20)]
    expect(pickBest(res, { title: 'La Casa De Papel', year: null })?.id).toBe(7)
    const fr = [r(9, 'Le Bureau des Légendes', '2015-04-27', 20, { original_name: 'Le Bureau des Légendes' })]
    expect(pickBest(fr, { title: 'Le Bureau des Legendes', year: 2015 })?.id).toBe(9)
  })

  it('accepte un sous-titre ajouté (« Lupin » -> « Lupin : Dans l’ombre d’Arsène »)', () => {
    const res = [r(3, 'Lupin', '2021-01-08', 40), r(4, 'Lupin III', '1971-10-24', 30)]
    expect(pickBest(res, { title: 'Lupin', year: 2021 })?.id).toBe(3)
    expect(titleScore('Lupin', 'Lupin : Dans l’ombre d’Arsène')).toBeGreaterThanOrEqual(0.6)
  })

  it('refuse un résultat trop différent (l’affiche générée reste)', () => {
    expect(pickBest([r(5, 'Friends with Benefits', '2011-01-01')], { title: 'Kaamelott', year: null })).toBeNull()
    expect(pickBest([], { title: 'Kaamelott', year: null })).toBeNull()
  })

  it('une année très différente fait baisser le score', () => {
    const res = [r(1, 'The Office', '2001-07-09', 20, { origin_country: undefined } as Partial<TmdbSearchResult>), r(2, 'The Office', '2005-03-24', 60)]
    expect(pickBest(res, { title: 'The Office', year: 2001 })?.id).toBe(1)
    expect(pickBest(res, { title: 'The Office', year: 2005 })?.id).toBe(2)
  })
})

describe('Données TMDB -> fiche', () => {
  it('résumé anglais si le français est vide, note arrondie', () => {
    const m = toItemMeta(
      { id: 1, name: 'Série', overview: '', vote_average: 8.456, vote_count: 10, genres: [{ id: 1, name: 'Drame' }], poster_path: '/p.jpg', episode_run_time: [42] },
      { id: 1, name: 'Show', overview: 'English summary' }
    )
    expect(m).toMatchObject({ overview: 'English summary', rating: 8.5, genres: ['Drame'], runtime: 42, poster: '/p.jpg' })
  })

  it('titres d’épisodes : « Épisode 3 » de TMDB est remplacé par le titre anglais', () => {
    const eps = toEpisodeMetas(
      { season_number: 1, episodes: [ { episode_number: 1, name: 'Le Pilote', overview: 'fr' }, { episode_number: 3, name: 'Épisode 3', overview: '' } ] },
      { season_number: 1, episodes: [ { episode_number: 3, name: 'The Third One', overview: 'en' } ] }
    )
    expect(eps.get(1)).toMatchObject({ title: 'Le Pilote', overview: 'fr' })
    expect(eps.get(3)).toMatchObject({ title: 'The Third One', overview: 'en' })
  })
})

// ---------------------------------------------------------------------------
describe('Client TMDB', () => {
  it('met les réponses en cache : pas de second appel', async () => {
    const t = fakeTmdb({ '/tv/1': { id: 1 } })
    const c = client(t.fetch)
    await c.get('/tv/1', { language: 'fr-FR' })
    await c.get('/tv/1', { language: 'fr-FR' })
    expect(t.calls).toHaveLength(1)
  })

  it('hors ligne : réutilise une réponse ancienne du cache', async () => {
    const cache = memCache()
    cache.set('/tv/1?language=fr-FR', JSON.stringify({ id: 1, name: 'old' }), 0)
    const t = fakeTmdb({ '/tv/1': new TypeError('fetch failed') })
    expect(await client(t.fetch, cache, () => 1e13).get('/tv/1', { language: 'fr-FR' })).toEqual({ id: 1, name: 'old' })
  })

  it('erreurs lisibles : clé refusée, hors ligne', async () => {
    await expect(client(fakeTmdb({ '/tv/1': 401 }).fetch).get('/tv/1')).rejects.toMatchObject({ kind: 'auth' })
    await expect(client(fakeTmdb({ '/tv/1': new TypeError('x') }).fetch).get('/tv/1')).rejects.toBeInstanceOf(TmdbError)
  })

  it('respecte le 429 (Retry-After) puis réessaie', async () => {
    let n = 0
    const slept: number[] = []
    const fetch: HttpFetch = async () => {
      n++
      return n === 1
        ? { status: 429, headers: { get: (h) => (h === 'retry-after' ? '2' : null) }, json: async () => ({}) }
        : { status: 200, headers: { get: () => null }, json: async () => ({ ok: true }) }
    }
    const c = new TmdbClient({ key: () => KEY, cache: memCache(), fetch, sleep: async (ms) => void slept.push(ms), ratePerSecond: 1000 })
    expect(await c.get('/x')).toEqual({ ok: true })
    expect(slept).toContain(2000)
  })

  it('la clé ne finit jamais dans le cache ; jeton v4 envoyé en en-tête', async () => {
    const cache = memCache()
    let seen: { url: string; auth?: string } | null = null
    const fetch: HttpFetch = async (url, init) => {
      seen = { url, auth: init.headers.Authorization }
      return { status: 200, headers: { get: () => null }, json: async () => ({}) }
    }
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ4In0.c2ln'
    await new TmdbClient({ key: () => token, cache, fetch, sleep: async () => undefined }).get('/configuration', {}, 0)
    expect(seen!.auth).toBe(`Bearer ${token}`)
    expect(seen!.url).not.toContain('api_key')
    await new TmdbClient({ key: () => KEY, cache, fetch, sleep: async () => undefined }).get('/tv/2', { language: 'fr-FR' })
    expect(seen!.url).toContain(`api_key=${KEY}`)
    expect([...cache.map.keys()].join(' ')).not.toContain(KEY)
  })

  it('espace les appels (limite de débit)', async () => {
    let clock = 0
    const sleeps: number[] = []
    const fetch: HttpFetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({}) })
    const c = new TmdbClient({ key: () => KEY, cache: memCache(), fetch, now: () => clock, sleep: async (ms) => void sleeps.push(ms), ratePerSecond: 10 })
    await Promise.all([c.get('/a'), c.get('/b'), c.get('/c')])
    expect(sleeps).toEqual([100, 200])
  })

  it('reconnaît une clé ou un jeton TMDB', () => {
    expect(looksLikeTmdbKeyForTest('0123456789abcdef0123456789abcdef')).toBe(true)
    expect(looksLikeTmdbKeyForTest('eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ4In0.c2ln')).toBe(true)
    expect(looksLikeTmdbKeyForTest('hello')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('Synchronisation des fiches', () => {
  const bb: MetaItem = { key: 'tv:breaking bad', kind: 'tv', title: 'Breaking Bad', year: null, episodes: [[2, 3], [2, 4]] }
  const routes = {
    '/search/tv?include_adult=false&language=fr-FR&query=Breaking Bad': { results: [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', popularity: 100 }] },
    '/tv/1396?language=fr-FR': { id: 1396, name: 'Breaking Bad', overview: 'Un prof de chimie…', poster_path: '/bb.jpg', genres: [{ id: 1, name: 'Drame' }] },
    '/tv/1396/season/2?language=fr-FR': { season_number: 2, episodes: [{ episode_number: 3, name: 'Le Magot', overview: 'x' }, { episode_number: 4, name: 'Mauvaise pioche', overview: 'y' }] }
  }

  it('associe la série, récupère la fiche et seulement les saisons présentes', async () => {
    const t = fakeTmdb(routes)
    const store = memStore()
    const svc = new MetadataService(client(t.fetch), store, () => [bb])
    await svc.sync()
    expect(store.rows.get(bb.key)).toMatchObject({ tmdbId: 1396, status: 'ok', meta: { title: 'Breaking Bad', overview: 'Un prof de chimie…' } })
    expect(store.eps.get('1396:2:3')?.title).toBe('Le Magot')
    expect(t.calls.some((c) => c.includes('season/1'))).toBe(false)
    // nothing new: no call at all on the next sync
    const before = t.calls.length
    await svc.sync()
    expect(t.calls.length).toBe(before)
  })

  it('le choix manuel gagne : « aucune correspondance » n’est plus jamais recherché', async () => {
    const t = fakeTmdb(routes)
    const store = memStore()
    const svc = new MetadataService(client(t.fetch), store, () => [bb])
    await svc.setMatch(bb, null)
    await svc.sync(true)
    expect(store.rows.get(bb.key)).toMatchObject({ tmdbId: null, locked: true })
    expect(t.calls).toHaveLength(0)
  })

  it('un titre corrigé relance la recherche', async () => {
    const t = fakeTmdb({ ...routes, '/search/tv?include_adult=false&language=fr-FR&query=Kaamelott': { results: [] } })
    const store = memStore()
    let items = [bb]
    const svc = new MetadataService(client(t.fetch), store, () => items)
    await svc.sync()
    items = [{ ...bb, title: 'Kaamelott' }]
    await svc.sync()
    expect(store.rows.get(bb.key)).toMatchObject({ tmdbId: null, status: 'none', locked: false })
  })

  it('hors ligne : s’arrête proprement avec un message, sans rien effacer', async () => {
    const t = fakeTmdb({ '/search/tv': new TypeError('offline') })
    const store = memStore()
    const svc = new MetadataService(client(t.fetch), store, () => [bb, { ...bb, key: 'tv:x', title: 'X' }])
    await svc.sync()
    expect(svc.status.error).toMatch(/injoignable/)
    expect(store.rows.size).toBe(0)
    expect(t.calls).toHaveLength(1) // stops at the first network failure
  })
})

// ---------------------------------------------------------------------------
describe('Cache des images', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('refuse les chemins douteux', () => {
    expect(isValidImageRequest('w342', 'abc123.jpg')).toBe(true)
    expect(isValidImageRequest('w342', '../../etc/passwd')).toBe(false)
    expect(isValidImageRequest('w9999', 'abc123.jpg')).toBe(false)
  })

  it('télécharge une fois, puis sert depuis le disque ; rien sans clé', async () => {
    dir = mkdtempSync(join(tmpdir(), 'myflix-img-'))
    let downloads = 0
    const fetchImg = async (): Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }> => {
      downloads++
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
    }
    let enabled = true
    const cache = new ImageCache(dir, () => enabled, fetchImg)
    const [a, b] = await Promise.all([cache.file('w342', 'abcd.jpg'), cache.file('w342', 'abcd.jpg')])
    expect(a).toBe(join(dir, 'w342', 'abcd.jpg'))
    expect(b).toBe(a)
    expect(downloads).toBe(1)
    enabled = false
    expect(await cache.file('w342', 'abcd.jpg')).toBe(a) // cached: still served
    expect(await cache.file('w342', 'other.jpg')).toBeNull() // no key: no network
    expect(existsSync(join(dir, 'w342', 'other.jpg'))).toBe(false)
  })
})
