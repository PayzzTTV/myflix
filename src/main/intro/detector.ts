import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DB } from '../db'
import { fingerprint, SAMPLE_RATE, type AudioPrint } from './fingerprint'
import { commonIntro, type Segment } from './match'

/** Bump when the method changes: older results are then redone. */
export const INTRO_ALGO = 1
/** Only the start of an episode is listened to. */
const ANALYSE_SECONDS = 600
const DECODE_TIMEOUT_MS = 120_000
/** Fingerprints kept in memory (an episode is compared with the one before and after). */
const KEEP_PRINTS = 6

export interface IntroFinder {
  /** Intro found earlier for this file; null: none found; undefined: not analysed yet. */
  lookup(path: string): Segment | null | undefined
  /** Compares the file with neighbouring episodes and remembers the result. */
  analyze(path: string, neighbours: string[]): Promise<Segment | null>
}

/**
 * Finds intros by comparing the sound of neighbouring episodes of a show.
 * The audio is decoded by mpv in the background (no window, low priority,
 * only the first minutes) into a temporary file that is deleted right away.
 * The video files are only read, never modified.
 */
export class IntroDetector implements IntroFinder {
  private prints = new Map<string, Promise<AudioPrint>>()
  private running = new Map<string, Promise<Segment | null>>()
  private queue: Promise<unknown> = Promise.resolve()
  private seq = 0

  constructor(
    private readonly db: DB,
    private readonly mpvPath: () => string | null,
    private readonly tmp: string = tmpdir()
  ) {}

  lookup(path: string): Segment | null | undefined {
    let size: number
    try {
      size = statSync(path).size
    } catch {
      return undefined
    }
    const row = this.db
      .prepare('SELECT size, intro_start AS start, intro_end AS "end" FROM intro_detect WHERE path = ? AND algo = ?')
      .get(path, INTRO_ALGO) as { size: number; start: number | null; end: number | null } | undefined
    if (!row || row.size !== size) return undefined
    return row.start === null || row.end === null ? null : { start: row.start, end: row.end }
  }

  analyze(path: string, neighbours: string[]): Promise<Segment | null> {
    const already = this.running.get(path)
    if (already) return already
    // one analysis at a time: it must never slow down the video being watched
    const p = this.queue.then(() => this.run(path, neighbours))
    this.queue = p.catch(() => undefined)
    this.running.set(path, p)
    void p.finally(() => this.running.delete(path)).catch(() => undefined)
    return p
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
    let size: number
    try {
      size = statSync(path).size
    } catch {
      return
    }
    this.db
      .prepare(
        `INSERT INTO intro_detect (path, size, intro_start, intro_end, algo, analyzed_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET size = excluded.size, intro_start = excluded.intro_start,
           intro_end = excluded.intro_end, algo = excluded.algo, analyzed_at = excluded.analyzed_at`
      )
      .run(path, size, seg?.start ?? null, seg?.end ?? null, INTRO_ALGO, Date.now())
  }

  private print(path: string): Promise<AudioPrint> {
    const cached = this.prints.get(path)
    if (cached) {
      this.prints.delete(path) // most recent last
      this.prints.set(path, cached)
      return cached
    }
    const p = this.decode(path).then((pcm) => fingerprint(pcm))
    p.catch(() => this.prints.delete(path))
    this.prints.set(path, p)
    while (this.prints.size > KEEP_PRINTS) this.prints.delete(this.prints.keys().next().value as string)
    return p
  }

  /** First minutes of the sound, mono 16-bit at SAMPLE_RATE. */
  private async decode(path: string): Promise<Int16Array> {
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
            `--end=${ANALYSE_SECONDS}`,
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
