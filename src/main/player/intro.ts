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

/** A chapter of the file, as mpv's `chapter-list` gives it. */
export interface Chapter {
  title?: string
  time: number
}

/** Chapter names of an opening ("Opening", "Intro", "Générique", "OP"…), accents and case ignored. */
const INTRO_NAME = /\b(opening|intro|introduction|generique|op|title sequence|theme song|ouverture)\b/
/** …but not an ending or a preview ("Générique de fin", "Ending", "ED", "Preview"…). */
const NOT_INTRO_NAME = /\b(ending|end|outro|fin|ed|preview|apercu|next|recap|resume|bande annonce)\b/
/** An opening starts in the first part of the file. */
const INTRO_LATEST_START = 0.4

function plain(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_.\-:]+/g, ' ')
}

/**
 * Intro window read from the file's chapters (many MKV have an "Opening" chapter):
 * from the start of that chapter to the start of the next one. null: no such chapter.
 */
export function introFromChapters(chapters: Chapter[] | null | undefined, duration: number | null): { start: number; end: number } | null {
  if (!Array.isArray(chapters)) return null
  const list = chapters
    .filter((c) => c && typeof c.time === 'number' && Number.isFinite(c.time))
    .slice()
    .sort((a, b) => a.time - b.time)
  for (let i = 0; i < list.length; i++) {
    const name = plain(list[i].title ?? '')
    if (!INTRO_NAME.test(name) || NOT_INTRO_NAME.test(name)) continue
    const start = Math.max(0, list[i].time)
    const end = list[i + 1]?.time ?? null
    if (end === null) continue // last chapter: its end is not known
    if (duration && start > duration * INTRO_LATEST_START) continue
    const len = end - start
    if (len < MIN_INTRO_SECONDS || len > MAX_INTRO_SECONDS) continue
    return { start, end: duration ? Math.min(end, Math.max(0, duration - 1)) : end }
  }
  return null
}

type Window = { start: number; end: number }

/**
 * Which intro counts for a file: markers set by hand win when the user set them
 * (or set them again) themselves; otherwise the chapter, then the sound comparison,
 * then older markers.
 */
export function chooseIntro(o: { manual: Window | null; manualWins: boolean; chapter: Window | null; audio: Window | null }): Window | null {
  if (o.manual && o.manualWins) return o.manual
  return o.chapter ?? o.audio ?? o.manual
}

/** Chapter names of end credits ("Ending", "Credits", "Générique de fin", "ED", "Outro"…). */
const CREDITS_NAME = /\b(ending|end credits|credits|credit|generique de fin|generique fin|ed|outro|fin)\b/
const NOT_CREDITS_NAME = /\b(opening|intro|preview|apercu|next|prochainement|bande annonce)\b/
/** End credits start in the last part of an episode. */
const CREDITS_EARLIEST_START = 0.65

/** Start of the end credits read from the file's chapters. null: no such chapter. */
export function creditsFromChapters(chapters: Chapter[] | null | undefined, duration: number | null): number | null {
  if (!Array.isArray(chapters) || !duration) return null
  const list = chapters.filter((c) => c && typeof c.time === 'number' && Number.isFinite(c.time)).slice().sort((a, b) => a.time - b.time)
  for (const c of list) {
    const name = plain(c.title ?? '')
    if (!CREDITS_NAME.test(name) || NOT_CREDITS_NAME.test(name)) continue
    if (c.time < duration * CREDITS_EARLIEST_START || c.time > duration - 5) continue
    return c.time
  }
  return null
}

/** Start of the end credits found by sound, from "seconds before the end". */
export function creditsFromEnd(fromEnd: number | null | undefined, duration: number | null): number | null {
  if (!fromEnd || !duration) return null
  const at = duration - fromEnd
  return at >= duration * CREDITS_EARLIEST_START ? at : null
}

/**
 * What reaching a position means for the end credits: 'end' when they start
 * (the episode counts as finished, "Épisode suivant" shows), 'undo' when the
 * user went back before them, null otherwise.
 */
export function creditsStep(
  s: { creditsAt: number | null; finished: boolean; endedByCredits: boolean; hasNext: boolean },
  pos: number
): 'end' | 'undo' | null {
  if (s.creditsAt === null) return null
  if (!s.finished && s.hasNext && pos >= s.creditsAt) return 'end'
  if (s.finished && s.endedByCredits && pos < s.creditsAt - 3) return 'undo'
  return null
}
