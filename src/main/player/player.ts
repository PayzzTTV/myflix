import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AppSettings, EpisodeItem, IntroMarkers, PlayerClosed, PlayerState, PlayTarget, ShowPrefs } from '@shared/types'
import { chooseIntro, creditsFromChapters, creditsStep, creditsFromEnd, formatClock, introFromChapters, introWindow, isInIntro, type Chapter } from './intro'
import type { LibraryService } from '../library/service'
import { RESUME_MIN_SECONDS } from '../library/progress'
import { findMpv, MpvProcess, type MpvEvent } from './mpv'
import { mpvIpcPath } from '../platform/mpvLocate'
import { chooseTracks, trackLang, type Track } from './tracks'
import type { IntroFinder } from '../intro/detector'
import { mpvWindowArgs, type WindowFrame } from './windowPlace'
import { MpvWindowTracker, restorePlan, watchMpvWindow, type Rect, type WindowRestore } from './windowWatch'

/** Played share of a file after which it counts as watched. */
export const WATCHED_RATIO = 0.92
const SAVE_EVERY_MS = 5000

export class MpvMissingError extends Error {
  constructor() {
    super('mpv n’est pas installé.')
    this.name = 'MpvMissingError'
  }
}

interface Playable {
  target: PlayTarget
  path: string
  showKey: string | null
  season: number | null
  episode: number | null
  episodeEnd: number | null
  title: string
  subtitle: string
  resumeAt: number
}

interface Current extends Playable {
  position: number
  duration: number | null
  paused: boolean
  watchedMarked: boolean
  finished: boolean
  /** intro already skipped (or offered) for this file: never twice */
  introSkipped: boolean
  introOffered: boolean
  /** in the last seconds of an episode (the "Épisode suivant" button shows) */
  nearEnd: boolean
  /** next episode, looked up once when nearing the end (null: none) */
  upNext?: EpisodeItem | null
  /** a next episode exists (the player shows "Épisode suivant") */
  hasNext: boolean
  /** intro found in the file's chapters ("Opening", "Générique"…): wins over the show's markers */
  chapterIntro: { start: number; end: number } | null
  /** intro found by comparing the sound with neighbouring episodes */
  audioIntro: { start: number; end: number } | null
  /** where the end credits start (chapter or sound shared with neighbouring episodes); null: unknown */
  creditsAt: number | null
  /** the episode was ended early because its credits started (undone if the user goes back) */
  endedByCredits: boolean
}

/** What the on-video buttons (resources/mpv/myflix_ui.lua) show. */
interface UiCard {
  kind: 'countdown' | 'still' | 'next'
  label: string
  title: string
  seconds?: number
  total?: number
}

export interface UiState {
  skip: boolean
  card: UiCard | null
}

export interface UiInput {
  finished: boolean
  nearEnd: boolean
  upNext: EpisodeItem | null | undefined
  pendingNext: EpisodeItem | null
  askingStillThere: boolean
  countdown: number | null
  countdownTotal: number
  introCanSkip: boolean
}

export function episodeLabel(e: EpisodeItem): string {
  return `S${pad(e.season)} · E${pad(e.episode)}${e.title ? ` — ${e.title}` : ''}`
}

/** What the on-video buttons show for a given player situation (null: nothing playing). */
export function uiStateFor(i: UiInput | null): UiState {
  if (!i) return { skip: false, card: null }
  let card: UiCard | null = null
  if (i.pendingNext) {
    const title = episodeLabel(i.pendingNext)
    if (i.askingStillThere) card = { kind: 'still', label: 'Tu es toujours là ?', title }
    else if (i.countdown !== null) card = { kind: 'countdown', label: 'Épisode suivant', title, seconds: i.countdown, total: i.countdownTotal }
    else if (i.finished) card = { kind: 'next', label: 'Épisode suivant', title }
  } else if (i.nearEnd && !i.finished && i.upNext) {
    card = { kind: 'next', label: 'Épisode suivant', title: episodeLabel(i.upNext) }
  }
  return { skip: i.introCanSkip && !card, card }
}

/** The "Épisode suivant" button appears this long before the end of an episode. */
const NEAR_END_SECONDS = 40

/** System font of the player controls (".SF NS" is the macOS system font, San Francisco). */
const UI_FONT = process.platform === 'win32' ? 'Segoe UI' : '.SF NS'

