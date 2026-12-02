import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings, EpisodeItem, PlayerClosed, PlayerState, PlayTarget } from '@shared/types'
import type { LibraryService } from '../library/service'
import { RESUME_MIN_SECONDS } from '../library/progress'
import { findMpv, MpvProcess, type MpvEvent } from './mpv'
import { chooseTracks, trackLang, type Track } from './tracks'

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
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Drives a single mpv window: loads files, resumes, saves the position,
 * chains episodes (same window, no restart) and handles Myflix shortcuts.
 * Emits 'state' (PlayerState) and 'closed' (PlayerClosed).
 */
export class PlayerController extends EventEmitter {
  private mpv: MpvProcess | null = null
  private starting: Promise<MpvProcess> | null = null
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

  constructor(
    private readonly library: LibraryService,
    private readonly getSettings: () => AppSettings,
    private readonly inputConfPath: string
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
      countdown: this.countdown
    }
  }

  private emitState(): void {
    this.emit('state', this.state)
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  async play(target: PlayTarget, opts: { fromStart?: boolean } = {}): Promise<void> {
    const item = this.resolve(target)
    this.streak = 0
    await this.load(item, opts.fromStart ? 0 : item.resumeAt)
  }

  stop(): void {
    this.mpv?.quit()
  }

  /** Dev/test helper: raw access to the running mpv. */
  get debugMpv(): MpvProcess | null {
    return this.mpv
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
    const path = findMpv()
    if (!path) throw new MpvMissingError()
    const args = [
      '--no-config',
      '--idle=yes',
      '--force-window=yes',
      '--keep-open=yes',
      '--hwdec=auto-safe',
      '--ytdl=no',
      `--input-conf=${this.inputConfPath}`,
      '--sub-auto=fuzzy',
      '--sub-file-paths=Subs:subs:Sous-titres:sous-titres:Subtitles:subtitles',
      '--osd-font-size=40',
      '--autofit-larger=90%x90%',
      '--save-position-on-quit=no',
      '--resume-playback=no',
      // dev only: e.g. "--vo=null --ao=null --force-window=no" for headless tests
      ...(process.env.MYFLIX_MPV_EXTRA_ARGS && !process.env.MYFLIX_PACKAGED ? process.env.MYFLIX_MPV_EXTRA_ARGS.split(' ') : [])
    ]
    this.starting = MpvProcess.start(path, args, join(tmpdir(), `myflix-mpv-${process.pid}.sock`))
    try {
      const mpv = await this.starting
      this.mpv = mpv
      mpv.on('event', (e: MpvEvent) => this.onEvent(e))
      mpv.on('exit', () => this.onExit())
      for (const p of ['time-pos', 'duration', 'pause', 'eof-reached', 'aid', 'sid']) mpv.observe(p)
      return mpv
    } finally {
      this.starting = null
    }
  }

  private async load(item: Playable, startAt: number): Promise<void> {
    this.cancelCountdown()
    this.pendingNext = null
    this.askingStillThere = false
    if (this.cur && !this.cur.finished) this.saveNow()
    const mpv = await this.ensureMpv()
    this.cur = { ...item, position: startAt, duration: null, paused: false, watchedMarked: false, finished: false }
    this.tracks = []
    this.tracksAppliedAt = Number.MAX_SAFE_INTEGER // ignore track changes until ours are applied
    mpv.set('force-media-title', `${item.title} — ${item.subtitle}`)
    mpv.set('pause', false)
    await mpv.command('loadfile', item.path, 'replace', -1, `start=${Math.max(0, Math.floor(startAt))}`)
    this.library.touchPlayed(item.target)
    this.emitState()
  }

  // -------------------------------------------------------------------------
  // mpv events
  // -------------------------------------------------------------------------

  private onEvent(e: MpvEvent): void {
    const c = this.cur
    if (e.event === 'file-loaded') {
      void this.applyTracks()
      if (c) this.mpv?.osd(`${c.title}\n${c.subtitle}`, 2500)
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
    if (Date.now() - this.lastSave >= SAVE_EVERY_MS) this.saveNow()
  }

  private saveNow(): void {
    const c = this.cur
    if (!c || c.finished) return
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
      mpv.osd('Lecture auto désactivée pour cette série\nEntrée ou n : épisode suivant · q : quitter', 6000)
      return
    }
    if (settings.stillWatchingAfter > 0 && this.streak >= settings.stillWatchingAfter) {
      this.askingStillThere = true
      mpv.osd('Tu es toujours là ?\nEntrée : continuer · q : arrêter', 3_600_000)
      return
    }
    this.startCountdown(next, settings.countdownSeconds)
  }

  private label(e: EpisodeItem): string {
    return `S${pad(e.season)} · E${pad(e.episode)}${e.title ? ` — ${e.title}` : ''}`
  }

  private startCountdown(next: EpisodeItem, seconds: number): void {
    if (seconds <= 0) {
      void this.playNext(next, true)
      return
    }
    this.countdown = seconds
    const tick = (): void => {
      if (this.countdown === null) return
      if (this.countdown <= 0) {
        this.cancelCountdown()
        void this.playNext(next, true)
        return
      }
      this.mpv?.osd(`Épisode suivant dans ${this.countdown} s — ${this.label(next)}\nÉchap : annuler · Entrée : lancer maintenant`, 1200)
      this.emitState()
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
          this.cancelCountdown()
          this.mpv?.osd('Lecture automatique annulée — n : épisode suivant · q : quitter', 4000)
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
        this.mpv?.osd('Passer le générique : arrive au jalon 4', 2000)
        break
    }
  }

  // -------------------------------------------------------------------------
  // mpv closed (q, window closed, crash)
  // -------------------------------------------------------------------------

  private onExit(): void {
    this.cancelCountdown()
    const c = this.cur
    if (c && !c.finished) this.saveNow()
    this.mpv = null
    this.cur = null
    this.pendingNext = null
    this.askingStillThere = false
    this.emitState()
    const closed: PlayerClosed = {
      showKey: c?.showKey ?? null,
      movieKey: c?.target.kind === 'movie' ? c.target.movieKey : null
    }
    this.emit('closed', closed)
  }
}
