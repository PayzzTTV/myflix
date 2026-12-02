/**
 * Media file name parser.
 *
 * Pure functions only (no fs access) so it can be unit-tested exhaustively.
 * Input: a path relative to a library root ("Show/Season 1/Show.S01E02.mkv").
 * Output: what the file most likely is (episode or movie), cleaned titles,
 * season/episode numbers, year and resolution.
 */

export const VIDEO_EXTENSIONS = new Set(['mkv', 'mp4', 'm4v', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'wmv', 'flv'])

export type EpisodeStyle = 'sxe' | 'words' | 'season-dash' | 'x' | 's-dash' | 'ep' | 'dash' | 'bare'

export interface EpisodeMatch {
  season?: number
  episode: number
  episodeEnd?: number
  /** index of the first char of the match in the source string */
  index: number
  /** index just after the match (range included) */
  end: number
  style: EpisodeStyle
}

export interface ParsedMedia {
  kind: 'episode' | 'movie'
  /** Cleaned show title (episodes) or movie title. May be '' when nothing usable was found. */
  title: string
  /** Where the title came from. 'root' = library root folder name (low confidence). */
  titleSource: 'file' | 'folder' | 'root' | 'none'
  year?: number
  season?: number
  /** true when the season number was not found anywhere and defaulted to 1 */
  seasonGuessed?: boolean
  episode?: number
  episodeEnd?: number
  /** Anime-style "Show - 105" numbering without any season information */
  absolute?: boolean
  episodeTitle?: string
  resolution?: number
}

// ---------------------------------------------------------------------------
// Release tags
// ---------------------------------------------------------------------------

/** Tags that always end a title (quality, source, codecs, audio). */
const HARD_TAGS = new Set([
  'uhd', '4k', '2k', 'fhd', 'fullhd', 'hdr', 'hdr10', 'hdr10+', 'hdr10plus', 'dv', 'dovi', 'sdr', '10bit', '10-bit', '8bit', 'hi10p', 'hi10',
  'bluray', 'blu-ray', 'bdrip', 'brrip', 'bdremux', 'remux', 'bd', 'web', 'web-dl', 'webdl', 'webrip', 'web-rip', 'hdtv', 'pdtv', 'dsr', 'dvdrip',
  'dvdscr', 'dvd', 'dvd5', 'dvd9', 'hdrip', 'hdlight', 'mhd', 'tvrip', 'vhsrip', 'satrip',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'xvid', 'divx', 'av1', 'vp9', 'mpeg2',
  'aac', 'aac2', 'aac5', 'ac3', 'eac3', 'e-ac3', 'dd', 'ddp', 'dd2', 'dd5', 'ddp2', 'ddp5', 'dd+', 'dts', 'dts-hd', 'dtshd', 'dts-x', 'dtsx',
  'truehd', 'atmos', 'flac', 'mp3', 'opus', 'lpcm', 'pcm',
  'amzn', 'nf', 'dsnp', 'hmax', 'atvp', 'pcok', 'pmtp', 'hulu', 'cr', 'adn', 'crav', 'itunes', 'canal+', 'mycanal'
])

/** Tags that end a title but may precede the year (languages, editions...). */
const SOFT_TAGS = new Set([
  'multi', 'multi-subs', 'multisubs', 'vostfr', 'vost', 'vo', 'vf', 'vf2', 'vff', 'vfq', 'vfi', 'french', 'truefrench', 'subfrench',
  'fr', 'eng', 'english', 'ita', 'spa', 'ger', 'german', 'jap', 'jpn', 'dual', 'dubbed', 'subbed', 'dub', 'sub', 'subs', 'fastsub',
  'proper', 'repack', 'rerip', 'real', 'internal', 'limited', 'extended', 'unrated', 'uncut', 'remastered', 'restored', 'criterion',
  'directors', "director's", 'dc', 'imax', 'hybrid', '3d', 'sbs', 'hsbs', 'complete', 'integrale', 'intégrale', 'pack', 'readnfo', 'nfo', 'custom',
  'saison', 'season', 'version', 'theatrical'
])

