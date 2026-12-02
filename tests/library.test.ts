import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeFixtures } from '../scripts/make-fixtures.mts'
import { classify, rankFiles, type Classification } from '../src/main/library/classify'
import { scanLibraryFolder, type ScanResult } from '../src/main/library/scanner'
import { foldersFromPicks, libraryRootForVideo } from '../src/main/library/service'

let root: string
let scan: ScanResult
let result: Classification

const noCorrections = { files: new Map(), shows: new Map() }

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'myflix-test-'))
  makeFixtures(root)
  scan = await scanLibraryFolder(root)
  result = classify(
    scan.files.map((f) => ({ ...f, folderId: 1, rootName: basename(root) })),
    noCorrections
  )
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const rel = (): string[] => scan.files.map((f) => f.relPath)

describe('scanner', () => {
  it('ignores non-video, samples, trailers, hidden folders and small extras', () => {
    const r = rel()
    expect(r.some((p) => p.includes('sample'))).toBe(false)
    expect(r.some((p) => p.includes('Trailer'))).toBe(false)
    expect(r.some((p) => p.includes('.hidden'))).toBe(false)
    expect(r).not.toContain('Small Clip.mp4')
    expect(r.some((p) => p.endsWith('.ts') || p.endsWith('.part') || p.endsWith('.srt'))).toBe(false)
  })
  it('keeps a small video when it is alone in its folder', () => {
    expect(rel()).toContain('Short Film/Short.Film.2020.mp4')
  })
  it('skips downloads in progress', () => {
    expect(rel().some((p) => p.startsWith('Downloading') || p.startsWith('Still.Writing'))).toBe(false)
    expect(scan.inProgress.map((p) => basename(p)).sort()).toEqual(['Downloading.Show.S01E01.1080p.mkv', 'Still.Writing.S01E01.mkv'])
  })
  it('finds exactly the expected number of videos', () => {
    expect(scan.files).toHaveLength(20)
  })
})

describe('classify', () => {
  const show = (key: string) => result.files.filter((f) => f.showKey === key)

  it('groups a show spread across season folders and loose files', () => {
    const bb = show('tv:breaking bad')
    expect(bb).toHaveLength(7)
    expect(result.shows.get('tv:breaking bad')?.title).toBe('Breaking Bad')
    expect(new Set(bb.map((f) => `${f.season}x${f.episode}`))).toEqual(new Set(['1x1', '1x2', '1x3', '2x1', '2x2', '2x3']))
  })
  it('flags quality duplicates and ranks the best copy first', () => {
    const dups = show('tv:breaking bad').filter((f) => f.season === 2 && f.episode === 3)
    expect(dups.every((d) => d.reasons.includes('duplicate'))).toBe(true)
    const ranked = rankFiles(dups.map((d) => ({ ...d, present: true, size: d.file.size, preferred: false })))
    expect(ranked[0].resolution).toBe(1080)
  })
  it('handles per-episode sub-folders and loose files of the same show', () => {
    expect(show('tv:show name').map((f) => `${f.season}x${f.episode}`).sort()).toEqual(['1x5', '2x1', '2x2'])
  })
  it('detects French and anime naming', () => {
    expect(show('tv:kaamelott')).toHaveLength(2)
    expect(show('tv:frieren').every((f) => f.absolute)).toBe(true)
  })
  it('detects movies with their year', () => {
    const movies = [...result.movies.values()].map((m) => `${m.title} (${m.year ?? '?'})`).sort()
    expect(movies).toEqual([
      'Breaking Bad - Behind the Scenes (?)',
      'Inception (2010)',
      'Le Fabuleux Destin d Amelie Poulain (2001)',
      'Oppenheimer (2023)',
      'Short Film (2020)',
      'The Matrix (1999)'
    ])
  })
  it('flags movies inside a show folder, not loose movies at the root', () => {
    const flagged = result.files.filter((f) => f.reasons.includes('movie-in-show-folder')).map((f) => f.file.relPath)
    expect(flagged).toEqual(['Breaking Bad/Season 2/Breaking Bad - Behind the Scenes.mkv'])
  })
  it('applies manual corrections over detection', () => {
    const frieren = scan.files.find((f) => f.relPath.includes('Frieren - 01'))!
    const corrected = classify(
      scan.files.map((f) => ({ ...f, folderId: 1, rootName: 'Downloads' })),
      {
        files: new Map([[frieren.fingerprint, { kind: 'episode' as const, showTitle: 'Sousou no Frieren', season: 1, episode: 1 }]]),
        shows: new Map([
          ['tv:kaamelott', { mergeInto: 'tv:breaking bad' }],
          ['tv:breaking bad', { title: 'BB' }]
        ])
      }
    )
    expect(corrected.files.find((f) => f.file.fingerprint === frieren.fingerprint)?.showKey).toBe('tv:sousou no frieren')
    expect(corrected.files.filter((f) => f.showKey === 'tv:breaking bad')).toHaveLength(9)
    expect(corrected.shows.get('tv:breaking bad')?.title).toBe('BB')
  })
})

describe('folder picker', () => {
  it('keeps picked folders as they are', async () => {
    const res = await foldersFromPicks([join(root, 'Breaking Bad/Season 1'), join(root, 'Oppenheimer (2023)')])
    expect(res).toEqual([join(root, 'Breaking Bad/Season 1'), join(root, 'Oppenheimer (2023)')])
  })
  it.each([
    // per-episode sub-folder inside a season pack, in Downloads -> the season pack
    ['/Users/me/Downloads/Show.S03.1080p-GRP/Show.S03E16.1080p-GRP/Show.S03E16.1080p-GRP.mkv', '/Users/me/Downloads/Show.S03.1080p-GRP'],
    // show/season folders -> the show folder
    ['/Users/me/Downloads/Breaking Bad/Season 1/E01.mkv', '/Users/me/Downloads/Breaking Bad'],
    ['/Users/me/Séries/Dark/Saison 2/Dark.S02E01.mkv', '/Users/me/Séries/Dark'],
    // loose file -> its folder, never climbing above Downloads / home / disk root
    ['/Users/me/Downloads/Movie.2020.mkv', '/Users/me/Downloads'],
    ['/Users/me/Downloads/Show.S01E04/video.mkv', '/Users/me/Downloads/Show.S01E04'],
    ['/Users/me/Season 1/E01.mkv', '/Users/me/Season 1'],
    ['/Volumes/Disque/Season 2/E01.mkv', '/Volumes/Disque/Season 2']
  ])('%s -> %s', (file, expected) => {
    expect(libraryRootForVideo(file, '/Users/me')).toBe(expected)
  })
})

describe('review corrections', () => {
  it('a chosen copy settles a duplicate, and "reviewed" clears the flags', () => {
    const files = scan.files.map((f) => ({ ...f, folderId: 1, rootName: 'Downloads' }))
    const dup = files.find((f) => f.relPath.includes('S02E03.MULTi'))!
    const behind = files.find((f) => f.relPath.includes('Behind the Scenes'))!
    const c = classify(files, { files: new Map([[behind.fingerprint, { reviewed: true }]]), shows: new Map(), preferred: new Set([dup.fingerprint]) })
    expect(c.files.filter((f) => f.reasons.length)).toEqual([])
  })
})
