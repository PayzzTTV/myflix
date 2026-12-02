import { BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { chmodSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC, type ContextMenuItem } from '@shared/api'
import type { Correction, FileCorrection, PlayTarget, ShowCorrection, ShowPrefsPatch } from '@shared/types'
import type { EndActions } from './library/endActions'
import type { DB } from './db'
import { VIDEO_EXTENSIONS } from './library/parser'
import { foldersFromPicks, type LibraryService } from './library/service'
import { findMpv } from './player/mpv'
import type { PlayerController } from './player/player'
import { loadSettings, saveSettings } from './settings'

// Everything coming from the renderer is treated as untrusted input and validated here.

const isStr = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const isInt = (v: unknown, min = 0, max = 100_000): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max

function validateFileCorrection(d: unknown): FileCorrection | null {
  if (d === null) return null
  if (!d || typeof d !== 'object') throw new Error('Correction invalide.')
  const o = d as Record<string, unknown>
  const out: FileCorrection = {}
  if (o.kind !== undefined) {
    if (o.kind !== 'episode' && o.kind !== 'movie') throw new Error('Type invalide.')
    out.kind = o.kind
  }
  if (o.showTitle !== undefined) {
    if (!isStr(o.showTitle, 200)) throw new Error('Titre invalide.')
    out.showTitle = o.showTitle.trim()
  }
  if (o.movieTitle !== undefined) {
    if (!isStr(o.movieTitle, 200)) throw new Error('Titre invalide.')
    out.movieTitle = o.movieTitle.trim()
  }
  if (o.season !== undefined) {
    if (!isInt(o.season, 0, 200)) throw new Error('Saison invalide.')
    out.season = o.season
  }
  if (o.episode !== undefined) {
    if (!isInt(o.episode, 0, 5000)) throw new Error('Épisode invalide.')
    out.episode = o.episode
  }
  if (o.year !== undefined) {
    if (!isInt(o.year, 1880, 2100)) throw new Error('Année invalide.')
    out.year = o.year
  }
  if (o.reviewed !== undefined) {
    if (typeof o.reviewed !== 'boolean') throw new Error('Valeur invalide.')
    out.reviewed = o.reviewed
  }
  if (out.kind === 'episode' && (out.episode === undefined || !out.showTitle)) throw new Error('Il faut une série et un numéro d’épisode.')
  return out
}

function validateShowCorrection(d: unknown): ShowCorrection | null {
  if (d === null) return null
  if (!d || typeof d !== 'object') throw new Error('Correction invalide.')
  const o = d as Record<string, unknown>
  const out: ShowCorrection = {}
  if (o.title !== undefined) {
    if (!isStr(o.title, 200)) throw new Error('Titre invalide.')
    out.title = o.title.trim()
  }
  if (o.mergeInto !== undefined) {
    if (!isStr(o.mergeInto, 300) || !o.mergeInto.startsWith('tv:')) throw new Error('Série cible invalide.')
    out.mergeInto = o.mergeInto
  }
  if (o.asMovies !== undefined) {
    if (typeof o.asMovies !== 'boolean') throw new Error('Valeur invalide.')
    out.asMovies = o.asMovies
  }
  return out
}

function validateCorrection(c: unknown): Correction {
  if (!c || typeof c !== 'object') throw new Error('Correction invalide.')
  const o = c as Record<string, unknown>
  switch (o.type) {
    case 'file':
      if (!isStr(o.fingerprint, 1000)) throw new Error('Fichier invalide.')
      return { type: 'file', fingerprint: o.fingerprint, data: validateFileCorrection(o.data) }
    case 'show':
      if (!isStr(o.showKey, 300)) throw new Error('Série invalide.')
      return { type: 'show', showKey: o.showKey, data: validateShowCorrection(o.data) }
    case 'prefer':
      if (!isStr(o.fingerprint, 1000) || typeof o.preferred !== 'boolean') throw new Error('Fichier invalide.')
      return { type: 'prefer', fingerprint: o.fingerprint, preferred: o.preferred }
    default:
      throw new Error('Correction inconnue.')
  }
}

function validatePrefsPatch(p: unknown): ShowPrefsPatch {
  if (!p || typeof p !== 'object') throw new Error('Réglage invalide.')
  const o = p as Record<string, unknown>
  const out: ShowPrefsPatch = {}
  for (const k of ['autoplay', 'absoluteNumbering', 'autoSkipIntro'] as const) {
    if (o[k] !== undefined) {
      if (typeof o[k] !== 'boolean') throw new Error('Réglage invalide.')
      out[k] = o[k] as boolean
    }
  }
  if (o.endAction !== undefined) {
    if (o.endAction !== null && o.endAction !== 'keep' && o.endAction !== 'mark' && o.endAction !== 'trash') throw new Error('Réglage invalide.')
    out.endAction = o.endAction
  }
  if (o.intro !== undefined) {
    if (o.intro === null) out.intro = null
    else {
      const i = o.intro as Record<string, unknown>
      const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 6 * 3600
      if (!i || typeof i !== 'object' || !ok(i.start) || !ok(i.end)) throw new Error('Repères du générique invalides.')
      out.intro = { start: i.start, end: i.end }
    }
  }
  return out
}

function validateTarget(t: unknown): PlayTarget {
  if (!t || typeof t !== 'object') throw new Error('Lecture invalide.')
  const o = t as Record<string, unknown>
  if (o.kind === 'episode' && isInt(o.episodeId, 1, Number.MAX_SAFE_INTEGER)) return { kind: 'episode', episodeId: o.episodeId }
  if (o.kind === 'movie' && isStr(o.movieKey, 300)) return { kind: 'movie', movieKey: o.movieKey }
  throw new Error('Lecture invalide.')
}

const INSTALL_SCRIPT = `#!/bin/zsh
echo "Installation de mpv pour Myflix…"
echo
if [ -x /opt/homebrew/bin/brew ]; then BREW=/opt/homebrew/bin/brew; elif [ -x /usr/local/bin/brew ]; then BREW=/usr/local/bin/brew; else
  echo "Homebrew est introuvable. Installe-le depuis https://brew.sh puis relance."; exit 1; fi
"$BREW" install mpv && echo && echo "✅ mpv est installé. Tu peux fermer cette fenêtre et revenir dans Myflix."
`

export function registerIpc(db: DB, library: LibraryService, player: PlayerController, endActions: EndActions): void {
  ipcMain.handle(IPC.settingsGet, () => loadSettings(db))
  ipcMain.handle(IPC.settingsSet, (_e, patch: unknown) => saveSettings(db, patch))

  ipcMain.handle(IPC.foldersAdd, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: 'Ajouter des séries ou des films',
      message: 'Le plus simple : choisis ton dossier Téléchargements. Tu peux aussi choisir une vidéo, son dossier de série sera ajouté.',
      buttonLabel: 'Ajouter',
      // Files are selectable too (otherwise .mkv files show greyed out in the picker).
      properties: ['openDirectory', 'openFile', 'multiSelections', 'createDirectory'],
      filters: [{ name: 'Dossiers et vidéos', extensions: [...VIDEO_EXTENSIONS] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths.length) return null
    const folders = await foldersFromPicks(res.filePaths)
    let last = null
    const errors: string[] = []
    for (const f of folders) {
      try {
        last = await library.addFolder(f, { acceptCovered: true })
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (errors.length && !last) throw new Error(errors.join('\n'))
    return last
  })
  ipcMain.handle(IPC.foldersRemove, (_e, id: unknown) => {
    if (!isInt(id, 1, Number.MAX_SAFE_INTEGER)) throw new Error('Identifiant invalide.')
    library.removeFolder(id)
  })
  ipcMain.handle(IPC.libraryRescan, () => library.rescan())
  ipcMain.handle(IPC.librarySnapshot, () => library.getSnapshot())
  ipcMain.handle(IPC.libraryShow, (_e, key: unknown) => {
    if (!isStr(key, 300)) throw new Error('Série invalide.')
    return library.getShow(key)
  })
  ipcMain.handle(IPC.libraryCorrect, (_e, c: unknown) => library.applyCorrection(validateCorrection(c)))
  ipcMain.handle(IPC.libraryShowPrefs, (_e, key: unknown, prefs: unknown) => {
    if (!isStr(key, 300)) throw new Error('Réglage invalide.')
    return library.setShowPrefs(key, validatePrefsPatch(prefs))
  })
  ipcMain.handle(IPC.libraryWatched, (_e, target: unknown, watched: unknown) => {
    if (!target || typeof target !== 'object' || typeof watched !== 'boolean') throw new Error('Paramètres invalides.')
    const t = target as Record<string, unknown>
    if (t.episodeId !== undefined && isInt(t.episodeId, 1, Number.MAX_SAFE_INTEGER)) library.setWatched({ episodeId: t.episodeId }, watched)
    else if (isStr(t.movieKey, 300)) library.setWatched({ movieKey: t.movieKey }, watched)
    else throw new Error('Paramètres invalides.')
  })
  ipcMain.handle(IPC.scanStatus, () => library.status)
  ipcMain.handle(IPC.libraryMovie, (_e, key: unknown) => {
    if (!isStr(key, 300)) throw new Error('Film invalide.')
    return library.getMovie(key)
  })
  ipcMain.handle(IPC.play, (_e, target: unknown, opts: unknown) => {
    const fromStart = !!(opts && typeof opts === 'object' && (opts as Record<string, unknown>).fromStart === true)
    return player.play(validateTarget(target), { fromStart })
  })
  ipcMain.handle(IPC.stop, () => player.stop())
  ipcMain.handle(IPC.skipIntro, () => player.skipIntro())
  ipcMain.handle(IPC.trashState, () => endActions.state)
  ipcMain.handle(IPC.trashUndo, () => endActions.undo())
  ipcMain.handle(IPC.trashDismiss, () => endActions.dismissNotice())
  ipcMain.handle(IPC.trashFolder, (_e, id: unknown, trash: unknown) => {
    if (!isInt(id, 1, Number.MAX_SAFE_INTEGER) || typeof trash !== 'boolean') throw new Error('Paramètres invalides.')
    return endActions.answerFolder(id, trash)
  })
  ipcMain.handle(IPC.playerState, () => player.state)
  ipcMain.handle(IPC.mpvStatus, () => {
    const path = findMpv()
    return { found: !!path, path }
  })
  ipcMain.handle(IPC.mpvInstall, async () => {
    // A .command file opens in Terminal, visible to the user, without any automation permission.
    const file = join(tmpdir(), 'myflix-installer-mpv.command')
    writeFileSync(file, INSTALL_SCRIPT)
    chmodSync(file, 0o755)
    const err = await shell.openPath(file)
    if (err) throw new Error(err)
  })
  ipcMain.handle(IPC.contextMenu, (e, items: unknown) => {
    if (!Array.isArray(items) || items.length > 30) throw new Error('Menu invalide.')
    const win = BrowserWindow.fromWebContents(e.sender)
    return new Promise<string | null>((resolve) => {
      let chosen: string | null = null
      const template: Electron.MenuItemConstructorOptions[] = []
      for (const raw of items as ContextMenuItem[]) {
        if (!raw || !isStr(raw.id, 100) || !isStr(raw.label, 200)) continue
        if (raw.separatorBefore) template.push({ type: 'separator' })
        template.push({
          label: raw.label,
          enabled: raw.enabled !== false,
          type: raw.checked !== undefined ? 'checkbox' : 'normal',
          checked: !!raw.checked,
          click: () => (chosen = raw.id)
        })
      }
      Menu.buildFromTemplate(template).popup({ window: win ?? undefined, callback: () => setTimeout(() => resolve(chosen), 0) })
    })
  })
  ipcMain.handle(IPC.revealFile, (_e, fileId: unknown) => {
    if (!isInt(fileId, 1, Number.MAX_SAFE_INTEGER)) throw new Error('Fichier invalide.')
    const row = db.prepare('SELECT path FROM files WHERE id = ?').get(fileId) as { path: string } | undefined
    if (row) shell.showItemInFolder(row.path)
  })
}
