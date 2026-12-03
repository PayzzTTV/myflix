import { describe, expect, it } from 'vitest'
import { chooseIntro, creditsFromChapters, creditsFromEnd, creditsStep, introFromChapters } from '../src/main/player/intro'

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

describe('end credits', () => {
  it('reads the credits chapter near the end', () => {
    expect(creditsFromChapters(ch(['Opening', 0], ['Partie A', 90], ['Ending', 1300], ['Preview', 1390]), 1420)).toBe(1300)
    expect(creditsFromChapters(ch(['Épisode', 0], ['Générique de fin', 2500]), 2700)).toBe(2500)
    expect(creditsFromChapters(ch(['Chapitre 1', 0], ['Credits', 2580]), 2700)).toBe(2580)
  })

  it('never takes the opening or a chapter too early for credits', () => {
    expect(creditsFromChapters(ch(['Opening Credits', 0], ['Partie A', 90]), 1420)).toBeNull()
    expect(creditsFromChapters(ch(['Ending', 300], ['Partie B', 400]), 1420)).toBeNull()
    expect(creditsFromChapters(ch(['Ending', 1418]), 1420)).toBeNull()
    expect(creditsFromChapters(null, 1420)).toBeNull()
    expect(creditsFromChapters(ch(['Ending', 1300]), null)).toBeNull()
  })

  it('turns a time before the end into a position, only in the last part', () => {
    expect(creditsFromEnd(90, 1420)).toBe(1330)
    expect(creditsFromEnd(1000, 1420)).toBeNull()
    expect(creditsFromEnd(null, 1420)).toBeNull()
    expect(creditsFromEnd(90, null)).toBeNull()
  })

  it('ends the episode when the credits start, and undoes it if the user goes back', () => {
    const playing = { creditsAt: 1300, finished: false, endedByCredits: false, hasNext: true }
    expect(creditsStep(playing, 1299)).toBeNull()
    expect(creditsStep(playing, 1300.2)).toBe('end')
    const ended = { ...playing, finished: true, endedByCredits: true }
    expect(creditsStep(ended, 1310)).toBeNull()
    expect(creditsStep(ended, 1298)).toBeNull() // small step back: still the credits
    expect(creditsStep(ended, 1200)).toBe('undo')
    // last episode: the credits play to the end; finished normally: never undone
    expect(creditsStep({ ...playing, hasNext: false }, 1350)).toBeNull()
    expect(creditsStep({ ...ended, endedByCredits: false }, 100)).toBeNull()
    expect(creditsStep({ ...playing, creditsAt: null }, 1400)).toBeNull()
  })
})
