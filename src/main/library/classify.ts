import { basename, dirname } from 'node:path'
import type { FileCorrection, ReviewReason, ShowCorrection } from '@shared/types'
import { cleanTitle, normalizeForCompare, parseMediaPath, type ParsedMedia } from './parser'
import type { ScannedFile } from './scanner'

export interface InputFile extends ScannedFile {
  folderId: number
  /** base name of the library root folder */
  rootName: string
}

export interface ClassifiedFile {
  file: InputFile
  kind: 'episode' | 'movie'
  showKey: string | null
  season: number | null
  episode: number | null
  episodeEnd: number | null
  episodeTitle: string | null
  movieKey: string | null
  year: number | null
  resolution: number | null
  absolute: boolean
  reasons: ReviewReason[]
}

export interface TitleInfo {
  title: string
  year: number | null
}

export interface Corrections {
  files: Map<string, FileCorrection>
  shows: Map<string, ShowCorrection>
  /** fingerprints of the copies the user chose among duplicates */
  preferred?: Set<string>
}

export interface Classification {
  files: ClassifiedFile[]
  shows: Map<string, TitleInfo>
  movies: Map<string, TitleInfo>
}

export function showKeyFor(title: string): string {
  return 'tv:' + normalizeForCompare(title)
}

export function movieKeyFor(title: string, year: number | null | undefined): string {
  return 'movie:' + normalizeForCompare(title) + (year ? ':' + year : '')
}

function baseNameNoExt(p: string): string {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i > 0 ? b.slice(0, i) : b
}

/** Resolves "merge into" chains (A -> B -> C) defensively (no infinite loop on cycles). */
export function resolveShowKey(key: string, shows: Map<string, ShowCorrection>): string {
  let k = key
  const seen = new Set<string>()
  while (shows.get(k)?.mergeInto && !seen.has(k)) {
    seen.add(k)
    k = shows.get(k)!.mergeInto!
  }
  return k
}

interface Vote {
  title: string
  score: number
  year: number | null
}

function bestVote(votes: Vote[]): Vote {
  const byTitle = new Map<string, Vote>()
  for (const v of votes) {
    const cur = byTitle.get(v.title)
    if (cur) {
      cur.score += v.score
      if (!cur.year && v.year) cur.year = v.year
    } else byTitle.set(v.title, { ...v })
  }
  return [...byTitle.values()].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))[0]
}

function mostCommonYear(votes: Vote[]): number | null {
  const counts = new Map<number, number>()
  for (const v of votes) if (v.year) counts.set(v.year, (counts.get(v.year) ?? 0) + 1)
  let best: number | null = null
  let n = 0
  for (const [y, c] of counts) if (c > n) [best, n] = [y, c]
  return best
}

/**
 * Turns scanned files into episodes / movies, applying the user's corrections
 * (which always win over automatic detection), and flags what needs review.
 */
