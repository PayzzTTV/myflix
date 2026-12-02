import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AppSettings, type EndAction } from '../src/shared/types'
import { annexOnlyContent, isAnnexFile, leftoverFolder } from '../src/main/library/cleanup'
import { EndActions, type EndActionDeps } from '../src/main/library/endActions'
import { introWindow, isInIntro, makeIntroMarkers } from '../src/main/player/intro'
import { moveToTrash, restoreFromTrash, trashDirFor, type TrashFn } from '../src/main/platform/trash'
import type { ReleasedFile } from '../src/main/player/player'

let base: string
let lib: string
let trashDir: string

/** Fake system Trash: a rename into a temp folder, like macOS does (same inode). */
const fakeTrash: TrashFn = async (p) => renameSync(p, join(trashDir, basename(p)))

function file(rel: string, size = 10): string {
  const p = join(lib, rel)
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, Buffer.alloc(size))
  return p
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'myflix-end-'))
  lib = join(base, 'Downloads')
  trashDir = join(base, 'Trash')
  mkdirSync(lib)
  mkdirSync(trashDir)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

// ---------------------------------------------------------------------------
describe('Corbeille (module système)', () => {
  it('trouve l’élément dans la Corbeille par son nom et son inode, et le remet en place', async () => {
    const p = file('Show/S01E01.mkv')
    const item = await moveToTrash(p, { trash: fakeTrash, trashDir })
    expect(existsSync(p)).toBe(false)
    expect(item.trashPath).toBe(join(trashDir, 'S01E01.mkv'))
    expect(await restoreFromTrash(item)).toBe('restored')
    expect(existsSync(p)).toBe(true)
  })

  it('si un élément du même nom était déjà dans la Corbeille, la remise en place passe par le Finder', async () => {
    writeFileSync(join(trashDir, 'S01E01.mkv'), 'old')
    const p = file('Show/S01E01.mkv')
    const item = await moveToTrash(p, {
      trash: async (x) => renameSync(x, join(trashDir, 'S01E01 12.00.00.mkv')),
      trashDir
    })
    expect(item.trashPath).toBeNull()
    expect(await restoreFromTrash(item)).toBe('manual')
  })

  it('refuse d’écraser un fichier revenu au même endroit', async () => {
    const p = file('Show/S01E01.mkv')
    const item = await moveToTrash(p, { trash: fakeTrash, trashDir })
    file('Show/S01E01.mkv')
    await expect(restoreFromTrash(item)).rejects.toThrow(/même nom/)
  })

  it('signale une Corbeille vidée', async () => {
    const p = file('Show/S01E01.mkv')
    const item = await moveToTrash(p, { trash: fakeTrash, trashDir })
    rmSync(item.trashPath!)
    await expect(restoreFromTrash(item)).rejects.toThrow(/vidée/)
  })

  it('choisit la bonne Corbeille (disque interne ou externe)', () => {
    expect(trashDirFor('/Users/me/Downloads/a.mkv', '/Users/me', 501)).toBe('/Users/me/.Trash')
    expect(trashDirFor('/Volumes/Films/Show/a.mkv', '/Users/me', 501)).toBe('/Volumes/Films/.Trashes/501')
  })
})