/** A file mpv no longer has open (replaced by another one, or mpv closed). */
export interface ReleasedFile {
  target: PlayTarget
  showKey: string | null
  path: string
  label: string
  /** played to the end (>= 92 %) */
  watched: boolean
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Drives a single mpv window: loads files, resumes, saves the position,
 * chains episodes (same window, no restart) and handles Myflix shortcuts.
 * Emits 'state' (PlayerState), 'released' (ReleasedFile) and 'closed' (PlayerClosed).
 */
export class PlayerController extends EventEmitter {
  private mpv: MpvProcess | null = null
  /** Myflix is quitting: nothing is written any more (see cleanup) */
  private closing = false
  private starting: Promise<MpvProcess> | null = null
  /** temporary folder of the progress-bar previews, deleted when the player closes */
  private thumbDir: string | null = null
  /** Myflix window, where the mpv window opens (set by index.ts) */
  private windowFrame: () => WindowFrame | null = () => null
  /** where the mpv window is (macOS), so that Myflix comes back there (see windowWatch.ts) */
  private watchWindow: ((pid: number, onFrame: (f: Rect | null) => void) => () => void) | null =
    process.platform === 'darwin' ? watchMpvWindow : null
  private stopWatch: (() => void) | null = null
  private mpvWindow = new MpvWindowTracker()
  private cur: Current | null = null
  private tracks: Track[] = []
  private tracksAppliedAt = 0
  private lastSave = 0
  private countdownTimer: NodeJS.Timeout | null = null
  private countdown: number | null = null
  /** next episode waiting for the user (autoplay off, "still there?", cancelled countdown) */
  private pendingNext: EpisodeItem | null = null
  private askingStillThere = false
  private streak = 0
  /** start of the intro, while the user is marking it with "i" */
  private introMarkStart: number | null = null
  private introCanSkip = false
  private countdownTotal = 0
  /** last state sent to the on-video buttons (avoids resending the same) */
  private uiSent = ''

  constructor(
    private readonly library: LibraryService,
    private readonly getSettings: () => AppSettings,
    private readonly inputConfPath: string,
    private readonly chosenMpv: () => string | null = () => null,
    private readonly introFinder: IntroFinder | null = null
  ) {
    super()
  }

  get state(): PlayerState {
    const c = this.cur
    return {
      active: !!c,
      target: c?.target ?? null,
      showKey: c?.showKey ?? null,
      title: c?.title ?? '',
      subtitle: c?.subtitle ?? '',
      position: c?.position ?? 0,
      duration: c?.duration ?? null,
      paused: c?.paused ?? false,
      countdown: this.countdown,
      intro: {
        marked: !!c?.chapterIntro || !!c?.audioIntro || !!this.introMarkers(),
        marking: this.introMarkStart !== null,
        canSkip: this.introCanSkip
      }
    }
  }

  /** Path of the file mpv has open right now (never touched while open). */
  get currentPath(): string | null {
    return this.cur?.path ?? null
  }

  get active(): boolean {
    return !!this.mpv?.alive || !!this.starting
  }

  osd(text: string, ms = 3000): void {
    this.mpv?.osd(text, ms)
  }

  private emitState(): void {
    this.emit('state', this.state)
    this.pushUi()
  }