const RESOLUTION_TAG = /^\d{3,4}[pi]$/

function tagKind(token: string): 'hard' | 'soft' | null {
  const t = token.toLowerCase().replace(/^[-–]+|[-–]+$/g, '')
  if (!t) return null
  const candidates = [t]
  const head = t.split('-')[0]
  if (head && head !== t) candidates.push(head)
  for (const c of candidates) {
    if (RESOLUTION_TAG.test(c) || HARD_TAGS.has(c)) return 'hard'
    if (SOFT_TAGS.has(c)) return 'soft'
  }
  return null
}

const MAX_YEAR = new Date().getFullYear() + 1

function isYear(token: string): boolean {
  if (!/^(19|20)\d{2}$/.test(token)) return false
  const y = Number(token)
  return y >= 1900 && y <= MAX_YEAR
}

function titleCase(s: string): string {
  return s
    .split(' ')
    .map((w) => (w ? w[0].toLocaleUpperCase('fr') + w.slice(1) : w))
    .join(' ')
}

const ACRONYM_PLACEHOLDER = '\u0001'

/**
 * Removes release noise from a raw name fragment and extracts the year.
 * "The.Matrix.1999.1080p.BluRay.x264-GRP" -> { title: "The Matrix", year: 1999 }
 */
export function cleanTitle(raw: string): { title: string; year?: number } {
  let s = raw
  // Torrent site prefixes: "[ www.Site.com ] - ", "www.site.tld - "
  s = s.replace(/^[\s._-]*[[(]\s*www\.[^\])]*[\])][\s._-]*/i, '')
  s = s.replace(/^[\s._-]*www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[\s._]*-)?[\s._]+/i, '')
  // Leading "[Group]" blocks (anime)
  s = s.replace(/^\s*(?:\[[^\]]*\]\s*)+/, '')
  // Glue codec names before splitting on dots
  s = s.replace(/\b([hx])\.(26[45])\b/gi, '$1$2')
  // Protect acronyms like S.H.I.E.L.D. or U.S.
  s = s.replace(/(?<![a-z0-9])(?:[a-z]\.){2,}(?:[a-z](?![a-z0-9]))?/gi, (m) =>
    m.endsWith('.') ? m.replace(/\./g, ACRONYM_PLACEHOLDER) + ' ' : m.replace(/\./g, ACRONYM_PLACEHOLDER)
  )
  s = s.replace(/[._]/g, ' ').replace(/[[\](){}]/g, ' ')
  s = s.split(ACRONYM_PLACEHOLDER).join('.')

  const tokens = s.split(/\s+/).filter(Boolean)
  let firstTag = tokens.length
  let firstHard = tokens.length
  for (let i = 0; i < tokens.length; i++) {
    const k = tagKind(tokens[i])
    if (k && firstTag === tokens.length) firstTag = i
    if (k === 'hard') {
      firstHard = i
      break
    }
  }
  let yearIdx = -1
  for (let i = 1; i < Math.min(firstHard, tokens.length); i++) {
    if (isYear(tokens[i])) yearIdx = i
  }
  const end = Math.min(firstTag, yearIdx >= 0 ? yearIdx : tokens.length)
  const kept = tokens.slice(0, end)
  const isSep = (t: string): boolean => /^[-–—:+,;~|]+$/.test(t)
  while (kept.length && isSep(kept[kept.length - 1])) kept.pop()
  while (kept.length && isSep(kept[0])) kept.shift()
  let title = kept.join(' ').replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, '').trim()
  const letters = title.replace(/[^\p{L}]/gu, '')
  if (letters && (letters === letters.toLowerCase() || (letters === letters.toUpperCase() && letters.length > 3))) {
    title = titleCase(title.toLowerCase())
  }
  return yearIdx >= 0 ? { title, year: Number(tokens[yearIdx]) } : { title }
}

// ---------------------------------------------------------------------------
// Episode patterns
// ---------------------------------------------------------------------------

