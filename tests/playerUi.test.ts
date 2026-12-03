import { describe, expect, it } from 'vitest'
import type { EpisodeItem } from '../src/shared/types'
import { episodeLabel, uiStateFor, type UiInput } from '../src/main/player/player'
import { bundledMpv, bundledVulkanDriver, looksLikeMpv, mpvCandidates, mpvIpcPath } from '../src/main/platform/mpvLocate'

const ep = (season: number, episode: number, title: string | null = null): EpisodeItem => ({
  id: episode,
  showKey: 'show',
  season,
  episode,
  episodeEnd: null,
  title,
  watched: false,
  position: 0,
  duration: null,
  lastPlayedAt: null,
  files: [],
  available: true,
  meta: null
})

const base: UiInput = {
  finished: false,
  nearEnd: false,
  upNext: undefined,
  pendingNext: null,
  askingStillThere: false,
  countdown: null,
  countdownTotal: 0,
  introCanSkip: false
}

describe('on-video buttons', () => {
  it('shows nothing when nothing plays', () => {
    expect(uiStateFor(null)).toEqual({ skip: false, card: null })
    expect(uiStateFor(base)).toEqual({ skip: false, card: null })
  })

  it('offers to skip the intro', () => {
    expect(uiStateFor({ ...base, introCanSkip: true })).toEqual({ skip: true, card: null })
  })

  it('shows "Épisode suivant" near the end only when there is a next episode', () => {
    expect(uiStateFor({ ...base, nearEnd: true, upNext: null }).card).toBeNull()
    expect(uiStateFor({ ...base, nearEnd: true, upNext: ep(2, 4, 'Down') }).card).toEqual({
      kind: 'next',
      label: 'Épisode suivant',
      title: 'S02 · E04 — Down'
    })
  })

  it('shows the countdown card once the episode is over', () => {
    const st = uiStateFor({ ...base, finished: true, pendingNext: ep(1, 2), countdown: 7, countdownTotal: 10, introCanSkip: true })
    expect(st.card).toEqual({ kind: 'countdown', label: 'Épisode suivant', title: 'S01 · E02', seconds: 7, total: 10 })
    expect(st.skip).toBe(false) // never two things at once
  })

  it('asks "Tu es toujours là ?" before the countdown', () => {
    const st = uiStateFor({ ...base, finished: true, pendingNext: ep(1, 2), askingStillThere: true, countdown: 5 })
    expect(st.card?.kind).toBe('still')
  })

  it('turns a cancelled countdown into a plain "Épisode suivant" button', () => {
    expect(uiStateFor({ ...base, finished: true, pendingNext: ep(1, 2) }).card?.kind).toBe('next')
  })

  it('labels episodes like the rest of the app', () => {
    expect(episodeLabel(ep(10, 3, 'Titre'))).toBe('S10 · E03 — Titre')
  })
})

describe('finding mpv', () => {
  it('looks in Homebrew (both chips) and the mpv.app on macOS', () => {
    expect(mpvCandidates('darwin', {})).toEqual([
      '/opt/homebrew/bin/mpv',
      '/usr/local/bin/mpv',
      '/Applications/mpv.app/Contents/MacOS/mpv'
    ])
  })

  it('looks in winget, Program Files, Scoop, Chocolatey and PATH on Windows', () => {
    const c = mpvCandidates('win32', {
      LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local',
      ProgramFiles: 'C:\\Program Files',
      USERPROFILE: 'C:\\Users\\a',
      PATH: 'C:\\Windows;C:\\Tools\\mpv;;'
    })
    expect(c).toContain('C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Links\\mpv.exe')
    expect(c).toContain('C:\\Program Files\\mpv\\mpv.exe')
    expect(c).toContain('C:\\Users\\a\\scoop\\shims\\mpv.exe')
    expect(c).toContain('C:\\ProgramData\\chocolatey\\bin\\mpv.exe')
    expect(c).toContain('C:\\Tools\\mpv\\mpv.exe')
    expect(c.every((p) => p.endsWith('mpv.exe'))).toBe(true)
  })

  it('accepts only the mpv executable when the user picks it by hand', () => {
    expect(looksLikeMpv('C:\\mpv\\mpv.exe', 'win32')).toBe(true)
    expect(looksLikeMpv('C:\\mpv\\MPV.EXE', 'win32')).toBe(true)
    expect(looksLikeMpv('C:\\mpv\\mpvnet.exe', 'win32')).toBe(false)
    expect(looksLikeMpv('/opt/homebrew/bin/mpv', 'darwin')).toBe(true)
    expect(looksLikeMpv('/bin/sh', 'darwin')).toBe(false)
  })

  it('talks to mpv through a named pipe on Windows and a Unix socket elsewhere', () => {
    expect(mpvIpcPath('win32', 42, 'C:\\Temp')).toBe('\\\\.\\pipe\\myflix-mpv-42')
    expect(mpvIpcPath('darwin', 42, '/tmp')).toBe('/tmp/myflix-mpv-42.sock')
  })
})

