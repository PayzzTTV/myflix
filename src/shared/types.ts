// Types shared between the main process, the preload script and the UI.

export type EndAction = 'keep' | 'mark' | 'trash'

export interface AppSettings {
  /** Default "finished episode" behaviour for shows without their own setting */
  endActionDefault: EndAction
  /** Seconds before the next episode starts */
  countdownSeconds: number
  /** Ask "Tu es toujours là ?" after N episodes in a row (0 = never) */
  stillWatchingAfter: number
  /** Ask before moving a finished episode to the Trash */
  confirmTrash: boolean
  /** Preferred audio: French dub or original version */
  audioPref: 'vf' | 'vo'
  /** Preferred subtitle language ('none' = off) */
  subtitlePref: 'fr' | 'en' | 'none'
  /** Only forced subtitles when the audio is French */
  forcedSubsOnlyWithVF: boolean
  /** Always original audio + French subtitles (overrides the two above) */
  alwaysVOWithFrSubs: boolean
  /** Files smaller than this (MB) are ignored unless alone in their folder */
  minFileSizeMB: number
  /** the "add a TMDB key" banner was closed */
  tmdbBannerDismissed: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  endActionDefault: 'keep',
  countdownSeconds: 5,
  stillWatchingAfter: 0,
  confirmTrash: true,
  audioPref: 'vf',
  subtitlePref: 'fr',
  forcedSubsOnlyWithVF: true,
  alwaysVOWithFrSubs: false,
  minFileSizeMB: 50,
  tmdbBannerDismissed: false
}

/** Intro (opening credits) markers, set once and reused for the whole show. */
export interface IntroMarkers {
  /** seconds from the start of the episode */
  start: number
  end: number
  /** same markers as a share of the episode duration (null if unknown) */
  startPct: number | null
  endPct: number | null
  /** duration of the episode the markers were set on */
  refDuration: number | null
}

export interface ShowPrefs {
  autoplay?: boolean
  endAction?: EndAction
  intro?: IntroMarkers
  /** skip the intro without asking once markers exist */
  autoSkipIntro?: boolean
  /** markers set by hand win over the intro found automatically (chapters, sound) */
  introManual?: boolean
  absoluteNumbering?: boolean
  /** audio language picked by hand during playback (normalized code) */
  audioLang?: string
  /** subtitle language picked by hand during playback, or 'off' */
  subLang?: string
}

/** Patch sent by the UI: null resets a value to its default. */
export type ShowPrefsPatch = {
  autoplay?: boolean
  endAction?: EndAction | null
  absoluteNumbering?: boolean
  autoSkipIntro?: boolean
  intro?: { start: number; end: number } | null
}

export type PlayTarget = { kind: 'episode'; episodeId: number } | { kind: 'movie'; movieKey: string }

export interface PlayerState {
  active: boolean
  target: PlayTarget | null
  showKey: string | null
  title: string
  subtitle: string
  position: number
  duration: number | null
  paused: boolean
  /** seconds left before the next episode, when a countdown is running */
  countdown: number | null
  intro: {
    /** the show has intro markers */
    marked: boolean
    /** the user is marking the intro (start set, waiting for the end) */
    marking: boolean
    /** playback is inside the intro: "Passer le générique" is available */
    canSkip: boolean
  }
}

export interface PlayerClosed {
  showKey: string | null
  movieKey: string | null
}

export interface MpvStatus {
  found: boolean
  path: string | null
}

export interface LibraryFolder {
  id: number
  path: string
  name: string
  online: boolean
  lastScanAt: number | null
  fileCount: number
}

export type ReviewReason =
  | 'no-title' // no usable title anywhere
  | 'root-title' // title taken from the library root folder name
  | 'duplicate' // several files for the same episode/movie
  | 'movie-in-show-folder' // file without episode marker next to episodes of a show
  | 'mixed-seasons' // show mixes explicit seasons and guessed ones

export interface FileInfo {
  id: number
  path: string
  fingerprint: string
  relPath: string
  folderId: number
  size: number
  resolution: number | null
  present: boolean
  /** the library folder is not reachable (external disk unplugged) */
  offline: boolean
  preferred: boolean
}

/** Show / movie details from TMDB (images are TMDB paths, served from the local cache). */
export interface ItemMeta {
  tmdbId: number
  title: string
  originalTitle: string | null
  overview: string | null
  year: number | null
  genres: string[]
  /** TMDB average, 0..10 */
  rating: number | null
  poster: string | null
  backdrop: string | null
  /** minutes: movie length, or usual episode length */
  runtime: number | null
}

