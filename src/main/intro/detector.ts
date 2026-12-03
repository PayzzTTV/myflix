import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DB } from '../db'
import { fingerprint, SAMPLE_RATE, type AudioPrint } from './fingerprint'
import { commonCredits, commonIntro, type Segment } from './match'

/** Bump when the method changes: older results are then redone. */
export const INTRO_ALGO = 1
/** Only the start of an episode is listened to (for the intro)… */
const ANALYSE_SECONDS = 600
/** …and its last minutes (for the end credits). */
const CREDITS_SECONDS = 300
const DECODE_TIMEOUT_MS = 120_000
function sizeOf(path: string): number | null {
  try {
    return statSync(path).size
  } catch {
    return null
  }
}

/** Fingerprints kept in memory (an episode is compared with the one before and after). */
const KEEP_PRINTS = 8

export interface IntroFinder {
  /** Intro found earlier for this file; null: none found; undefined: not analysed yet. */
  lookup(path: string): Segment | null | undefined
  /** Compares the file with neighbouring episodes and remembers the result. */
  analyze(path: string, neighbours: string[]): Promise<Segment | null>
  /** End credits: seconds before the end where they start; null: none; undefined: not analysed. */
  lookupCredits(path: string): number | null | undefined
  analyzeCredits(path: string, neighbours: string[]): Promise<number | null>
}

type Part = 'start' | 'end'

/**
 * Finds intros by comparing the sound of neighbouring episodes of a show.
 * The audio is decoded by mpv in the background (no window, low priority,
 * only the first minutes) into a temporary file that is deleted right away.
 * The video files are only read, never modified.
 */
export class IntroDetector implements IntroFinder {
  private prints = new Map<string, Promise<AudioPrint>>()
  private running = new Map<string, Promise<unknown>>()
  private queue: Promise<unknown> = Promise.resolve()
  private seq = 0

  constructor(
    private readonly db: DB,
    private readonly mpvPath: () => string | null,
    private readonly tmp: string = tmpdir()
  ) {}

  lookup(path: string): Segment | null | undefined {
    const size = sizeOf(path)
    if (size === null) return undefined
    const row = this.db
      .prepare('SELECT size, intro_start AS start, intro_end AS "end" FROM intro_detect WHERE path = ? AND algo = ?')
      .get(path, INTRO_ALGO) as { size: number; start: number | null; end: number | null } | undefined
    if (!row || row.size !== size) return undefined
    return row.start === null || row.end === null ? null : { start: row.start, end: row.end }
  }

  analyze(path: string, neighbours: string[]): Promise<Segment | null> {
    return this.enqueue(`intro:${path}`, () => this.run(path, neighbours)) as Promise<Segment | null>
  }

  lookupCredits(path: string): number | null | undefined {
    const size = sizeOf(path)
    if (size === null) return undefined
    const row = this.db
      .prepare('SELECT size, from_end AS fromEnd FROM credits_detect WHERE path = ? AND algo = ?')
      .get(path, INTRO_ALGO) as { size: number; fromEnd: number | null } | undefined
    if (!row || row.size !== size) return undefined
    return row.fromEnd
  }

  analyzeCredits(path: string, neighbours: string[]): Promise<number | null> {
    return this.enqueue(`credits:${path}`, () => this.runCredits(path, neighbours)) as Promise<number | null>
  }

  /** One analysis at a time: it must never slow down the video being watched. */
  private enqueue(key: string, job: () => Promise<unknown>): Promise<unknown> {
    const already = this.running.get(key)
    if (already) return already
    const p = this.queue.then(job)
    this.queue = p.catch(() => undefined)
    this.running.set(key, p)
    void p.finally(() => this.running.delete(key)).catch(() => undefined)
    return p
  }

  private async runCredits(path: string, neighbours: string[]): Promise<number | null> {
    const known = this.lookupCredits(path)
    if (known !== undefined) return known
    const a = await this.print(path, 'end')
    let best: { fromEnd: number; other: string; otherFromEnd: number } | null = null
    let compared = 0
    for (const other of neighbours) {
      if (other === path) continue
      let b: AudioPrint
      try {
        b = await this.print(other, 'end')
      } catch {
        continue
      }
      compared++
      const found = commonCredits(a, b)
      if (found && (!best || found.aFromEnd > best.fromEnd)) best = { fromEnd: found.aFromEnd, other, otherFromEnd: found.bFromEnd }
    }
    if (compared === 0) return null
    this.saveCredits(path, best?.fromEnd ?? null)
    if (best && this.lookupCredits(best.other) === undefined) this.saveCredits(best.other, best.otherFromEnd)
    return best?.fromEnd ?? null
  }

