import type { AudioPrint } from './fingerprint'

/** A passage of a file, in seconds. */
export interface Segment {
  start: number
  end: number
}

/** Shortest and longest passage taken for an intro. */
export const MIN_INTRO = 12
export const MAX_INTRO = 240
/** Average share of differing bits under which two passages are the same sound. */
const MATCH_BER = 0.3
/** Smoothing window and largest tolerated gap inside a match, in seconds. */
const SMOOTH_SECONDS = 1.5
const GAP_SECONDS = 1.2
/** Alignments tried, best voted first. */
const CANDIDATES = 6

function popcount(v: number): number {
  v = v - ((v >>> 1) & 0x55555555)
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/** Alignments (frame of a minus frame of b) where many identical frames meet. */
function votedOffsets(a: AudioPrint, b: AudioPrint): number[] {
  const index = new Map<number, number[]>()
  for (let i = 0; i < a.bits.length; i++) {
    const v = a.bits[i]
    if (a.silent[i] || v === 0 || v === 0xffffffff) continue
    const list = index.get(v)
    if (list) {
      if (list.length < 32) list.push(i) // a value seen everywhere says nothing
    } else index.set(v, [i])
  }
  const base = b.bits.length
  const votes = new Uint32Array(a.bits.length + b.bits.length + 1)
  for (let j = 0; j < b.bits.length; j++) {
    if (b.silent[j]) continue
    const list = index.get(b.bits[j])
    if (!list) continue
    for (const i of list) votes[i - j + base]++
  }
  // neighbouring alignments vote together (frames of the two files are not in phase)
  const scored: { off: number; score: number }[] = []
  for (let k = 1; k < votes.length - 1; k++) {
    const score = votes[k - 1] + votes[k] + votes[k + 1]
    if (score >= 3 && votes[k] >= votes[k - 1] && votes[k] >= votes[k + 1] && votes[k] > 0) scored.push({ off: k - base, score })
  }
  scored.sort((x, y) => y.score - x.score)
  return scored.slice(0, CANDIDATES).map((s) => s.off)
}

/** Longest run of matching frames for one alignment, as frame indexes of a. */
function longestRun(a: AudioPrint, b: AudioPrint, off: number): { from: number; to: number } | null {
  const i0 = Math.max(0, off)
  const i1 = Math.min(a.bits.length, b.bits.length + off)
  const len = i1 - i0
  if (len <= 0) return null
  const ber = new Float32Array(len)
  for (let k = 0; k < len; k++) {
    const i = i0 + k
    const j = i - off
    ber[k] = a.silent[i] || b.silent[j] ? 0.5 : popcount((a.bits[i] ^ b.bits[j]) >>> 0) / 32
  }
  const w = Math.max(1, Math.round(SMOOTH_SECONDS / a.hop))
  const gap = Math.round(GAP_SECONDS / a.hop)
  let sum = 0
  let best: { from: number; to: number } | null = null
  let runFrom = -1
  let lastMatch = -1
  for (let k = 0; k < len; k++) {
    sum += ber[k]
    if (k >= w) sum -= ber[k - w]
    const avg = sum / Math.min(k + 1, w)
    // the average covers [k-w+1, k]: centre it
    const c = k - Math.floor(w / 2)
    if (c < 0) continue
    if (avg < MATCH_BER) {
      if (runFrom < 0 || c - lastMatch > gap) runFrom = c
      lastMatch = c
      if (!best || lastMatch - runFrom > best.to - best.from) best = { from: runFrom, to: lastMatch }
    }
  }
  return best ? { from: best.from + i0, to: best.to + i0 } : null
}

/**
 * The intro two episodes share: the longest passage of the same sound, between
 * MIN_INTRO and MAX_INTRO seconds (or the given limits), in each of the two files. null: none.
 */
export function commonIntro(a: AudioPrint, b: AudioPrint, limits: { min?: number; max?: number } = {}): { a: Segment; b: Segment } | null {
  let best: { from: number; to: number; off: number } | null = null
  for (const off of votedOffsets(a, b)) {
    const run = longestRun(a, b, off)
    if (run && (!best || run.to - run.from > best.to - best.from)) best = { ...run, off }
  }
  if (!best) return null
  const seconds = (best.to - best.from + 1) * a.hop
  if (seconds < (limits.min ?? MIN_INTRO) || seconds > (limits.max ?? MAX_INTRO)) return null
  const round = (v: number): number => Math.round(v * 10) / 10
  return {
    a: { start: round(best.from * a.hop), end: round((best.to + 1) * a.hop) },
    b: { start: round((best.from - best.off) * b.hop), end: round((best.to + 1 - best.off) * b.hop) }
  }
}

/** Longest end credits taken, and how close to the end they must run. */
export const MAX_CREDITS = 290
const CREDITS_REACH_END = 30

/**
 * End credits two episodes share, from the last minutes of each: the common
 * passage must run until (almost) the end, so that the end of a story is never
 * taken for credits. Result: seconds before the end of `a` where they start.
 */
export function commonCredits(a: AudioPrint, b: AudioPrint): { aFromEnd: number; bFromEnd: number } | null {
  const found = commonIntro(a, b, { min: MIN_INTRO, max: MAX_CREDITS })
  if (!found) return null
  if (a.seconds - found.a.end > CREDITS_REACH_END || b.seconds - found.b.end > CREDITS_REACH_END) return null
  const round = (v: number): number => Math.round(v * 10) / 10
  return { aFromEnd: round(a.seconds - found.a.start), bFromEnd: round(b.seconds - found.b.start) }
}