export interface EpisodeMeta {
  title: string | null
  overview: string | null
  still: string | null
  runtime: number | null
  airDate: string | null
}

/** A TMDB search result offered in « Ce n’est pas la bonne série ? » */
export interface MetaCandidate {
  tmdbId: number
  title: string
  originalTitle: string | null
  year: number | null
  overview: string | null
  poster: string | null
}

export interface TmdbStatus {
  hasKey: boolean
  /** items still waiting for their details */
  pending: number
  /** last problem worth showing (bad key, offline…) */
  error: string | null
}

export interface EpisodeItem {
  id: number
  showKey: string
  season: number
  episode: number
  episodeEnd: number | null
  title: string | null
  watched: boolean
  position: number
  duration: number | null
  lastPlayedAt: number | null
  files: FileInfo[]
  /** at least one copy is playable right now */
  available: boolean
  meta: EpisodeMeta | null
}

export interface NextUp {
  episodeId: number
  season: number
  episode: number
  position: number
  resume: boolean
}

export interface ShowSummary {
  key: string
  title: string
  year: number | null
  seasons: number[]
  episodeCount: number
  watchedCount: number
  /** every copy lives on a library folder that is not reachable */
  offline: boolean
  needsReview: boolean
  addedAt: number
  lastPlayedAt: number | null
  next: NextUp | null
  prefs: ShowPrefs
  meta: ItemMeta | null
  /** the user chose « aucune correspondance » on TMDB */
  metaUnlinked: boolean
  /** title read from the file names (used to search TMDB) */
  fileTitle: string
}

export interface ShowDetail extends ShowSummary {
  episodes: EpisodeItem[]
}

export interface MovieSummary {
  key: string
  title: string
  year: number | null
  watched: boolean
  position: number
  duration: number | null
  addedAt: number
  lastPlayedAt: number | null
  offline: boolean
  available: boolean
  files: FileInfo[]
  needsReview: boolean
  meta: ItemMeta | null
  metaUnlinked: boolean
  fileTitle: string
}

export interface ReviewItem {
  fileId: number
  path: string
  relPath: string
  fingerprint: string
  reasons: ReviewReason[]
  kind: 'episode' | 'movie'
  showKey: string | null
  movieKey: string | null
  title: string
  season: number | null
  episode: number | null
}

export interface LibrarySnapshot {
  shows: ShowSummary[]
  movies: MovieSummary[]
  review: ReviewItem[]
  folders: LibraryFolder[]
}

export interface ScanStatus {
  running: boolean
  lastScanAt: number | null
  filesFound: number
  inProgress: number
  error: string | null
}

/** Manual corrections, stored durably and applied over automatic detection. */
export type Correction =
  | { type: 'file'; fingerprint: string; data: FileCorrection | null }
  | { type: 'show'; showKey: string; data: ShowCorrection | null }
  | { type: 'prefer'; fingerprint: string; preferred: boolean }

export interface FileCorrection {
  kind?: 'episode' | 'movie'
  showTitle?: string
  season?: number
  episode?: number
  movieTitle?: string
  year?: number
  /** the user checked this file: hide it from "À vérifier" */
  reviewed?: boolean
}

export interface ShowCorrection {
  /** display title chosen by the user */
  title?: string
  /** all files of this show belong to another show */
  mergeInto?: string
  /** all files of this show are actually movies */
  asMovies?: boolean
}

/** Finished episodes moved to the Trash, undo and folder clean-up proposals. */
export interface TrashNotice {
  id: number
  kind: 'trashed' | 'restored' | 'kept' | 'manual' | 'error'
  text: string
}

export interface FolderProposal {
  id: number
  path: string
  name: string
  /** what is left in it (sub-titles, nfo, images…) */
  leftovers: string[]
}

export interface TrashState {
  /** last thing that can be undone in this session */
  undo: { label: string; count: number } | null
  notice: TrashNotice | null
  folders: FolderProposal[]
}

/** « Nouvelle version disponible » (installed app on macOS only). */
export interface UpdateStatus {
  available: boolean
  /** short id of the newer version */
  latest: string | null
}

/** « Version » line at the bottom of the settings. */
export interface AppInfo {
  version: string
  /** short commit id, null if unknown */
  commit: string | null
  /** built with changes not yet committed */
  dirty: boolean
  builtAt: string | null
  packaged: boolean
}