  private saveCredits(path: string, fromEnd: number | null): void {
    const size = sizeOf(path)
    if (size === null) return
    this.db
      .prepare(
        `INSERT INTO credits_detect (path, size, from_end, algo, analyzed_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET size = excluded.size, from_end = excluded.from_end,
           algo = excluded.algo, analyzed_at = excluded.analyzed_at`
      )
      .run(path, size, fromEnd, INTRO_ALGO, Date.now())
  }

  private async run(path: string, neighbours: string[]): Promise<Segment | null> {
    const known = this.lookup(path)
    if (known !== undefined) return known
    const a = await this.print(path)
    let best: { seg: Segment; other: string; otherSeg: Segment } | null = null
    let compared = 0
    for (const other of neighbours) {
      if (other === path) continue
      let b: AudioPrint
      try {
        b = await this.print(other)
      } catch {
        continue // unreadable neighbour: try the other one
      }
      compared++
      const found = commonIntro(a, b)
      if (found && (!best || found.a.end - found.a.start > best.seg.end - best.seg.start)) {
        best = { seg: found.a, other, otherSeg: found.b }
      }
    }
    if (compared === 0) return null // nothing to compare with yet: try again another time
    this.save(path, best?.seg ?? null)
    if (best && this.lookup(best.other) === undefined) this.save(best.other, best.otherSeg)
    return best?.seg ?? null
  }

  private save(path: string, seg: Segment | null): void {
    const size = sizeOf(path)
    if (size === null) return
    this.db
      .prepare(
        `INSERT INTO intro_detect (path, size, intro_start, intro_end, algo, analyzed_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET size = excluded.size, intro_start = excluded.intro_start,
           intro_end = excluded.intro_end, algo = excluded.algo, analyzed_at = excluded.analyzed_at`
      )
      .run(path, size, seg?.start ?? null, seg?.end ?? null, INTRO_ALGO, Date.now())
  }

  private print(path: string, part: Part = 'start'): Promise<AudioPrint> {
    const key = `${part}:${path}`
    const cached = this.prints.get(key)
    if (cached) {
      this.prints.delete(key) // most recent last
      this.prints.set(key, cached)
      return cached
    }
    const p = this.decode(path, part).then((pcm) => fingerprint(pcm))
    p.catch(() => this.prints.delete(key))
    this.prints.set(key, p)
    while (this.prints.size > KEEP_PRINTS) this.prints.delete(this.prints.keys().next().value as string)
    return p
  }

  /** First (or last) minutes of the sound, mono 16-bit at SAMPLE_RATE. */
  private async decode(path: string, part: Part): Promise<Int16Array> {
    const mpv = this.mpvPath()
    if (!mpv) throw new Error('mpv introuvable')
    const out = join(this.tmp, `myflix-intro-${process.pid}-${++this.seq}.pcm`)
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          mpv,
          [
            '--no-config',
            '--really-quiet',
            '--idle=no',
            '--force-window=no',
            '--input-terminal=no',
            '--load-scripts=no',
            '--ytdl=no',
            '--vo=null',
            '--vid=no',
            '--sid=no',
            '--ao=pcm',
            `--ao-pcm-file=${out}`,
            '--ao-pcm-waveheader=no',
            '--audio-channels=mono',
            `--audio-samplerate=${SAMPLE_RATE}`,
            '--audio-format=s16',
            ...(part === 'start' ? [`--end=${ANALYSE_SECONDS}`] : [`--start=-${CREDITS_SECONDS}`]),
            '--untimed',
            '--',
            path
          ],
          { stdio: 'ignore', windowsHide: true }
        )
        try {
          if (child.pid) setPriority(child.pid, 15)
        } catch {
          /* not allowed: normal priority */
        }
        const timer = setTimeout(() => child.kill('SIGKILL'), DECODE_TIMEOUT_MS)
        child.on('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
        child.on('exit', (code) => {
          clearTimeout(timer)
          if (code === 0) resolve()
          else reject(new Error(`mpv n’a pas pu lire le son (${code})`))
        })
      })
      const buf = await readFile(out)
      const bytes = buf.byteLength & ~1
      return new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytes))
    } finally {
      await rm(out, { force: true })
    }
  }
}
