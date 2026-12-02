import { useCallback, useEffect, useState } from 'react'
import type { AppSettings, LibrarySnapshot, MovieSummary, MpvStatus, PlayerState, ScanStatus, ShowSummary, TmdbStatus, TrashState } from '@shared/types'

export function useLibrary(): LibrarySnapshot | null {
  const [lib, setLib] = useState<LibrarySnapshot | null>(null)
  const reload = useCallback(() => void window.myflix.getLibrary().then(setLib), [])
  useEffect(() => {
    reload()
    return window.myflix.onLibraryChanged(reload)
  }, [reload])
  return lib
}

export function useScanStatus(): ScanStatus | null {
  const [s, set] = useState<ScanStatus | null>(null)
  useEffect(() => {
    void window.myflix.getScanStatus().then(set)
    return window.myflix.onScanStatus(set)
  }, [])
  return s
}

export function usePlayerState(): PlayerState | null {
  const [s, set] = useState<PlayerState | null>(null)
  useEffect(() => {
    void window.myflix.getPlayerState().then(set)
    return window.myflix.onPlayerState(set)
  }, [])
  return s
}

export function useTrashState(): TrashState | null {
  const [s, set] = useState<TrashState | null>(null)
  useEffect(() => {
    void window.myflix.getTrashState().then(set)
    return window.myflix.onTrashState(set)
  }, [])
  return s
}

export function useTmdbStatus(): TmdbStatus | null {
  const [s, set] = useState<TmdbStatus | null>(null)
  useEffect(() => {
    void window.myflix.getTmdbStatus().then(set)
    return window.myflix.onTmdbStatus(set)
  }, [])
  return s
}

export function useSettings(): [AppSettings | null, (patch: Partial<AppSettings>) => void] {
  const [s, set] = useState<AppSettings | null>(null)
  useEffect(() => void window.myflix.getSettings().then(set), [])
  const update = useCallback((patch: Partial<AppSettings>) => void window.myflix.setSettings(patch).then(set), [])
  return [s, update]
}

export function useMpvStatus(poll = false): MpvStatus | null {
  const [s, set] = useState<MpvStatus | null>(null)
  useEffect(() => {
    void window.myflix.getMpvStatus().then(set)
    if (!poll) return
    const t = setInterval(() => void window.myflix.getMpvStatus().then(set), 3000)
    return () => clearInterval(t)
  }, [poll])
  return s
}

// ---------------------------------------------------------------------------
// Derived views
// ---------------------------------------------------------------------------

export type Item = { type: 'show'; show: ShowSummary } | { type: 'movie'; movie: MovieSummary }

export const itemKey = (i: Item): string => (i.type === 'show' ? i.show.key : i.movie.key)
export const itemTitle = (i: Item): string => (i.type === 'show' ? i.show.title : i.movie.title)
export const itemAdded = (i: Item): number => (i.type === 'show' ? i.show.addedAt : i.movie.addedAt)
export const itemLastPlayed = (i: Item): number => (i.type === 'show' ? i.show.lastPlayedAt : i.movie.lastPlayedAt) ?? 0

export type Status = 'in-progress' | 'unwatched' | 'watched'

export function itemStatus(i: Item): Status {
  if (i.type === 'show') {
    const s = i.show
    if (s.episodeCount > 0 && s.watchedCount >= s.episodeCount) return 'watched'
    if (s.watchedCount > 0 || s.lastPlayedAt) return 'in-progress'
    return 'unwatched'
  }
  const m = i.movie
  if (m.watched) return 'watched'
  return m.position > 0 ? 'in-progress' : 'unwatched'
}

/** 0..1 progress shown under a poster */
export function itemProgress(i: Item): number {
  if (i.type === 'show') return i.show.episodeCount ? i.show.watchedCount / i.show.episodeCount : 0
  const m = i.movie
  return m.watched ? 1 : m.duration ? m.position / m.duration : 0
}

export function allItems(lib: LibrarySnapshot): Item[] {
  return [...lib.shows.map((show) => ({ type: 'show' as const, show })), ...lib.movies.map((movie) => ({ type: 'movie' as const, movie }))]
}

/** "Continuer à regarder": started and not finished, most recent first. */
export function continueWatching(lib: LibrarySnapshot): Item[] {
  return allItems(lib)
    .filter((i) => (i.type === 'show' ? !!i.show.lastPlayedAt && !!i.show.next : i.movie.position > 0 && !i.movie.watched && i.movie.available))
    .sort((a, b) => itemLastPlayed(b) - itemLastPlayed(a))
}