  /** Tells the on-video buttons what to show. */
  private pushUi(): void {
    const mpv = this.mpv
    if (!mpv?.alive) return
    const c = this.cur
    const info = c && { title: c.title, subtitle: c.subtitle, kind: c.showKey ? 'episode' : 'movie', hasNext: c.hasNext }
    const json = JSON.stringify({
      info,
      ...uiStateFor(
        c && {
          finished: c.finished,
          nearEnd: c.nearEnd,
          upNext: c.upNext,
          pendingNext: this.pendingNext,
          askingStillThere: this.askingStillThere,
          countdown: this.countdown,
          countdownTotal: this.countdownTotal,
          introCanSkip: this.introCanSkip
        }
      )
    })
    if (json === this.uiSent) return
    this.uiSent = json
    mpv.command('script-message-to', 'myflix_ui', 'state', json).catch(() => undefined)
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  async play(target: PlayTarget, opts: { fromStart?: boolean } = {}): Promise<void> {
    const item = this.resolve(target)
    this.streak = 0
    // Started from Myflix: bring the mpv window to the front, even if it was already open.
    await this.load(item, opts.fromStart ? 0 : item.resumeAt, { focus: true })
  }

  stop(): void {
    // Myflix may be quitting: mpv's exit (which saves too) can come after the end.
    this.saveNow()
    this.mpv?.quit()
  }

  /**
   * "Revenir à la vidéo": opens the video window again, at the same place in the
   * video. Myflix cannot bring an open mpv window to the front (macOS only lets
   * the active app activate itself), but a new mpv window comes to the front.
   * Neither 'closed' nor 'released': the same video goes on.
   */
  async reopen(): Promise<void> {
    const c = this.cur
    const mpv = this.mpv
    if (!c || !mpv?.alive || c.finished || this.closing) return
    this.saveNow()
    this.cancelCountdown()
    mpv.removeAllListeners('event')
    mpv.removeAllListeners('exit')
    this.stopWatching()
    // the new mpv uses the same socket: the old one must be gone first
    await new Promise<void>((resolve) => {
      mpv.once('exit', () => resolve())
      mpv.quit()
    })
    if (this.mpv === mpv) this.mpv = null
    if (this.closing) return
    await this.load(c, c.position, { focus: true })
  }

  /** Where the mpv window opens: over the Myflix window. */
  setWindowFrame(fn: () => WindowFrame | null): void {
    this.windowFrame = fn
  }

  /** Tests: replaces the reading of the mpv window place (null: none). */
  setWindowWatch(fn: ((pid: number, onFrame: (f: Rect | null) => void) => () => void) | null): void {
    this.watchWindow = fn
  }

  /** How Myflix should come back after the video, from where the mpv window last was. */
  windowRestore(myflixFullscreen: boolean): WindowRestore | null {
    return restorePlan(this.mpvWindow, myflixFullscreen)
  }

  /**
   * Myflix quits (its database is about to close): stop listening to mpv, whose
   * exit may only arrive afterwards, and never write again. The position was
   * saved by stop() just before. Also removes the temporary previews.
   */
  cleanup(): void {
    this.closing = true
    this.cancelCountdown()
    this.mpv?.removeAllListeners('exit')
    this.mpv?.removeAllListeners('event')
    this.removeThumbs()
    this.stopWatching()
  }

  private stopWatching(): void {
    this.stopWatch?.()
    this.stopWatch = null
  }

  /** Dev/test helper: raw access to the running mpv. */
  get debugMpv(): MpvProcess | null {
    return this.mpv
  }

  /** dev only: last state sent to the on-video buttons */
  get debugUi(): string {
    return this.uiSent
  }

  get debugTracks(): Track[] {
    return this.tracks
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  private resolve(target: PlayTarget): Playable {
    if (target.kind === 'episode') {
      const ctx = this.library.getEpisodeContext(target.episodeId)
      if (!ctx) throw new Error('Épisode introuvable.')
      return this.playableFromEpisode(ctx.show.key, ctx.show.title, ctx.episode)
    }
    const m = this.library.getMovie(target.movieKey)
    if (!m) throw new Error('Film introuvable.')
    const file = m.files.find((f) => f.present)
    if (!file) throw new Error(m.offline ? 'Le disque de ce film n’est pas connecté.' : 'Le fichier de ce film est introuvable.')
    return {
      target,
      path: file.path,
      showKey: null,
      season: null,
      episode: null,
      episodeEnd: null,
      title: m.title,
      subtitle: m.year ? String(m.year) : 'Film',
      resumeAt: !m.watched && m.position >= RESUME_MIN_SECONDS ? m.position : 0
    }
  }

  private playableFromEpisode(showKey: string, showTitle: string, e: EpisodeItem): Playable {
    const file = e.files.find((f) => f.present)
    if (!file) throw new Error(e.files.some((f) => f.offline) ? 'Le disque de cet épisode n’est pas connecté.' : 'Le fichier de cet épisode est introuvable.')
    const num = `S${pad(e.season)} · E${pad(e.episode)}${e.episodeEnd ? `-${pad(e.episodeEnd)}` : ''}`
    return {
      target: { kind: 'episode', episodeId: e.id },
      path: file.path,
      showKey,
      season: e.season,
      episode: e.episode,
      episodeEnd: e.episodeEnd,
      title: showTitle,
      subtitle: e.title ? `${num} — ${e.title}` : num,
      resumeAt: !e.watched && e.position >= RESUME_MIN_SECONDS ? e.position : 0
    }
  }

  private async ensureMpv(): Promise<MpvProcess> {
    if (this.mpv?.alive) return this.mpv
    if (this.starting) return this.starting
    const path = findMpv(this.chosenMpv())
    if (!path) throw new MpvMissingError()
    this.removeThumbs()
    try {
      this.thumbDir = mkdtempSync(join(tmpdir(), 'myflix-thumbs-'))
    } catch {
      this.thumbDir = null // no previews, the rest works
    }
    const args = [
      '--no-config',
      '--idle=yes',
      '--force-window=yes',
      '--keep-open=yes',
      '--hwdec=auto-safe',
      '--ytdl=no',
      `--input-conf=${this.inputConfPath}`,
      `--script=${join(dirname(this.inputConfPath), 'myflix_ui.lua')}`,
      // Myflix draws its own controls (myflix_ui.lua) instead of mpv's
      '--osc=no',
      '--osd-bar=no',
      `--script-opts=myflix_ui-font=${UI_FONT}`,
      // one entry each: a path may contain commas
      ...(this.thumbDir ? [`--script-opts-append=myflix_ui-thumbs=${this.thumbDir}`, `--script-opts-append=myflix_ui-mpv=${path}`] : []),
      `--osd-font=${UI_FONT}`,
      '--osd-color=#FFFFFF',
      '--osd-border-color=#B0000000',
      '--osd-border-size=1.5',
      '--osd-font-size=34',
      '--title=${media-title} — Myflix',
      '--sub-auto=fuzzy',
      '--sub-file-paths=Subs:subs:Sous-titres:sous-titres:Subtitles:subtitles',
      ...mpvWindowArgs(process.platform, this.windowFrame()),
      '--save-position-on-quit=no',
      '--resume-playback=no',
      // dev only: e.g. "--vo=null --ao=null --force-window=no" for headless tests
      ...(process.env.MYFLIX_MPV_EXTRA_ARGS && !process.env.MYFLIX_PACKAGED ? process.env.MYFLIX_MPV_EXTRA_ARGS.split(' ') : [])
    ]
    this.uiSent = ''
    this.starting = MpvProcess.start(path, args, mpvIpcPath(process.platform, process.pid, tmpdir()))
    try {
      const mpv = await this.starting
      this.mpv = mpv
      mpv.on('event', (e: MpvEvent) => this.onEvent(e))
      mpv.on('exit', () => this.onExit())
      for (const p of ['time-pos', 'duration', 'pause', 'eof-reached', 'aid', 'sid', 'fullscreen']) mpv.observe(p)
      this.mpvWindow = new MpvWindowTracker()
      this.stopWatching()
      if (this.watchWindow && mpv.pid) {
        const tracker = this.mpvWindow
        this.stopWatch = this.watchWindow(mpv.pid, (f) => tracker.frame(f))
      }
      return mpv
    } finally {
      this.starting = null
    }
  }

  private async load(item: Playable, startAt: number, opts: { focus?: boolean } = {}): Promise<void> {
    this.cancelCountdown()
    this.pendingNext = null
    this.askingStillThere = false
    const prev = this.cur
    if (prev && !prev.finished) this.saveNow()
    const mpv = await this.ensureMpv()
    const hasNext =
      !!item.showKey && !!this.library.adjacentEpisode(item.showKey, { season: item.season!, episode: item.episode!, episodeEnd: item.episodeEnd }, 1)
    this.cur = { ...item, position: startAt, duration: null, paused: false, watchedMarked: false, finished: false, introSkipped: false, introOffered: false, nearEnd: false, hasNext, chapterIntro: null, audioIntro: null, creditsAt: null, endedByCredits: false }
    this.introMarkStart = null
    this.introCanSkip = false
    this.tracks = []
    this.tracksAppliedAt = Number.MAX_SAFE_INTEGER // ignore track changes until ours are applied
    mpv.set('force-media-title', `${item.title} — ${item.subtitle}`)
    mpv.set('pause', false)
    // "all": mpv raises its window when this file loads; "open": only when the window is created
    // (auto-play of the next episode must not steal the focus from another app).
    mpv.set('focus-on', opts.focus ? 'all' : 'open')
    await mpv.command('loadfile', item.path, 'replace', -1, `start=${Math.max(0, Math.floor(startAt))}`)
    if (opts.focus) this.emit('focus')
    this.library.touchPlayed(item.target)
    this.emitState()
    if (prev && prev.path !== item.path) this.release(prev)
  }

  private release(c: Current): void {
    const released: ReleasedFile = {
      target: c.target,
      showKey: c.showKey,
      path: c.path,
      label: c.showKey ? `${c.title} ${c.subtitle.split(' — ')[0]}` : c.title,
      watched: c.watchedMarked
    }
    this.emit('released', released)
  }

  // -------------------------------------------------------------------------
  // mpv events
  // -------------------------------------------------------------------------

  private onEvent(e: MpvEvent): void {
    const c = this.cur
    if (e.event === 'file-loaded') {
      void this.applyTracks() // the controls show the title for a moment
      void this.readChapters()
      return
    }
    if (e.event === 'end-file' && e.reason === 'error') {
      this.mpv?.osd('Impossible de lire ce fichier.', 4000)
      return
    }
    if (e.event === 'client-message' && Array.isArray(e.args) && e.args[0] === 'myflix') {
      this.onKey(String(e.args[1]))
      return
    }
    if (e.event === 'property-change' && e.name === 'fullscreen' && typeof e.data === 'boolean') {
      this.mpvWindow.setFullscreen(e.data)
      return
    }
    if (e.event !== 'property-change' || !c) return
    switch (e.name) {
      case 'time-pos':
        if (typeof e.data === 'number') this.onTime(e.data)
        break
      case 'duration':
        if (typeof e.data === 'number') c.duration = e.data
        break
      case 'pause':
        c.paused = !!e.data
        this.emitState()
        break
      case 'eof-reached':
        if (e.data === true) this.onEnd()
        else if (this.countdown !== null) this.cancelCountdown() // user seeked back during the countdown
        break
      case 'aid':
      case 'sid':
        this.onTrackChanged(e.name, e.data)
        break
    }
  }

  private onTime(pos: number): void {
    const c = this.cur!
    c.position = pos
    if (!c.watchedMarked && c.duration && pos >= c.duration * WATCHED_RATIO) {
      c.watchedMarked = true
      this.library.markFinished(c.target, c.duration)
    }
    this.checkIntro(pos)
    this.checkCredits(pos)
    this.checkNearEnd(pos)
    if (Date.now() - this.lastSave >= SAVE_EVERY_MS) this.saveNow()
  }

  /**
   * When the end credits start, the episode counts as finished: "Épisode suivant"
   * (and its countdown) shows over the credits, which keep playing. Going back
   * before them undoes it.
   */
  private checkCredits(pos: number): void {
    const c = this.cur!
    const step = creditsStep(c, pos)
    if (step === 'end') {
      c.endedByCredits = true
      this.onEnd()
    } else if (step === 'undo') {
      c.endedByCredits = false
      c.finished = false
      this.cancelCountdown()
      this.pendingNext = null
      this.askingStillThere = false
      this.emitState()
    }
  }

  /** Shows the "Épisode suivant" button during the last seconds of an episode. */
  private checkNearEnd(pos: number): void {
    const c = this.cur!
    const near = !!c.showKey && !c.finished && !!c.duration && c.duration > 300 && c.duration - pos <= NEAR_END_SECONDS
    if (near === c.nearEnd) return
    c.nearEnd = near
    if (near && c.upNext === undefined) {
      c.upNext = this.library.adjacentEpisode(c.showKey!, { season: c.season!, episode: c.episode!, episodeEnd: c.episodeEnd }, 1) ?? null
    }
    this.pushUi()
  }

  // -------------------------------------------------------------------------
  // Intro ("Passer le générique")
  // -------------------------------------------------------------------------

  private prefsCache: { key: string; at: number; prefs: ShowPrefs } | null = null

  /** Show prefs of the current episode, cached briefly (time-pos fires many times per second). */
  private showPrefs(): ShowPrefs {
    const key = this.cur?.showKey
    if (!key) return {}
    const now = Date.now()
    if (this.prefsCache?.key !== key || now - this.prefsCache.at > 1000) {
      this.prefsCache = { key, at: now, prefs: this.library.getShowPrefs(key) }
    }
    return this.prefsCache.prefs
  }

  private introMarkers(): IntroMarkers | undefined {
    return this.showPrefs().intro
  }

  /** Looks for an opening chapter in the file that just loaded. */
  private async readChapters(): Promise<void> {
    const c = this.cur
    const mpv = this.mpv
    if (!c || !mpv) return
    try {
      const chapters = await mpv.get<Chapter[]>('chapter-list')
      const duration = (await mpv.get<number>('duration')) ?? c.duration
      if (this.cur !== c) return // another file meanwhile
      const total = typeof duration === 'number' ? duration : null
      c.chapterIntro = introFromChapters(chapters, total)
      c.creditsAt = creditsFromChapters(chapters, total)
      this.emitState()
      if (!c.chapterIntro) this.findAudioIntro(c)
      if (c.creditsAt === null) this.findAudioCredits(c)
    } catch {
      /* file closed meanwhile */
    }
  }

  /**
   * No intro chapter: compare the sound with the episodes before and after
   * (in the background, once per file; the result is remembered).
   */
  private findAudioIntro(c: Current): void {
    const finder = this.introFinder
    if (!finder || !c.showKey || c.season === null || c.episode === null) return
    const showKey = c.showKey
    const pathOf = (e: EpisodeItem | null): string | null => e?.files.find((f) => f.present)?.path ?? null
    const from = { season: c.season, episode: c.episode, episodeEnd: c.episodeEnd }
    const nextEp = this.library.adjacentEpisode(showKey, from, 1)
    const next = pathOf(nextEp)
    const prev = pathOf(this.library.adjacentEpisode(showKey, from, -1))
    // then the next episode, so its button is ready as soon as it starts
    const anticipate = (): void => {
      if (!next || !nextEp || finder.lookup(next) !== undefined) return
      const after = pathOf(this.library.adjacentEpisode(showKey, { season: nextEp.season, episode: nextEp.episode, episodeEnd: nextEp.episodeEnd }, 1))
      finder.analyze(next, [c.path, ...(after ? [after] : [])]).catch(() => undefined)
    }
    const known = finder.lookup(c.path)
    if (known !== undefined) {
      c.audioIntro = known
      this.emitState()
      anticipate()
      return
    }
    const neighbours = [next, prev].filter((p): p is string => !!p)
    if (neighbours.length === 0) return
    finder
      .analyze(c.path, neighbours)
      .then((seg) => {
        if (this.cur === c && seg) {
          c.audioIntro = seg
          this.emitState()
        }
        anticipate()
      })
      .catch(() => undefined) // no sound, unreadable file: the show's markers still work
  }

  /** No credits chapter: compare the last minutes with the episodes before and after. */
  private findAudioCredits(c: Current): void {
    const finder = this.introFinder
    if (!finder || !c.showKey || c.season === null || c.episode === null || !c.hasNext) return
    const apply = (fromEnd: number | null): void => {
      if (this.cur !== c || fromEnd === null || !c.duration) return
      c.creditsAt = creditsFromEnd(fromEnd, c.duration)
    }
    const known = finder.lookupCredits(c.path)
    if (known !== undefined) return apply(known)
    const pathOf = (e: EpisodeItem | null): string | null => e?.files.find((f) => f.present)?.path ?? null
    const from = { season: c.season, episode: c.episode, episodeEnd: c.episodeEnd }
    const neighbours = [pathOf(this.library.adjacentEpisode(c.showKey, from, 1)), pathOf(this.library.adjacentEpisode(c.showKey, from, -1))].filter(
      (p): p is string => !!p
    )
    if (neighbours.length === 0) return
    finder
      .analyzeCredits(c.path, neighbours)
      .then(apply)
      .catch(() => undefined) // the button still shows in the last seconds
  }

  /** Intro of the current file: markers set by hand last win, then chapters, sound, older markers. */
  private introWindowNow(): { start: number; end: number } | null {
    const c = this.cur
    const m = this.introMarkers()
    const manual = m ? introWindow(m, c?.duration ?? null) : null
    return chooseIntro({ manual, manualWins: this.showPrefs().introManual === true, chapter: c?.chapterIntro ?? null, audio: c?.audioIntro ?? null })
  }

  /** Intro found automatically for this file, unless markers set by hand win. */
  private autoIntro(c: Current): { start: number; end: number } | null {
    if (this.introMarkers() && this.showPrefs().introManual) return null
    return c.chapterIntro ?? c.audioIntro
  }

  /** Offers (or does) the skip when playback enters the intro. */
  private checkIntro(pos: number): void {
    const c = this.cur!
    const w = this.introMarkStart === null ? this.introWindowNow() : null
    const inside = !!w && !c.introSkipped && isInIntro(pos, w)
    if (inside !== this.introCanSkip) {
      this.introCanSkip = inside
      this.emitState()
    }
    if (!inside || !w) return
    const auto = this.showPrefs().autoSkipIntro === true
    if (auto) {
      this.skipIntroTo(w.end, 'Générique passé')
    } else if (!c.introOffered) {
      c.introOffered = true // the "Passer le générique" button is on screen (myflix_ui.lua)
    }
  }

  private skipIntroTo(end: number, message: string): void {
    const c = this.cur
    if (!c) return
    c.introSkipped = true
    this.introCanSkip = false
    this.mpv?.command('seek', end, 'absolute').catch(() => undefined)
    this.mpv?.osd(message, 1500)
    this.emitState()
  }

  /** "Passer le générique" button in Myflix: skips only when inside the intro. */
  skipIntro(): void {
    const w = this.introWindowNow()
    if (this.cur && w && isInIntro(this.cur.position, w)) this.skipIntroTo(w.end, 'Générique passé')
  }

  /** "i": skip the intro, or mark its start then its end; Shift+i: mark it again. */
  private onIntroKey(remark: boolean): void {
    const c = this.cur
    if (!c) return
    const pos = c.position
    if (this.introMarkStart !== null && c.showKey) {
      // second press: end of the intro
      try {
        this.library.setIntroMarkers(c.showKey, this.introMarkStart, pos, c.duration)
        this.prefsCache = null
        this.mpv?.osd(`Générique repéré de ${formatClock(this.introMarkStart)} à ${formatClock(pos)}\nIl sera proposé sur tous les épisodes de la série`, 4000)
        c.introSkipped = true
        this.introMarkStart = null
      } catch (err) {
        this.mpv?.osd(`${err instanceof Error ? err.message : 'Repère invalide'}\nAppuie sur i à la fin du générique`, 3000)
      }
      this.emitState()
      return
    }
    const w = this.introWindowNow()
    if (w && !remark) {
      if (pos >= Math.max(0, w.start - 5) && pos < w.end) this.skipIntroTo(w.end, 'Générique passé')
      else {
        const how = this.autoIntro(c) ? 'trouvé automatiquement' : 'repéré'
        this.mpv?.osd(`Générique ${how} de ${formatClock(w.start)} à ${formatClock(w.end)}\nMaj + I pour le repérer toi-même`, 3000)
      }
      return
    }
    if (!c.showKey) {
      this.mpv?.osd('Passer le générique marche pour les séries', 2000)
      return
    }
    this.introMarkStart = pos
    this.mpv?.osd(`Début du générique posé à ${formatClock(pos)}\nAppuie sur i quand il se termine`, 4000)
    this.emitState()
  }

  private saveNow(): void {
    const c = this.cur
    if (!c || c.finished || this.closing) return
    this.lastSave = Date.now()
    if (c.watchedMarked) return // already "vu": position stays at 0
    this.library.recordProgress(c.target, c.position, c.duration)
    this.emitState()
  }

  private async applyTracks(): Promise<void> {
    const mpv = this.mpv
    const c = this.cur
    if (!mpv || !c) return
    try {
      this.tracks = (await mpv.get<Track[]>('track-list')) ?? []
      const prefs = c.showKey ? (this.library.getShow(c.showKey)?.prefs ?? {}) : {}
      const choice = chooseTracks(this.tracks, this.getSettings(), { audioLang: prefs.audioLang, subLang: prefs.subLang })
      if (choice.aid !== null) mpv.set('aid', choice.aid)
      mpv.set('sid', choice.sid)
    } catch {
      /* file closed meanwhile */
    }
    this.tracksAppliedAt = Date.now()
  }

  /** A track change long after ours were applied comes from the user: remember it for the show. */
  private onTrackChanged(name: 'aid' | 'sid', value: unknown): void {
    const c = this.cur
    if (!c?.showKey || Date.now() - this.tracksAppliedAt < 2000) return
    const type = name === 'aid' ? 'audio' : 'sub'
    const track = typeof value === 'number' ? this.tracks.find((t) => t.type === type && t.id === value) : undefined
    const lang = track ? trackLang(track) : undefined
    if (name === 'aid' && lang) this.library.setTrackPref(c.showKey, { audioLang: lang })
    if (name === 'sid') this.library.setTrackPref(c.showKey, { subLang: value === false || value === 'no' ? 'off' : lang })
  }

  // -------------------------------------------------------------------------
  // End of file, auto-play
  // -------------------------------------------------------------------------

  private onEnd(): void {
    const c = this.cur
    if (!c || c.finished) return
    c.finished = true
    if (!c.watchedMarked) {
      c.watchedMarked = true
      this.library.markFinished(c.target, c.duration)
    }
    const mpv = this.mpv!
    if (c.target.kind === 'movie' || !c.showKey) {
      mpv.osd('Fin du film', 2000)
      setTimeout(() => this.stop(), 2000)
      return
    }
    const next = this.library.adjacentEpisode(c.showKey, { season: c.season!, episode: c.episode!, episodeEnd: c.episodeEnd }, 1)
    if (!next) {
      mpv.osd('C’était le dernier épisode disponible', 2500)
      setTimeout(() => this.stop(), 2500)
      return
    }
    const settings = this.getSettings()
    const autoplay = this.library.getShow(c.showKey)?.prefs.autoplay !== false
    this.pendingNext = next
    if (!autoplay) {
      this.emitState() // "Épisode suivant" card
      return
    }
    if (settings.stillWatchingAfter > 0 && this.streak >= settings.stillWatchingAfter) {
      this.askingStillThere = true
      this.emitState() // "Tu es toujours là ?" card
      return
    }
    this.startCountdown(next, settings.countdownSeconds)
  }

  private startCountdown(next: EpisodeItem, seconds: number): void {
    if (seconds <= 0) {
      void this.playNext(next, true)
      return
    }
    this.countdown = seconds
    this.countdownTotal = seconds
    const tick = (): void => {
      if (this.countdown === null) return
      if (this.countdown <= 0) {
        this.cancelCountdown()
        void this.playNext(next, true)
        return
      }
      this.emitState() // the card shows the countdown
      this.countdown--
    }
    tick()
    this.countdownTimer = setInterval(tick, 1000)
  }

  private cancelCountdown(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer)
    this.countdownTimer = null
    if (this.countdown !== null) {
      this.countdown = null
      this.emitState()
    }
  }

  private async playNext(next: EpisodeItem, auto: boolean): Promise<void> {
    const c = this.cur
    if (!c?.showKey) return
    try {
      const item = this.playableFromEpisode(c.showKey, c.title, next)
      this.streak = auto ? this.streak + 1 : 0
      await this.load(item, item.resumeAt)
    } catch (err) {
      this.mpv?.osd(err instanceof Error ? err.message : 'Lecture impossible', 4000)
    }
  }

  private onKey(cmd: string): void {
    const c = this.cur
    switch (cmd) {
      case 'next': {
        if (!c?.showKey) return
        const next = this.pendingNext ?? this.library.adjacentEpisode(c.showKey, { season: c.season!, episode: c.episode!, episodeEnd: c.episodeEnd }, 1)
        if (next) void this.playNext(next, false)
        else this.mpv?.osd('C’est le dernier épisode disponible', 2000)
        break
      }
      case 'prev': {
        if (!c?.showKey) return
        const prev = this.library.adjacentEpisode(c.showKey, { season: c.season!, episode: c.episode!, episodeEnd: c.episodeEnd }, -1)
        if (prev) {
          this.cancelCountdown()
          try {
            void this.load(this.playableFromEpisode(c.showKey, c.title, prev), 0)
          } catch (err) {
            this.mpv?.osd(err instanceof Error ? err.message : 'Lecture impossible', 3000)
          }
        } else this.mpv?.osd('C’est le premier épisode disponible', 2000)
        break
      }
      case 'esc':
        if (this.countdown !== null) {
          this.cancelCountdown() // the card turns into an "Épisode suivant" button
        } else if (this.askingStillThere) {
          this.stop()
        } else this.mpv?.set('fullscreen', false)
        break
      case 'enter':
        if (this.pendingNext && (this.countdown !== null || this.askingStillThere || c?.finished)) {
          this.cancelCountdown()
          void this.playNext(this.pendingNext, false)
        }
        break
      case 'intro':
        this.onIntroKey(false)
        break
      case 'stop':
        this.stop()
        break
      case 'intro-mark':
        this.onIntroKey(true)
        break
    }
  }

  // -------------------------------------------------------------------------
  // mpv closed (q, window closed, crash)
  // -------------------------------------------------------------------------

  private removeThumbs(): void {
    if (!this.thumbDir) return
    try {
      rmSync(this.thumbDir, { recursive: true, force: true })
    } catch {
      /* the system cleans its temporary folder */
    }
    this.thumbDir = null
  }

  private onExit(): void {
    this.cancelCountdown()
    this.removeThumbs()
    this.stopWatching()
    const c = this.cur
    if (c && !c.finished) this.saveNow()
    this.mpv = null
    this.cur = null
    this.pendingNext = null
    this.askingStillThere = false
    this.introMarkStart = null
    this.introCanSkip = false
    this.emitState()
    if (c) this.release(c)
    const closed: PlayerClosed = {
      showKey: c?.showKey ?? null,
      movieKey: c?.target.kind === 'movie' ? c.target.movieKey : null
    }
    this.emit('closed', closed)
  }
}