export function classify(input: InputFile[], corrections: Corrections): Classification {
  const showVotes = new Map<string, Vote[]>()
  const movieVotes = new Map<string, Vote[]>()
  const out: ClassifiedFile[] = []
  const guessedSeason = new Map<ClassifiedFile, boolean>()

  for (const file of input) {
    const parsed: ParsedMedia = parseMediaPath(file.relPath, { rootName: file.rootName })
    const fc = corrections.files.get(file.fingerprint)
    const reasons: ReviewReason[] = []
    const base: Omit<ClassifiedFile, 'kind'> = {
      file,
      showKey: null,
      season: null,
      episode: null,
      episodeEnd: null,
      episodeTitle: null,
      movieKey: null,
      year: null,
      resolution: parsed.resolution ?? null,
      absolute: false,
      reasons
    }

    let asEpisode = parsed.kind === 'episode'
    if (fc?.kind === 'movie') asEpisode = false
    if (fc?.kind === 'episode' && fc.episode !== undefined) asEpisode = true

    if (asEpisode) {
      let title = fc?.showTitle ?? parsed.title
      const season = fc?.season ?? parsed.season ?? 1
      const episode = fc?.episode ?? parsed.episode ?? 1
      let key: string
      if (title) {
        key = showKeyFor(title)
        if (!fc?.showTitle && parsed.titleSource === 'root') reasons.push('root-title')
      } else {
        const dir = dirname(file.relPath)
        key = 'tv:?' + file.folderId + ':' + normalizeForCompare(dir === '.' ? '' : dir)
        title = dir === '.' ? `Sans titre (${file.rootName})` : `Sans titre (${basename(dir)})`
        reasons.push('no-title')
      }
      const autoKey = key
      key = resolveShowKey(key, corrections.shows)
      if (corrections.shows.get(key)?.asMovies) {
        asEpisode = false
      } else {
        const c: ClassifiedFile = {
          ...base,
          kind: 'episode',
          showKey: key,
          season,
          episode,
          episodeEnd: fc?.episode !== undefined ? null : (parsed.episodeEnd ?? null),
          episodeTitle: parsed.episodeTitle ?? null,
          year: parsed.year ?? null,
          absolute: !fc && !!parsed.absolute
        }
        out.push(c)
        guessedSeason.set(c, !fc?.season && !!parsed.seasonGuessed)
        // Corrected titles and folder titles are more trustworthy than raw file names.
        const score = fc?.showTitle ? 10 : parsed.titleSource === 'folder' ? 1.3 : 1
        const list = showVotes.get(key) ?? []
        if (autoKey === key || fc?.showTitle) list.push({ title, score, year: parsed.year ?? null })
        else list.push({ title, score: 0.01, year: parsed.year ?? null })
        showVotes.set(key, list)
        continue
      }
    }

    // Movie
    let title = fc?.movieTitle ?? (parsed.kind === 'movie' ? parsed.title : cleanTitle(baseNameNoExt(file.relPath)).title)
    const year = fc?.year ?? parsed.year ?? null
    if (!title) {
      title = baseNameNoExt(file.relPath)
      reasons.push('no-title')
    }
    const c: ClassifiedFile = { ...base, kind: 'movie', movieKey: movieKeyFor(title, year), year }
    out.push(c)
    const list = movieVotes.get(c.movieKey!) ?? []
    list.push({ title, score: fc?.movieTitle ? 10 : 1, year })
    movieVotes.set(c.movieKey!, list)
  }

  // A movie key without year is merged into the single same-title key that has one.
  const keysByTitle = new Map<string, string[]>()
  for (const k of movieVotes.keys()) {
    const t = k.replace(/:\d{4}$/, '')
    keysByTitle.set(t, [...(keysByTitle.get(t) ?? []), k])
  }
  for (const c of out) {
    if (c.kind !== 'movie' || /:\d{4}$/.test(c.movieKey!)) continue
    const withYear = (keysByTitle.get(c.movieKey!) ?? []).filter((k) => k !== c.movieKey)
    if (withYear.length === 1) {
      const target = withYear[0]
      movieVotes.get(target)!.push(...movieVotes.get(c.movieKey!)!)
      movieVotes.delete(c.movieKey!)
      c.movieKey = target
      c.year = Number(target.slice(-4))
    }
  }

  // Shows: display title + year
  const shows = new Map<string, TitleInfo>()
  for (const [key, votes] of showVotes) {
    const best = bestVote(votes)
    const custom = corrections.shows.get(key)?.title
    shows.set(key, { title: custom || best.title, year: mostCommonYear(votes) })
  }
  const movies = new Map<string, TitleInfo>()
  for (const [key, votes] of movieVotes) {
    const best = bestVote(votes)
    movies.set(key, { title: best.title, year: best.year ?? mostCommonYear(votes) })
  }

  // Review flags
  const byShow = new Map<string, ClassifiedFile[]>()
  const episodeDirs = new Set<string>()
  for (const c of out) {
    if (c.kind !== 'episode') continue
    byShow.set(c.showKey!, [...(byShow.get(c.showKey!) ?? []), c])
    episodeDirs.add(dirname(c.file.path))
  }
  for (const files of byShow.values()) {
    const anyGuessed = files.some((f) => guessedSeason.get(f))
    const anyExplicit = files.some((f) => !guessedSeason.get(f))
    if (anyGuessed && anyExplicit) for (const f of files) if (guessedSeason.get(f)) f.reasons.push('mixed-seasons')
  }
  const slots = new Map<string, ClassifiedFile[]>()
  for (const c of out) {
    const slot = c.kind === 'episode' ? `${c.showKey}|${c.season}|${c.episode}` : c.movieKey!
    slots.set(slot, [...(slots.get(slot) ?? []), c])
    // Loose movies next to loose episodes at the root of "Downloads" are normal; inside a show's folder they are suspicious.
    const inSubFolder = dirname(c.file.relPath) !== '.'
    if (c.kind === 'movie' && inSubFolder && !corrections.files.get(c.file.fingerprint)?.kind && episodeDirs.has(dirname(c.file.path))) {
      c.reasons.push('movie-in-show-folder')
    }
  }
  for (const group of slots.values()) {
    const settled = group.some((c) => corrections.preferred?.has(c.file.fingerprint))
    if (group.length > 1 && !settled) for (const c of group) c.reasons.push('duplicate')
  }
  // Files the user marked as checked leave "À vérifier".
  for (const c of out) if (corrections.files.get(c.file.fingerprint)?.reviewed) c.reasons.length = 0

  return { files: out, shows, movies }
}

export interface RankableFile {
  present: boolean
  resolution: number | null
  size: number
  preferred: boolean
}

/** Best copy first: user's choice, then available, then resolution, then size. */
export function rankFiles<T extends RankableFile>(files: T[]): T[] {
  return [...files].sort(
    (a, b) =>
      Number(b.preferred && b.present) - Number(a.preferred && a.present) ||
      Number(b.present) - Number(a.present) ||
      (b.resolution ?? 0) - (a.resolution ?? 0) ||
      b.size - a.size
  )
}
