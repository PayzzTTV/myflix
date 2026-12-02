import type { IntroMarkers } from '@shared/types'

/** Above this duration gap with the reference episode, markers are applied as percentages. */
const DURATION_TOLERANCE = 0.15
const MIN_INTRO_SECONDS = 3
const MAX_INTRO_SECONDS = 600

export function makeIntroMarkers(start: number, end: number, refDuration: number | null): IntroMarkers {
  const s = Math.round(start * 10) / 10
  const e = Math.round(end * 10) / 10
  if (!(s >= 0) || !(e > s)) throw new Error('La fin du générique doit être après son début.')
  if (e - s < MIN_INTRO_SECONDS) throw new Error('Le générique doit durer au moins 3 secondes.')
  if (e - s > MAX_INTRO_SECONDS) throw new Error('Le générique ne peut pas durer plus de 10 minutes.')
  const ref = refDuration && refDuration > e ? Math.round(refDuration) : null
  return {
    start: s,
    end: e,
    startPct: ref ? s / ref : null,
    endPct: ref ? e / ref : null,
    refDuration: ref
  }
}

/** Intro window for an episode of `duration` seconds. */
export function introWindow(m: IntroMarkers, duration: number | null): { start: number; end: number } {
  let { start, end } = m
  if (duration && m.refDuration && m.startPct !== null && m.endPct !== null && Math.abs(duration - m.refDuration) / m.refDuration > DURATION_TOLERANCE) {
    start = m.startPct * duration
    end = m.endPct * duration
  }
  if (duration) end = Math.min(end, Math.max(0, duration - 1))
  return { start, end }
}

/** "Passer le générique" is offered a little before the marked start and until the end. */
export function isInIntro(pos: number, w: { start: number; end: number }): boolean {
  return pos >= Math.max(0, w.start - 2) && pos < w.end - 1
}

export function formatClock(sec: number): string {
  const t = Math.max(0, Math.floor(sec))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
