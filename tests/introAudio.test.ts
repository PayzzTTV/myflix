import { describe, expect, it } from 'vitest'
import { fingerprint, SAMPLE_RATE } from '../src/main/intro/fingerprint'
import { commonCredits, commonIntro } from '../src/main/intro/match'

/** Seeded "music": a new random note every 0.25 s, with harmonics and a little noise. */
function music(seed: number, seconds: number, gain = 1): Float64Array {
  let s = seed >>> 0
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const out = new Float64Array(Math.round(seconds * SAMPLE_RATE))
  let f = 440
  for (let i = 0; i < out.length; i++) {
    if (i % Math.round(SAMPLE_RATE / 4) === 0) f = 220 * 2 ** (rnd() * 3)
    const t = i / SAMPLE_RATE
    out[i] = gain * (0.5 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) + 0.12 * Math.sin(6 * Math.PI * f * t) + 0.05 * (rnd() - 0.5))
  }
  return out
}

function pcm(...parts: Float64Array[]): Int16Array {
  const len = parts.reduce((n, p) => n + p.length, 0)
  const out = new Int16Array(len)
  let k = 0
  for (const p of parts) for (const v of p) out[k++] = Math.max(-32767, Math.min(32767, Math.round(v * 12000)))
  return out
}

const silence = (seconds: number): Float64Array => new Float64Array(Math.round(seconds * SAMPLE_RATE))

describe('intro found by comparing the sound of two episodes', () => {
  const intro = music(42, 25)

  it('finds the shared intro, wherever it starts in each episode', async () => {
    const a = await fingerprint(pcm(music(1, 40.31), intro, music(2, 60)))
    const b = await fingerprint(pcm(music(3, 73.77), intro, music(4, 50)))
    const found = commonIntro(a, b)
    expect(found).not.toBeNull()
    expect(Math.abs(found!.a.start - 40.31)).toBeLessThan(1.2)
    expect(Math.abs(found!.a.end - 65.31)).toBeLessThan(1.2)
    expect(Math.abs(found!.b.start - 73.77)).toBeLessThan(1.2)
    expect(Math.abs(found!.b.end - 98.77)).toBeLessThan(1.2)
  })

  it('is not fooled by a quieter copy', async () => {
    const a = await fingerprint(pcm(music(5, 12), intro, music(6, 30)))
    const b = await fingerprint(pcm(music(7, 30), music(42, 25, 0.4), music(8, 30)))
    const found = commonIntro(a, b)
    expect(found && Math.abs(found.a.start - 12)).toBeLessThan(1.2)
  })

  it('finds nothing when the episodes share no passage', async () => {
    const a = await fingerprint(pcm(music(10, 90)))
    const b = await fingerprint(pcm(music(11, 90)))
    expect(commonIntro(a, b)).toBeNull()
  })

  it('does not take shared silence for an intro', async () => {
    const a = await fingerprint(pcm(music(12, 20), silence(30), music(13, 20)))
    const b = await fingerprint(pcm(music(14, 35), silence(30), music(15, 20)))
    expect(commonIntro(a, b)).toBeNull()
  })

  it('ignores a passage too short to be an intro', async () => {
    const jingle = music(99, 5)
    const a = await fingerprint(pcm(music(16, 20), jingle, music(17, 20)))
    const b = await fingerprint(pcm(music(18, 33), jingle, music(19, 20)))
    expect(commonIntro(a, b)).toBeNull()
  })
})

describe('end credits found by comparing the last minutes of two episodes', () => {
  const credits = music(77, 45)

  it('finds the shared credits running to the end', async () => {
    const a = await fingerprint(pcm(music(20, 200), credits))
    const b = await fingerprint(pcm(music(21, 170), credits, silence(4)))
    const found = commonCredits(a, b)
    expect(found).not.toBeNull()
    expect(Math.abs(found!.aFromEnd - 45)).toBeLessThan(1.5)
    expect(Math.abs(found!.bFromEnd - 49)).toBeLessThan(1.5)
  })

  it('does not take a shared passage far from the end for credits', async () => {
    const a = await fingerprint(pcm(music(22, 60), credits, music(23, 120)))
    const b = await fingerprint(pcm(music(24, 80), credits, music(25, 110)))
    expect(commonIntro(a, b)).not.toBeNull()
    expect(commonCredits(a, b)).toBeNull()
  })

  it('finds nothing when the endings differ', async () => {
    const a = await fingerprint(pcm(music(26, 150)))
    const b = await fingerprint(pcm(music(27, 150)))
    expect(commonCredits(a, b)).toBeNull()
  })
})
