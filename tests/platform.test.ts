import path from 'node:path'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isInside, isStrictlyInside, normalizeFolder, samePath, trimSep } from '../src/main/platform/paths'
import { moveToTrash, restoreFromTrash } from '../src/main/platform/trash'
import { osOf, osText } from '../src/shared/os'

const w = path.win32
const p = path.posix

describe('paths on Windows', () => {
  it('keeps drive roots intact', () => {
    expect(normalizeFolder('D:\\', w)).toBe('D:\\')
    expect(normalizeFolder('D:/Séries/', w)).toBe('D:\\Séries')
    expect(trimSep('C:\\Users\\a\\\\', w)).toBe('C:\\Users\\a')
  })

  it('compares without caring about case', () => {
    expect(samePath('D:\\Séries', 'd:\\séries\\', w)).toBe(true)
    expect(isStrictlyInside('d:\\séries\\Lost\\S01E01.mkv', 'D:\\Séries', w)).toBe(true)
  })

  it('handles a whole drive as a library folder', () => {
    expect(isStrictlyInside('D:\\Lost\\Saison 1', 'D:\\', w)).toBe(true)
    expect(isStrictlyInside('D:\\', 'D:\\', w)).toBe(false)
    expect(isStrictlyInside('E:\\Lost', 'D:\\', w)).toBe(false)
  })

  it('does not confuse a folder with a longer sibling', () => {
    expect(isInside('D:\\Séries 2\\x.mkv', 'D:\\Séries', w)).toBe(false)
  })
})

describe('paths on macOS', () => {
  it('stays case-sensitive and keeps "/"', () => {
    expect(normalizeFolder('/', p)).toBe('/')
    expect(normalizeFolder('/Volumes/Disque/Séries/', p)).toBe('/Volumes/Disque/Séries')
    expect(samePath('/a/B', '/a/b', p)).toBe(false)
    expect(isStrictlyInside('/Volumes/Disque/Séries/x', '/Volumes/Disque/Séries/', p)).toBe(true)
    expect(isInside('/Volumes/Disque/Séries', '/Volumes/Disque/Séries', p)).toBe(true)
  })
})

describe('Recycle Bin (Windows)', () => {
  it('leaves putting a file back to the Explorer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'myflix-win-'))
    const f = join(dir, 'Lost.S01E01.mkv')
    writeFileSync(f, 'x')
    const trashed: string[] = []
    const item = await moveToTrash(f, { platform: 'win32', trash: async (x) => void trashed.push(x) })
    expect(trashed).toEqual([f])
    expect(item).toEqual({ original: f, trashPath: null, isDir: false })
    expect(await restoreFromTrash(item)).toBe('manual')
  })
})

describe('OS wording', () => {
  it('speaks Finder on macOS and Explorer on Windows', () => {
    expect(osOf('darwin')).toBe('mac')
    expect(osOf('win32')).toBe('windows')
    expect(osText('darwin').reveal).toBe('Afficher dans le Finder')
    expect(osText('win32').reveal).toBe('Afficher dans l’Explorateur')
    expect(osText('win32').restoreAction).toBe('« Restaurer »')
  })
})