const RX_SXE = /(?<![a-z0-9])s(\d{1,2})[ ._-]?e(?:p)?(\d{1,4})(?!\d)/i
const RX_WORDS = /(?:season|saison)[ ._-]*(\d{1,2})[ ._-]*(?:-[ ._-]*)?(?:episode|[ée]pisode|ep\.?|e)[ ._-]*(\d{1,4})(?!\d)/i
const RX_SEASON_DASH = /(?:season|saison)[ ._]*(\d{1,2})[ ._]+-[ ._]+(\d{1,4})(?![\dp])/i
const RX_X = /(?<![a-z0-9])(\d{1,2})x(\d{2,3})(?!\d)/i
const RX_S_DASH = /(?<![a-z0-9])s(\d{1,2})[ ._]+-[ ._]+(\d{1,4})(?![\dp])/i
const RX_EP = /(?<![a-z0-9])(?:(?:episode|[ée]pisode|ep)[ ._-]*|e)(\d{1,4})(?![\dpi])/i
const RX_DASH = /^(.*?[^ ._-])[ ._]+-[ ._]+(\d{2,4})(?:v\d)?(?=$|[ ._[(-])/
const RX_BARE = /^(\d{1,3})(?:v\d)?(?=$|[ ._-])/
const RX_RANGE = /^(?:-?e|-|[ ._]e|[ ._]?-[ ._]?e?)(\d{1,4})(?![\dpi])/i

function withRange(name: string, m: EpisodeMatch): EpisodeMatch {
  let end = m.end
  let last = m.episode
  for (;;) {
    const r = RX_RANGE.exec(name.slice(end))
    if (!r) break
    const n = Number(r[1])
    if (n <= last || n - m.episode > 5) break
    last = n
    end += r[0].length
  }
  return last !== m.episode ? { ...m, episodeEnd: last, end } : m
}

/**
 * Finds an episode marker in a single name (file base name or folder name).
 * `allowBare` enables "05 - Title" style names (only valid inside a season folder).
 */
export function matchEpisode(name: string, opts: { allowBare?: boolean } = {}): EpisodeMatch | null {
  let r = RX_SXE.exec(name)
  if (r) return withRange(name, { season: +r[1], episode: +r[2], index: r.index, end: r.index + r[0].length, style: 'sxe' })
  r = RX_WORDS.exec(name)
  if (r) return withRange(name, { season: +r[1], episode: +r[2], index: r.index, end: r.index + r[0].length, style: 'words' })
  r = RX_SEASON_DASH.exec(name)
  if (r) return { season: +r[1], episode: +r[2], index: r.index, end: r.index + r[0].length, style: 'season-dash' }
  r = RX_X.exec(name)
  if (r) return withRange(name, { season: +r[1], episode: +r[2], index: r.index, end: r.index + r[0].length, style: 'x' })
  r = RX_S_DASH.exec(name)
  if (r) return { season: +r[1], episode: +r[2], index: r.index, end: r.index + r[0].length, style: 's-dash' }
  r = RX_EP.exec(name)
  if (r) return withRange(name, { episode: +r[1], index: r.index, end: r.index + r[0].length, style: 'ep' })
  r = RX_DASH.exec(name)
  if (r) {
    const num = r[2]
    if (!(num.length === 4 && isYear(num))) {
      const index = r[1].length
      return { episode: +num, index, end: r[0].length, style: 'dash' }
    }
  }
  if (opts.allowBare) {
    r = RX_BARE.exec(name)
    if (r) return { episode: +r[1], index: 0, end: r[0].length, style: 'bare' }
  }
  return null
}

const STRONG_STYLES: EpisodeStyle[] = ['sxe', 'words', 'season-dash', 'x', 's-dash']

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

const RX_SEASON_FOLDER = /(?<![a-z0-9])(?:season|saison|series|s)[ ._-]*(\d{1,2})(?![\de]|x\d)/i
const RX_SPECIALS = /^(?:specials?|sp[ée]ciaux|sp[ée]cial)$/i

/** "Season 2", "Saison 02", "S02", "Show.Name.S02.1080p" -> season + text before it. */
export function matchSeasonFolder(name: string): { season: number; prefix: string } | null {
  if (RX_SPECIALS.test(name.trim())) return { season: 0, prefix: '' }
  const r = RX_SEASON_FOLDER.exec(name)
  if (!r) return null
  return { season: Number(r[1]), prefix: name.slice(0, r.index) }
}

const GENERIC_FOLDERS = new Set([
  'downloads', 'download', 'telechargements', 'telechargement', 'series', 'serie', 'series tv', 'tv', 'tv shows', 'shows', 'films', 'film',
  'movies', 'movie', 'videos', 'video', 'media', 'medias', 'torrents', 'torrent', 'complete', 'completed', 'incoming', 'new folder',
  'nouveau dossier', 'anime', 'animes', 'animation', 'manga', 'mangas', 'documentaires', 'documentaries', 'desktop', 'bureau', 'documents',
  'subs', 'sous titres', 'subtitles', 'sample', 'samples', 'extras', 'bonus', 'divers', 'a voir', 'vus', 'a trier', 'temp', 'tmp'
])

export function normalizeForCompare(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\./g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function isGenericFolder(name: string): boolean {
  return GENERIC_FOLDERS.has(normalizeForCompare(name))
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export function detectResolution(s: string): number | undefined {
  const r = /(?:^|[^a-z0-9])(4320|2160|1440|1080|720|576|540|480|360)[pi](?![a-z0-9])/i.exec(s)
  if (r) return Number(r[1])
  if (/(?:^|[^a-z0-9])(?:4k|uhd)(?![a-z0-9])/i.test(s)) return 2160
  return undefined
}

function stripExtension(fileName: string): string {
  const i = fileName.lastIndexOf('.')
  return i > 0 ? fileName.slice(0, i) : fileName
}

function cleanEpisodeTitle(rest: string): string | undefined {
  if (/^-[a-z0-9]+$/i.test(rest.trim())) return undefined // "-GROUP" release suffix
  const t = cleanTitle(rest).title
  // "FiNAL" marks a season finale in release names, it is not a title.
  if (!t || /^v\d$/i.test(t) || /^final$/i.test(t)) return undefined
  return t
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export interface ParseOptions {
  /** Base name of the library root folder (last-resort title source). */
  rootName?: string
}

export function parseMediaPath(relPath: string, opts: ParseOptions = {}): ParsedMedia {
  const parts = relPath.split(/[\\/]/).filter(Boolean)
  const fileName = parts.pop() ?? ''
  const base = stripExtension(fileName)
  const foldersClosestFirst = [...parts].reverse()
  const resolution = detectResolution(fileName) ?? detectResolution(parts.join('/'))

  // Closest season folder ("Season 2", "Show.S02.1080p", ...)
  let seasonCtx: { season: number; index: number } | undefined
  for (let i = 0; i < foldersClosestFirst.length; i++) {
    const f = foldersClosestFirst[i]
    if (matchEpisode(f) && STRONG_STYLES.includes(matchEpisode(f)!.style)) continue // episode folder, not a season folder
    const sm = matchSeasonFolder(f)
    if (sm) {
      seasonCtx = { season: sm.season, index: i }
      break
    }
  }

  let m = matchEpisode(base, { allowBare: !!seasonCtx })
  let matchSource: 'file' | 'parent' = 'file'

  // "Star Wars Episode 4 A New Hope 1977" is a movie, not an episode.
  if (m && m.style === 'ep' && !seasonCtx && /(?<!\d)(19|20)\d{2}(?!\d)/.test(base.slice(m.end))) m = null

  // Per-episode sub-folder: "Show.S01E02.1080p-GRP/whatever.mkv"
  if (!m && foldersClosestFirst.length) {
    const pm = matchEpisode(foldersClosestFirst[0])
    if (pm && STRONG_STYLES.includes(pm.style)) {
      m = pm
      matchSource = 'parent'
    }
  }

  if (!m) return parseMovie(base, foldersClosestFirst, resolution)

  const sourceName = matchSource === 'file' ? base : foldersClosestFirst[0]
  let { title, year } = cleanTitle(sourceName.slice(0, m.index))
  let titleSource: ParsedMedia['titleSource'] = title ? (matchSource === 'file' ? 'file' : 'folder') : 'none'
  let folderSeason: number | undefined = seasonCtx?.season

  if (!title) {
    const start = matchSource === 'parent' ? 1 : 0
    for (let i = start; i < foldersClosestFirst.length && !title; i++) {
      const f = foldersClosestFirst[i]
      const em = matchEpisode(f)
      if (em && STRONG_STYLES.includes(em.style)) {
        const t = cleanTitle(f.slice(0, em.index))
        if (folderSeason === undefined && em.season !== undefined) folderSeason = em.season
        if (t.title) ({ title, year } = { title: t.title, year: t.year ?? year })
        continue
      }
      const sm = matchSeasonFolder(f)
      if (sm) {
        if (folderSeason === undefined) folderSeason = sm.season
        const t = cleanTitle(sm.prefix)
        if (t.title) ({ title, year } = { title: t.title, year: t.year ?? year })
        continue
      }
      if (isGenericFolder(f)) continue
      const t = cleanTitle(f)
      if (t.title) ({ title, year } = { title: t.title, year: t.year ?? year })
    }
    if (title) titleSource = 'folder'
    else if (opts.rootName && !isGenericFolder(opts.rootName)) {
      const sm = matchSeasonFolder(opts.rootName)
      const t = cleanTitle(sm ? sm.prefix : opts.rootName)
      if (sm && folderSeason === undefined) folderSeason = sm.season
      if (t.title) {
        title = t.title
        year = t.year ?? year
        titleSource = 'root'
      }
    }
  }

  let season = m.season ?? folderSeason
  const seasonGuessed = season === undefined
  if (season === undefined) season = 1

  const result: ParsedMedia = {
    kind: 'episode',
    title,
    titleSource,
    season,
    episode: m.episode,
    resolution
  }
  if (year) result.year = year
  if (seasonGuessed) result.seasonGuessed = true
  if (m.episodeEnd !== undefined) result.episodeEnd = m.episodeEnd
  if (m.style === 'dash' && seasonGuessed) result.absolute = true
  if (matchSource === 'file') {
    const et = cleanEpisodeTitle(base.slice(m.end))
    if (et) result.episodeTitle = et
  }
  return result
}

function looksMeaningless(title: string): boolean {
  const n = normalizeForCompare(title)
  return n.length < 2 || /^[a-f0-9]{8,}$/.test(n.replace(/ /g, '')) || ['movie', 'film', 'video', 'main', 'feature'].includes(n)
}

function parseMovie(base: string, foldersClosestFirst: string[], resolution?: number): ParsedMedia {
  const fromFile = cleanTitle(base)
  const parent = foldersClosestFirst.find((f) => !isGenericFolder(f) && !matchSeasonFolder(f))
  const fromParent = parent && foldersClosestFirst[0] === parent ? cleanTitle(parent) : undefined

  let chosen = fromFile
  let titleSource: ParsedMedia['titleSource'] = 'file'
  if (fromParent?.title) {
    const sameish =
      normalizeForCompare(fromParent.title).startsWith(normalizeForCompare(fromFile.title)) ||
      normalizeForCompare(fromFile.title).startsWith(normalizeForCompare(fromParent.title))
    if (!fromFile.title || looksMeaningless(fromFile.title)) {
      chosen = fromParent
      titleSource = 'folder'
    } else if (!fromFile.year && fromParent.year && sameish) {
      chosen = { title: fromFile.title.length >= fromParent.title.length ? fromFile.title : fromParent.title, year: fromParent.year }
    }
  }
  const result: ParsedMedia = { kind: 'movie', title: chosen.title, titleSource: chosen.title ? titleSource : 'none', resolution }
  if (chosen.year) result.year = chosen.year
  return result
}