import { checkUpdate, installCommand, readHeadCommit } from '../src/main/update/localUpdate'

describe('local update check', () => {
  const A = 'a'.repeat(40)
  const B = 'b'.repeat(40)
  const repo = (files: Record<string, string>) => (p: string): string | null => files[p.replace(/\\/g, '/')] ?? null

  it('reads HEAD through a loose ref, packed refs, or a detached commit', () => {
    expect(readHeadCommit('/src', repo({ '/src/.git/HEAD': 'ref: refs/heads/main\n', '/src/.git/refs/heads/main': `${A}\n` }))).toBe(A)
    expect(readHeadCommit('/src', repo({ '/src/.git/HEAD': 'ref: refs/heads/main\n', '/src/.git/packed-refs': `# pack\n${B} refs/heads/main\n` }))).toBe(B)
    expect(readHeadCommit('/src', repo({ '/src/.git/HEAD': `${A}\n` }))).toBe(A)
    expect(readHeadCommit('/src', repo({ '/src/.git/HEAD': 'ref: refs/heads/../../etc\n' }))).toBeNull()
    expect(readHeadCommit('/nope', repo({}))).toBeNull()
  })

  it('offers an update only when the source folder moved to another commit', () => {
    const files = { '/src/.git/HEAD': 'ref: refs/heads/main', '/src/.git/refs/heads/main': B, '/src/scripts/install-app.sh': '#!' }
    expect(checkUpdate({ commit: A, sourceDir: '/src' }, null, repo(files))).toEqual({ available: true, latest: 'bbbbbbb' })
    expect(checkUpdate({ commit: B, sourceDir: '/src' }, null, repo(files)).available).toBe(false) // up to date
    expect(checkUpdate({ commit: A, sourceDir: '/src' }, B, repo(files)).available).toBe(false) // « Plus tard » for this version
    expect(checkUpdate({ commit: null, sourceDir: '/src' }, null, repo(files)).available).toBe(false) // built elsewhere
    const noScript = { ...files, '/src/scripts/install-app.sh': undefined as unknown as string }
    expect(checkUpdate({ commit: A, sourceDir: '/src' }, null, repo(noScript)).available).toBe(false)
  })

  it('quotes the source folder in the Terminal script', () => {
    expect(installCommand("/Users/a/mes projets/l'app")).toContain(`cd '/Users/a/mes projets/l'\\''app'`)
  })
})

describe('mpv carried inside Myflix.app', () => {
  it('is looked for in the app resources, on macOS only', () => {
    expect(bundledMpv('darwin', '/Applications/Myflix.app/Contents/Resources')).toBe('/Applications/Myflix.app/Contents/Resources/mpv-bin/bin/mpv')
    expect(bundledMpv('darwin', undefined)).toBeNull()
    expect(bundledMpv('win32', 'C:\\Myflix\\resources')).toBeNull()
  })
  it('comes with its own Vulkan driver file (MoltenVK)', () => {
    expect(bundledVulkanDriver('/A/Myflix.app/Contents/Resources/mpv-bin/bin/mpv')).toBe('/A/Myflix.app/Contents/Resources/mpv-bin/share/vulkan/icd.d/MoltenVK_icd.json')
  })
})
