import type { EpisodeItem, NextUp } from '@shared/types'

/** Minimum position (s) worth resuming; below that we restart from 0. */
export const RESUME_MIN_SECONDS = 10

function order(a: EpisodeItem, b: EpisodeItem): number {
  return a.season - b.season || a.episode - b.episode
}

/**
 * What "Continuer" should play for a show:
 *  1. the most recently played episode if it is not finished;
 *  2. otherwise the first unwatched, available episode after it;
 *  3. otherwise the first unwatched, available episode of the show.
 * Specials (season 0) are only used when the show has nothing else.
 */
export function computeNextUp(episodes: EpisodeItem[]): NextUp | null {
  const regular = episodes.filter((e) => e.season > 0).sort(order)
  const list = regular.length ? regular : [...episodes].sort(order)
  if (!list.length) return null

  const toNext = (e: EpisodeItem): NextUp => ({
    episodeId: e.id,
    season: e.season,
    episode: e.episode,
    position: e.position >= RESUME_MIN_SECONDS ? e.position : 0,
    resume: e.position >= RESUME_MIN_SECONDS
  })

  let last: EpisodeItem | undefined
  for (const e of list) if (e.lastPlayedAt && (!last || e.lastPlayedAt > last.lastPlayedAt!)) last = e

  if (last && !last.watched && last.available) return toNext(last)
  const start = last ? list.indexOf(last) + 1 : 0
  const after = list.slice(start).find((e) => !e.watched && e.available)
  if (after) return toNext(after)
  const any = list.find((e) => !e.watched && e.available)
  return any ? toNext(any) : null
}

/** Episode that follows `current` in watch order (across seasons), available or not. */
export function nextInOrder(episodes: EpisodeItem[], current: { season: number; episode: number; episodeEnd?: number | null }): EpisodeItem | null {
  const end = current.episodeEnd ?? current.episode
  const list = episodes.filter((e) => e.season > 0 || current.season === 0).sort(order)
  return list.find((e) => e.season > current.season || (e.season === current.season && e.episode > end)) ?? null
}
