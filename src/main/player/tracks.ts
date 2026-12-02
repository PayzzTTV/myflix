import type { AppSettings } from '@shared/types'

/** Subset of an mpv `track-list` entry. */
export interface Track {
  id: number
  type: 'audio' | 'sub' | 'video'
  lang?: string
  title?: string
  forced?: boolean
  default?: boolean
  external?: boolean
  codec?: string
  /** external subtitle file name, when external */
  'external-filename'?: string
}

/** Per-show memory of a manual choice (normalized language codes, or 'off'). */
export interface TrackPref {
  audioLang?: string
  subLang?: string
}

export interface TrackChoice {
  aid: number | 'no' | null
  sid: number | 'no'
}

const LANG_ALIASES: Record<string, string> = {
  fr: 'fr', fre: 'fr', fra: 'fr', french: 'fr', francais: 'fr', français: 'fr', vf: 'fr', vff: 'fr', vfq: 'fr', vfi: 'fr', truefrench: 'fr',
  en: 'en', eng: 'en', english: 'en', anglais: 'en',
  ja: 'ja', jpn: 'ja', jap: 'ja', japanese: 'ja', japonais: 'ja',
  es: 'es', spa: 'es', esp: 'es', spanish: 'es',
  de: 'de', ger: 'de', deu: 'de', german: 'de',
  it: 'it', ita: 'it', italian: 'it',
  ko: 'ko', kor: 'ko', korean: 'ko',
  pt: 'pt', por: 'pt', portuguese: 'pt'
}

export function normalizeLang(lang?: string): string | undefined {
  if (!lang) return undefined
  const l = lang.toLowerCase().trim()
  if (LANG_ALIASES[l]) return LANG_ALIASES[l]
  const head = l.split(/[-_]/)[0]
  return LANG_ALIASES[head] ?? (head.length === 2 ? head : head.slice(0, 3))
}

/** Language of a track, from its tag, its title, or an external file name like "Show.S01E01.fr.srt". */
export function trackLang(t: Track): string | undefined {
  const tagged = normalizeLang(t.lang)
  if (tagged && tagged !== 'und') return tagged
  const text = `${t.title ?? ''} ${t['external-filename'] ?? ''}`.toLowerCase()
  if (/fran[cç]ais|french|\bvff\b|\bvfq\b|\bvf\b|truefrench|[._ -]fr[._ -]|[._ -]fre[._ -]|[._ -]fra[._ -]/.test(text)) return 'fr'
  if (/english|anglais|[._ -]en[._ -]|[._ -]eng[._ -]/.test(text)) return 'en'
  if (/japanese|japonais|[._ -]ja[._ -]|[._ -]jpn[._ -]/.test(text)) return 'ja'
  return undefined
}

export function isForced(t: Track): boolean {
  return !!t.forced || /forc|forced|signs|non.?fr/i.test(`${t.title ?? ''} ${t['external-filename'] ?? ''}`)
}

function isQuebec(t: Track): boolean {
  return /vfq|qu[ée]b|canad|fr-ca/i.test(`${t.title ?? ''} ${t.lang ?? ''}`)
}

function isSdh(t: Track): boolean {
  return /sdh|malentendant|\bcc\b|hearing/i.test(t.title ?? '')
}

function pickSub(subs: Track[], lang: string, kind: 'full' | 'forced' | 'any'): Track | undefined {
  const inLang = subs.filter((s) => trackLang(s) === lang)
  const full = inLang.filter((s) => !isForced(s)).sort((a, b) => Number(isSdh(a)) - Number(isSdh(b)))
  const forced = inLang.filter((s) => isForced(s))
  if (kind === 'full') return full[0]
  if (kind === 'forced') return forced[0]
  return full[0] ?? forced[0]
}

/**
 * Chooses the audio and subtitle tracks for a file according to the user's
 * preferences, overridden by what they picked by hand earlier for this show.
 */
export function chooseTracks(tracks: Track[], settings: AppSettings, pref: TrackPref = {}): TrackChoice {
  const audios = tracks.filter((t) => t.type === 'audio')
  const subs = tracks.filter((t) => t.type === 'sub')

  // --- Audio
  let audio: Track | undefined
  if (pref.audioLang) audio = audios.find((a) => trackLang(a) === pref.audioLang)
  if (!audio) {
    const wantFrench = !settings.alwaysVOWithFrSubs && settings.audioPref === 'vf'
    const french = audios.filter((a) => trackLang(a) === 'fr').sort((a, b) => Number(isQuebec(a)) - Number(isQuebec(b)))
    const original = audios.filter((a) => trackLang(a) !== 'fr')
    const originalBest = original.find((a) => a.default) ?? original[0]
    audio = wantFrench ? (french[0] ?? originalBest) : (originalBest ?? french[0])
  }
  audio ??= audios[0]
  const audioIsFrench = audio ? trackLang(audio) === 'fr' : false

  // --- Subtitles
  let sub: Track | undefined
  if (pref.subLang === 'off') return { aid: audio?.id ?? null, sid: 'no' }
  if (pref.subLang) {
    sub = pickSub(subs, pref.subLang, audioIsFrench && pref.subLang === 'fr' ? 'forced' : 'any')
    if (!sub && !(audioIsFrench && pref.subLang === 'fr')) sub = undefined
  } else if (audioIsFrench) {
    if (settings.forcedSubsOnlyWithVF) sub = pickSub(subs, 'fr', 'forced')
    else if (settings.subtitlePref !== 'none') sub = pickSub(subs, settings.subtitlePref, 'full')
  } else {
    const lang = settings.alwaysVOWithFrSubs ? 'fr' : settings.subtitlePref
    if (lang !== 'none') sub = pickSub(subs, lang, 'full') ?? pickSub(subs, lang, 'forced')
  }
  return { aid: audio?.id ?? null, sid: sub?.id ?? 'no' }
}
