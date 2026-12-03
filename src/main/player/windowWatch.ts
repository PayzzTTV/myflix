import { spawn } from 'node:child_process'

/**
 * Where the mpv window is now (macOS), so that Myflix comes back at that place
 * when the video closes, even if it was moved or resized meanwhile. mpv does not
 * tell its window position: macOS does (CGWindowListCopyWindowInfo, positions
 * only, no permission needed), read by a small osascript that lives as long as
 * the mpv window.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Seconds between two looks at the window (one process, a few ms each time). */
const EVERY = 0.5

/** Prints the frame of the mpv window (points, Electron coordinates) each time it changes; stops with mpv. */
const SCRIPT = `
ObjC.import('CoreGraphics')
ObjC.import('signal')
ObjC.import('unistd')
function run(argv) {
  const pid = Number(argv[0])
  const parent = $.getppid()
  let last = ''
  for (;;) {
    // stops with mpv, or with Myflix
    if ($.kill(pid, 0) !== 0 || $.getppid() !== parent) return
    const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID))) || []
    let best = null
    for (const w of all) {
      const b = w.kCGWindowBounds
      if (w.kCGWindowOwnerPID !== pid || w.kCGWindowLayer !== 0 || !b) continue
      if (!best || b.Width * b.Height > best.Width * best.Height) best = b
    }
    const line = best ? JSON.stringify({ x: best.X, y: best.Y, width: best.Width, height: best.Height }) : 'null'
    if (line !== last) console.log(line)
    last = line
    delay(${EVERY})
  }
}
`

/** Starts watching the window of process `pid`; returns a function that stops it. */
export function watchMpvWindow(pid: number, onFrame: (f: Rect | null) => void): () => void {
  const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, String(pid)], { stdio: ['ignore', 'ignore', 'pipe'] })
  child.on('error', () => undefined) // no osascript: Myflix keeps its own place, as before
  let buf = ''
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const f = parseFrame(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
      if (f !== undefined) onFrame(f)
    }
  })
  return () => {
    if (child.exitCode === null && !child.killed) child.kill()
  }
}

/** A line of the script; undefined: not one of its lines. */
export function parseFrame(line: string): Rect | null | undefined {
  let v: unknown
  try {
    v = JSON.parse(line.trim())
  } catch {
    return undefined
  }
  if (v === null) return null
  const r = v as Partial<Rect>
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  if (!v || typeof v !== 'object' || !ok(r.x) || !ok(r.y) || !ok(r.width) || !ok(r.height) || r.width <= 0 || r.height <= 0) return undefined
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
}

/** Frames seen within this time before going fullscreen may be the animation: not kept. */
const FULLSCREEN_ANIMATION_MS = 1500

/**
 * Last place of the mpv window as an ordinary window, and whether it is
 * fullscreen. A frame seen while fullscreen (or just before: the animation)
 * is not a place to come back to.
 */
export class MpvWindowTracker {
  fullscreen: boolean | null = null
  private frames: { f: Rect; at: number }[] = []

  frame(f: Rect | null, now = Date.now()): void {
    if (!f || this.fullscreen) return // hidden (minimised, other Space) or fullscreen
    this.frames.push({ f, at: now })
    if (this.frames.length > 8) this.frames.shift()
  }

  setFullscreen(v: boolean, now = Date.now()): void {
    if (v && !this.fullscreen) this.frames = this.frames.filter((x) => now - x.at > FULLSCREEN_ANIMATION_MS)
    this.fullscreen = v
  }

  get windowed(): Rect | null {
    return this.frames.length ? this.frames[this.frames.length - 1].f : null
  }
}

export interface WindowRestore {
  fullscreen: boolean
  /** null: keep the bounds Myflix has */
  bounds: Rect | null
}

/** How Myflix comes back after the video: where the mpv window last was. null: as it was. */
export function restorePlan(mpv: { fullscreen: boolean | null; windowed: Rect | null }, myflixFullscreen: boolean): WindowRestore | null {
  const fullscreen = mpv.fullscreen ?? myflixFullscreen
  const bounds = mpv.windowed
  if (fullscreen === myflixFullscreen && !bounds) return null
  return { fullscreen, bounds }
}