// ---------------------------------------------------------------------------
describe('Dossiers restants (fichiers annexes)', () => {
  it('reconnaît les fichiers annexes', () => {
    for (const n of ['a.srt', 'a.FR.ass', 'movie.nfo', 'poster.jpg', 'RARBG.txt', 'sample-x.mkv', 'Sample.mp4', '.DS_Store', 'a.url']) expect(isAnnexFile(n), n).toBe(true)
    for (const n of ['S01E02.mkv', 'a.part', 'a.mp4', 'setup.exe']) expect(isAnnexFile(n), n).toBe(false)
  })

  it('liste un dossier qui ne contient plus que des annexes, sous-dossiers compris', async () => {
    file('Show/E01/E01.srt')
    file('Show/E01/E01.nfo')
    file('Show/E01/Subs/fr.srt')
    file('Show/E01/Sample/sample.mkv')
    expect(await annexOnlyContent(join(lib, 'Show/E01'))).toEqual(['E01.nfo', 'E01.srt', join('Sample', 'sample.mkv'), join('Subs', 'fr.srt')])
  })

  it('ne propose rien s’il reste une vidéo ou un téléchargement en cours', async () => {
    file('Show/E01/E01.srt')
    file('Show/E01/E02.mkv')
    expect(await annexOnlyContent(join(lib, 'Show/E01'))).toBeNull()
    file('Show/E03/E03.mkv.part')
    expect(await annexOnlyContent(join(lib, 'Show/E03'))).toBeNull()
  })

  it('remonte jusqu’au dossier le plus haut sans vidéo, jamais jusqu’au dossier de bibliothèque', async () => {
    const removed = join(lib, 'Show.S03/Show.S03E16/Show.S03E16.mkv')
    file('Show.S03/Show.S03E16/Show.S03E16.nfo')
    file('Show.S03/Show.S03E17/Show.S03E17.mkv')
    expect((await leftoverFolder(removed, lib))?.path).toBe(join(lib, 'Show.S03/Show.S03E16'))
    rmSync(join(lib, 'Show.S03/Show.S03E17/Show.S03E17.mkv'))
    expect((await leftoverFolder(removed, lib))?.path).toBe(join(lib, 'Show.S03'))
    // a loose episode at the root of the library: the root itself is never proposed
    expect(await leftoverFolder(join(lib, 'loose.mkv'), lib)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
describe('Repères du générique', () => {
  it('valide les repères', () => {
    expect(() => makeIntroMarkers(90, 60, 1300)).toThrow(/après/)
    expect(() => makeIntroMarkers(60, 61, 1300)).toThrow(/3 secondes/)
    const m = makeIntroMarkers(62.34, 92, 1300)
    expect(m).toMatchObject({ start: 62.3, end: 92, refDuration: 1300 })
    expect(m.startPct).toBeCloseTo(62.3 / 1300)
  })

  it('garde les secondes pour un épisode de durée proche, passe aux pourcentages sinon', () => {
    const m = makeIntroMarkers(60, 90, 1200)
    expect(introWindow(m, 1250)).toEqual({ start: 60, end: 90 })
    const w = introWindow(m, 2400) // double-length episode
    expect(w.start).toBeCloseTo(120)
    expect(w.end).toBeCloseTo(180)
    expect(introWindow(makeIntroMarkers(60, 90, null), 2400)).toEqual({ start: 60, end: 90 })
  })

  it('propose le saut un peu avant le début et jusqu’à la fin', () => {
    const w = { start: 60, end: 90 }
    expect(isInIntro(57, w)).toBe(false)
    expect(isInIntro(58.5, w)).toBe(true)
    expect(isInIntro(88.5, w)).toBe(true)
    expect(isInIntro(89.5, w)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('Épisode terminé : mise à la corbeille', () => {
  interface World {
    deps: EndActionDeps
    settings: AppSettings
    action: EndAction
    playing: string | null
    active: boolean
    confirmAnswer: { accepted: boolean; keepAsking: boolean }
    confirmCalls: string[][]
  }

  function world(over: Partial<Pick<World, 'action' | 'active'>> & { confirm?: boolean } = {}): World {
    const w: World = {
      settings: { ...DEFAULT_SETTINGS, confirmTrash: over.confirm ?? false },
      action: over.action ?? 'trash',
      playing: null,
      active: over.active ?? false,
      confirmAnswer: { accepted: true, keepAsking: true },
      confirmCalls: [],
      deps: null as unknown as EndActionDeps
    }
    w.deps = {
      endActionFor: () => w.action,
      libraryRootOf: (p) => (p.startsWith(lib + '/') ? lib : null),
      fileRecord: (p) => (existsSync(p) ? { size: statSync(p).size, kind: 'episode' } : { size: 10, kind: 'episode' }),
      rescan: vi.fn(),
      playingPath: () => w.playing,
      playerActive: () => w.active,
      osd: vi.fn(),
      settings: () => w.settings,
      setConfirmTrash: (v) => (w.settings = { ...w.settings, confirmTrash: v }),
      confirm: async (labels) => {
        w.confirmCalls.push(labels)
        return w.confirmAnswer
      },
      trash: (p) => moveToTrash(p, { trash: fakeTrash, trashDir }),
      restore: restoreFromTrash,
      reveal: vi.fn(async () => undefined),
      leftoverFolder,
      annexOnly: annexOnlyContent
    }
    return w
  }

  const released = (path: string, watched = true, label = 'Show S01 · E01'): ReleasedFile => ({
    target: { kind: 'episode', episodeId: 1 },
    showKey: 'tv:show',
    path,
    label,
    watched
  })

  it('ne touche à rien si la série garde ses fichiers ou si l’épisode n’est pas fini', async () => {
    const p = file('Show/S01E01.mkv')
    const w = world({ action: 'keep' })
    const ea = new EndActions(w.deps)
    ea.onReleased(released(p))
    await ea.flush()
    const w2 = world()
    const ea2 = new EndActions(w2.deps)
    ea2.onReleased(released(p, false))
    await ea2.flush()
    expect(existsSync(p)).toBe(true)
  })

  it('sans confirmation : met à la corbeille, puis « Annuler » le remet', async () => {
    const p = file('Show/S01E01.mkv')
    const ea = new EndActions(world().deps)
    ea.onReleased(released(p))
    await ea.flush()
    expect(existsSync(p)).toBe(false)
    expect(existsSync(join(trashDir, 'S01E01.mkv'))).toBe(true)
    expect(ea.state.notice?.kind).toBe('trashed')
    expect(ea.state.undo?.label).toBe('Show S01 · E01')
    await ea.undo()
    expect(existsSync(p)).toBe(true)
    expect(ea.state.notice?.kind).toBe('restored')
    expect(ea.state.undo).toBeNull()
  })

  it('jamais le fichier en cours de lecture', async () => {
    const p = file('Show/S01E01.mkv')
    const w = world()
    w.playing = p
    const ea = new EndActions(w.deps)
    ea.onReleased(released(p))
    await ea.flush()
    expect(existsSync(p)).toBe(true)
    w.playing = null
    await ea.flush()
    expect(existsSync(p)).toBe(false)
  })

  it('jamais hors d’un dossier de la bibliothèque', async () => {
    const outside = join(base, 'Ailleurs', 'S01E01.mkv')
    mkdirSync(join(base, 'Ailleurs'))
    writeFileSync(outside, Buffer.alloc(10))
    const ea = new EndActions(world().deps)
    ea.onReleased(released(outside))
    await ea.flush()
    expect(existsSync(outside)).toBe(true)
    expect(ea.state.notice?.kind).toBe('error')
  })

  it('jamais un fichier qui a changé depuis l’analyse', async () => {
    const p = file('Show/S01E01.mkv')
    const w = world()
    w.deps.fileRecord = () => ({ size: 999, kind: 'episode' })
    const ea = new EndActions(w.deps)
    ea.onReleased(released(p))
    await ea.flush()
    expect(existsSync(p)).toBe(true)
    expect(ea.state.notice?.text).toMatch(/changé/)
  })

  it('avec confirmation : attend la fermeture de mpv, demande une seule fois pour tout le lot', async () => {
    const a = file('Show/S01E01.mkv')
    const b = file('Show/S01E02.mkv')
    const w = world({ confirm: true, active: true })
    const ea = new EndActions(w.deps)
    ea.onReleased(released(a, true, 'Show S01 · E01'))
    ea.onReleased(released(b, true, 'Show S01 · E02'))
    await ea.flush()
    expect(w.confirmCalls).toEqual([]) // never over the video
    expect(existsSync(a)).toBe(true)
    w.active = false
    await ea.flush()
    expect(w.confirmCalls).toEqual([['Show S01 · E01', 'Show S01 · E02']])
    expect(existsSync(a) || existsSync(b)).toBe(false)
    expect(ea.state.notice?.text).toMatch(/2 épisodes/)
  })

  it('« Garder » laisse les fichiers ; décocher « Me demander confirmation » est retenu', async () => {
    const p = file('Show/S01E01.mkv')
    const w = world({ confirm: true })
    w.confirmAnswer = { accepted: false, keepAsking: false }
    const ea = new EndActions(w.deps)
    ea.onReleased(released(p))
    await ea.flush()
    expect(existsSync(p)).toBe(true)
    expect(ea.state.notice?.kind).toBe('kept')
    expect(w.settings.confirmTrash).toBe(false)
  })

  it('propose le dossier devenu inutile, et le revérifie avant de le mettre à la corbeille', async () => {
    const p = file('Show.S03/Show.S03E16/Show.S03E16.mkv')
    file('Show.S03/Show.S03E16/Show.S03E16.nfo')
    file('Show.S03/Show.S03E16/Subs/fr.srt')
    file('Show.S03/Show.S03E17/Show.S03E17.mkv') // the season folder still has a video
    const ea = new EndActions(world().deps)
    ea.onReleased(released(p))
    await ea.flush()
    expect(ea.state.folders).toHaveLength(1)
    const prop = ea.state.folders[0]
    expect(prop.name).toBe('Show.S03E16')
    expect(prop.leftovers).toContain('Show.S03E16.nfo')

    // A video came back meanwhile: the folder is kept.
    file('Show.S03/Show.S03E16/Show.S03E16.REPACK.mkv')
    await ea.answerFolder(prop.id, true)
    expect(existsSync(join(lib, 'Show.S03/Show.S03E16'))).toBe(true)
    expect(ea.state.notice?.kind).toBe('error')
  })

  it('le dossier proposé part à la corbeille et peut revenir', async () => {
    const p = file('Show/E16/E16.mkv')
    file('Show/E16/E16.srt')
    file('Show/E17/E17.mkv')
    const ea = new EndActions(world().deps)
    ea.onReleased(released(p))
    await ea.flush()
    const prop = ea.state.folders[0]
    await ea.answerFolder(prop.id, true)
    expect(existsSync(join(lib, 'Show/E16'))).toBe(false)
    expect(ea.state.undo?.count).toBe(2)
    await ea.undo() // folder back
    expect(existsSync(join(lib, 'Show/E16/E16.srt'))).toBe(true)
    await ea.undo() // then the episode, into it
    expect(existsSync(p)).toBe(true)
  })
})
