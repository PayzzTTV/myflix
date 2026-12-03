import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { IntroDetector } from '../src/main/intro/detector'

/** mpv installed on this machine (the end-to-end check needs it). */
function mpvPath(): string | null {
  for (const p of ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv']) if (existsSync(p)) return p
  try {
    return execFileSync('which', ['mpv']).toString().trim() || null
  } catch {
    return null
  }
}
const MPV = mpvPath()
const RATE = 22050

function music(seed: number, seconds: number): Float64Array {
  let s = seed >>> 0
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const out = new Float64Array(Math.round(seconds * RATE))
  let f = 440
  for (let i = 0; i < out.length; i++) {
    if (i % Math.round(RATE / 4) === 0) f = 220 * 2 ** (rnd() * 3)
    const t = i / RATE
    out[i] = 0.5 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) + 0.05 * (rnd() - 0.5)
  }
  return out
}

/** Stereo 16-bit WAV file made of the given parts. */
function wav(path: string, ...parts: Float64Array[]): void {
  const len = parts.reduce((n, p) => n + p.length, 0)
  const data = Buffer.alloc(len * 4)
  let k = 0
  for (const p of parts) for (const v of p) {
    const x = Math.max(-32767, Math.min(32767, Math.round(v * 12000)))
    data.writeInt16LE(x, k)
    data.writeInt16LE(x, k + 2)
    k += 4
  }
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(2, 22)
  h.writeUInt32LE(RATE, 24)
  h.writeUInt32LE(RATE * 4, 28)
  h.writeUInt16LE(4, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  writeFileSync(path, Buffer.concat([h, data]))
}

describe.skipIf(!MPV)('intro detection with mpv (end to end)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'myflix-intro-test-'))
  const tmp = mkdtempSync(join(tmpdir(), 'myflix-intro-tmp-'))
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(tmp, { recursive: true, force: true })
  })

  it('finds the end credits from the last minutes and remembers them', async () => {
    const credits = music(77, 40)
    const e1 = join(dir, 'Show.S02E01.wav')
    const e2 = join(dir, 'Show.S02E02.wav')
    wav(e1, music(31, 400), credits)
    wav(e2, music(32, 330), credits)
    const db = openDatabase(':memory:')
    const finder = new IntroDetector(db, () => MPV, tmp)
    expect(finder.lookupCredits(e1)).toBeUndefined()
    const fromEnd = await finder.analyzeCredits(e1, [e2])
    expect(fromEnd).not.toBeNull()
    expect(Math.abs(fromEnd! - 40)).toBeLessThan(1.5)
    expect(finder.lookupCredits(e1)).toBe(fromEnd)
    expect(Math.abs(finder.lookupCredits(e2)! - 40)).toBeLessThan(1.5)
    expect(readdirSync(tmp)).toEqual([])
  }, 60_000)

  it('finds the intro of both episodes, remembers it and leaves no temporary file', async () => {
    const intro = music(42, 22)
    const e1 = join(dir, 'Show.S01E01.wav')
    const e2 = join(dir, 'Show.S01E02.wav')
    wav(e1, music(1, 31.4), intro, music(2, 40))
    wav(e2, music(3, 58.9), intro, music(4, 30))
    const db = openDatabase(':memory:')
    const finder = new IntroDetector(db, () => MPV, tmp)
    expect(finder.lookup(e1)).toBeUndefined()
    const seg = await finder.analyze(e1, [e2])
    expect(seg).not.toBeNull()
    expect(Math.abs(seg!.start - 31.4)).toBeLessThan(1.2)
    expect(Math.abs(seg!.end - 53.4)).toBeLessThan(1.2)
    // remembered for this episode, and for the neighbour it was compared with
    expect(finder.lookup(e1)).toEqual(seg)
    const other = finder.lookup(e2)
    expect(other && Math.abs(other.start - 58.9)).toBeLessThan(1.2)
    expect(readdirSync(tmp)).toEqual([])
  }, 60_000)

  it('remembers "no intro" and redoes nothing', async () => {
    const a = join(dir, 'Other.S01E01.wav')
    const b = join(dir, 'Other.S01E02.wav')
    wav(a, music(20, 60))
    wav(b, music(21, 60))
    const db = openDatabase(':memory:')
    const finder = new IntroDetector(db, () => MPV, tmp)
    expect(await finder.analyze(a, [b])).toBeNull()
    expect(finder.lookup(a)).toBeNull()
  }, 60_000)

  it('gives up quietly on a file mpv cannot read', async () => {
    const bad = join(dir, 'Broken.S01E01.mkv')
    writeFileSync(bad, 'not a video')
    const db = openDatabase(':memory:')
    const finder = new IntroDetector(db, () => MPV, tmp)
    await expect(finder.analyze(bad, [join(dir, 'Show.S01E02.wav')])).rejects.toThrow()
    expect(finder.lookup(bad)).toBeUndefined()
    expect(readdirSync(tmp)).toEqual([])
  }, 60_000)
})
