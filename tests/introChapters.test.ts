import { describe, expect, it } from 'vitest'
import { chooseIntro, introFromChapters } from '../src/main/player/intro'

const ch = (...list: [string, number][]) => list.map(([title, time]) => ({ title, time }))

describe('intro read from chapters', () => {
  it('finds the opening chapter, up to the next one', () => {
    expect(introFromChapters(ch(['Prologue', 0], ['Opening', 95.5], ['Partie A', 185.5], ['Ending', 1300]), 1420)).toEqual({ start: 95.5, end: 185.5 })
  })

  it('knows the usual names, whatever the accents and case', () => {
    for (const name of ['Intro', 'INTRODUCTION', 'Générique', 'generique de debut', 'OP', 'Opening Credits', 'Title Sequence', 'Theme song']) {
      expect(introFromChapters(ch(['Cold open', 0], [name, 60], ['Episode', 120]), 1400)).toEqual({ start: 60, end: 120 })
    }
  })

  it('ignores endings, previews and recaps', () => {
    for (const name of ['Générique de fin', 'Ending', 'ED', 'Outro', 'End Credits', 'Preview', 'Opening Recap']) {
      expect(introFromChapters(ch(['Episode', 0], [name, 60], ['Suite', 120]), 1400)).toBeNull()
    }
  })

  it('needs a plausible opening', () => {
    expect(introFromChapters(ch(['Opening', 10], ['A', 11]), 1400)).toBeNull() // too short
    expect(introFromChapters(ch(['Opening', 10], ['A', 900]), 1400)).toBeNull() // too long
    expect(introFromChapters(ch(['A', 0], ['Opening', 1000], ['B', 1090]), 1400)).toBeNull() // too late
    expect(introFromChapters(ch(['A', 0], ['Opening', 60]), 1400)).toBeNull() // last chapter: no known end
  })

  it('works without chapters or names', () => {
    expect(introFromChapters(null, 1400)).toBeNull()
    expect(introFromChapters([], 1400)).toBeNull()
    expect(introFromChapters([{ time: 0 }, { time: 60 }], 1400)).toBeNull()
  })

  it('sorts chapters and stops before the very end', () => {
    expect(introFromChapters(ch(['Fin', 100], ['Intro', 0]), 50)).toEqual({ start: 0, end: 49 })
  })
})

describe('which intro counts', () => {
  const manual = { start: 60, end: 90 }
  const chapter = { start: 10, end: 40 }
  const audio = { start: 12, end: 41 }
  it('chapter, then sound, then markers', () => {
    expect(chooseIntro({ manual, manualWins: false, chapter, audio })).toBe(chapter)
    expect(chooseIntro({ manual, manualWins: false, chapter: null, audio })).toBe(audio)
    expect(chooseIntro({ manual, manualWins: false, chapter: null, audio: null })).toBe(manual)
    expect(chooseIntro({ manual: null, manualWins: false, chapter: null, audio: null })).toBeNull()
  })
  it('markers set by hand win over everything', () => {
    expect(chooseIntro({ manual, manualWins: true, chapter, audio })).toBe(manual)
    expect(chooseIntro({ manual: null, manualWins: true, chapter, audio })).toBe(chapter)
  })
})
