import type { EpisodeMeta, ItemMeta, MetaCandidate } from '@shared/types'
import { normalizeForCompare } from '../library/parser'

// TMDB JSON -> app types, and choice of the best search result.

export interface TmdbSearchResult {
  id: number
  name?: string
  title?: string
  original_name?: string
  original_title?: string
  first_air_date?: string
  release_date?: string
  overview?: string
  poster_path?: string | null
  popularity?: number
  vote_count?: number
}

export interface TmdbDetails extends TmdbSearchResult {
  genres?: { id: number; name: string }[]
  vote_average?: number
  backdrop_path?: string | null
  runtime?: number | null
  episode_run_time?: number[]
}

export interface TmdbSeason {
  season_number: number
  episodes?: {
    episode_number: number
    name?: string
    overview?: string
    still_path?: string | null
    runtime?: number | null
    air_date?: string | null
  }[]
}

const yearOf = (d?: string): number | null => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null)
const text = (s?: string | null): string | null => (s && s.trim() ? s.trim() : null)

export function toCandidate(r: TmdbSearchResult): MetaCandidate {
  return {
    tmdbId: r.id,
    title: r.name ?? r.title ?? r.original_name ?? r.original_title ?? '?',
    originalTitle: r.original_name ?? r.original_title ?? null,
    year: yearOf(r.first_air_date ?? r.release_date),
    overview: text(r.overview),
    poster: r.poster_path ?? null
  }
}

/** Details in French, with the English overview when the French one is empty. */
export function toItemMeta(fr: TmdbDetails, en?: TmdbDetails | null): ItemMeta {
  const c = toCandidate(fr)
  const runtimes = fr.episode_run_time?.filter((n) => n > 0) ?? []
  return {
    tmdbId: fr.id,
    title: c.title,
    originalTitle: c.originalTitle,
    overview: text(fr.overview) ?? text(en?.overview),
    year: c.year,
    genres: (fr.genres ?? []).map((g) => g.name),
    rating: fr.vote_average && (fr.vote_count ?? 1) > 0 ? Math.round(fr.vote_average * 10) / 10 : null,
    poster: fr.poster_path ?? en?.poster_path ?? null,
    backdrop: fr.backdrop_path ?? en?.backdrop_path ?? null,
    runtime: fr.runtime ?? (runtimes.length ? runtimes[0] : null)
  }
}

/** TMDB fills missing French names with "Épisode 12": the English name is better then. */
export function isPlaceholderEpisodeName(name?: string | null): boolean {
  return !name || /^(é|e)pisode\s*\d+$/i.test(name.trim())
}

export function toEpisodeMetas(fr: TmdbSeason, en?: TmdbSeason | null): Map<number, EpisodeMeta> {
  const out = new Map<number, EpisodeMeta>()
  const enByNum = new Map((en?.episodes ?? []).map((e) => [e.episode_number, e]))
  for (const e of fr.episodes ?? []) {
    const alt = enByNum.get(e.episode_number)
    out.set(e.episode_number, {
      title: !isPlaceholderEpisodeName(e.name) ? text(e.name) : isPlaceholderEpisodeName(alt?.name) ? null : text(alt?.name),
      overview: text(e.overview) ?? text(alt?.overview),
      still: e.still_path ?? alt?.still_path ?? null,
      runtime: e.runtime ?? alt?.runtime ?? null,
      airDate: e.air_date ?? null
    })
  }
  return out
}

export function seasonNeedsEnglish(fr: TmdbSeason): boolean {
  return (fr.episodes ?? []).some((e) => isPlaceholderEpisodeName(e.name) || !text(e.overview))
}

function tokens(s: string): Set<string> {
  return new Set(normalizeForCompare(s).split(' ').filter(Boolean))
}

/** 0..1: how well a result title fits the cleaned local title. */
export function titleScore(local: string, remote: string): number {
  const a = normalizeForCompare(local)
  const b = normalizeForCompare(remote)
  if (!a || !b) return 0
  if (a === b) return 1
  const ta = tokens(local)
  const tb = tokens(remote)
  let common = 0
  for (const t of ta) if (tb.has(t)) common++
  const jaccard = common / (ta.size + tb.size - common)
  // "The Office" vs "The Office (US)", "Lupin" vs "Lupin : Dans l'ombre d'Arsène"
  const prefix = b.startsWith(a + ' ') || a.startsWith(b + ' ') ? 0.75 : 0
  return Math.max(jaccard, prefix)
}

/** Minimum score for an automatic match; below it the generated poster stays. */
export const MATCH_THRESHOLD = 0.6

/**
 * Picks the most likely result for a local title (+ year): title similarity
 * (localized and original title), year agreement, then popularity to break ties.
 */
export function pickBest(results: TmdbSearchResult[], local: { title: string; year: number | null }): TmdbSearchResult | null {
  let best: TmdbSearchResult | null = null
  let bestScore = -Infinity
  const maxPop = Math.max(1, ...results.map((r) => r.popularity ?? 0))
  results.forEach((r, rank) => {
    const names = [r.name, r.title, r.original_name, r.original_title].filter((x): x is string => !!x)
    const t = Math.max(0, ...names.map((n) => titleScore(local.title, n)))
    if (t < 0.5) return
    const y = yearOf(r.first_air_date ?? r.release_date)
    let score = t
    if (local.year && y) score += local.year === y ? 0.3 : Math.abs(local.year - y) === 1 ? 0.15 : -0.35
    score += 0.1 * ((r.popularity ?? 0) / maxPop) - 0.01 * rank
    if ((r.vote_count ?? 1) === 0) score -= 0.05
    if (score > bestScore) [best, bestScore] = [r, score]
  })
  return best && bestScore >= MATCH_THRESHOLD ? best : null
}
