import { describe, expect, it } from 'vitest'
import { chooseTracks, normalizeLang, type Track } from '../src/main/player/tracks'
import { DEFAULT_SETTINGS, type AppSettings } from '../src/shared/types'

const multi: Track[] = [
  { id: 1, type: 'video' },
  { id: 1, type: 'audio', lang: 'fre', title: 'VFF', default: true },
  { id: 2, type: 'audio', lang: 'eng', title: 'English' },
  { id: 1, type: 'sub', lang: 'fre', title: 'Forced', forced: true },
  { id: 2, type: 'sub', lang: 'fre', title: 'Full' },
  { id: 3, type: 'sub', lang: 'fre', title: 'SDH' },
  { id: 4, type: 'sub', lang: 'eng', title: 'English' }
]

const s = (patch: Partial<AppSettings> = {}): AppSettings => ({ ...DEFAULT_SETTINGS, ...patch })

describe('chooseTracks', () => {
  it('VF: French audio + forced French subs only', () => {
    expect(chooseTracks(multi, s())).toEqual({ aid: 1, sid: 1 })
  })
  it('VF without forced track: no subs', () => {
    expect(chooseTracks(multi.filter((t) => !(t.type === 'sub' && t.forced)), s())).toEqual({ aid: 1, sid: 'no' })
  })
  it('VO: original audio + full French subs (not SDH)', () => {
    expect(chooseTracks(multi, s({ audioPref: 'vo' }))).toEqual({ aid: 2, sid: 2 })
  })
  it('VO with English subs preference', () => {
    expect(chooseTracks(multi, s({ audioPref: 'vo', subtitlePref: 'en' }))).toEqual({ aid: 2, sid: 4 })
  })
  it('always VO + FR subs wins over VF preference', () => {
    expect(chooseTracks(multi, s({ audioPref: 'vf', alwaysVOWithFrSubs: true }))).toEqual({ aid: 2, sid: 2 })
  })
  it('prefers VFF over VFQ', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'fre', title: 'VFQ' },
      { id: 2, type: 'audio', lang: 'fre', title: 'VFF' },
      { id: 3, type: 'audio', lang: 'eng' }
    ]
    expect(chooseTracks(t, s()).aid).toBe(2)
  })
  it('falls back to the only audio track when French is missing', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'jpn' },
      { id: 1, type: 'sub', lang: 'fre' }
    ]
    expect(chooseTracks(t, s())).toEqual({ aid: 1, sid: 1 })
  })
  it('detects language of untagged external subtitles from the file name', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'eng' },
      { id: 1, type: 'sub', external: true, 'external-filename': '/x/Show.S01E01.fr.srt' }
    ]
    expect(chooseTracks(t, s({ audioPref: 'vo' }))).toEqual({ aid: 1, sid: 1 })
  })
  it('per-show manual choice wins', () => {
    expect(chooseTracks(multi, s(), { audioLang: 'en', subLang: 'en' })).toEqual({ aid: 2, sid: 4 })
    expect(chooseTracks(multi, s({ audioPref: 'vo' }), { subLang: 'off' })).toEqual({ aid: 2, sid: 'no' })
  })
  it('normalizes language codes', () => {
    expect([normalizeLang('fre'), normalizeLang('FRA'), normalizeLang('fr-CA'), normalizeLang('eng'), normalizeLang('jpn')]).toEqual(['fr', 'fr', 'fr', 'en', 'ja'])
  })
})
