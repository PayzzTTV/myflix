import { app, BrowserWindow, dialog, Menu, nativeTheme, shell } from 'electron'
import { join } from 'node:path'
import { EVENTS } from '@shared/api'
import { openDatabase, type DB } from './db'
import { registerIpc } from './ipc'
import { LibraryService } from './library/service'
import { PlayerController } from './player/player'
import { loadSettings, saveSettings } from './settings'
import { EndActions } from './library/endActions'
import { annexOnlyContent, leftoverFolder } from './library/cleanup'
import { moveToTrash, restoreFromTrash, revealInTrash } from './platform/trash'
import { applyDevUserData, runDevHooks } from './devHooks'

app.setName('Myflix')
if (app.isPackaged) process.env.MYFLIX_PACKAGED = '1'
applyDevUserData()

let mainWindow: BrowserWindow | null = null
let db: DB | null = null
let library: LibraryService | null = null
let player: PlayerController | null = null
let endActions: EndActions | null = null

function resourcePath(...parts: string[]): string {
  return app.isPackaged ? join(process.resourcesPath, ...parts) : join(app.getAppPath(), 'resources', ...parts)
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Myflix',
    backgroundColor: '#0b0b0f',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win.show())

  // The UI never navigates away nor opens windows; external links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

function broadcast(channel: string, payload?: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload)
}

/** Native confirmation with the "Me demander confirmation" checkbox (spec §5). */
async function confirmTrash(labels: string[]): Promise<{ accepted: boolean; keepAsking: boolean }> {
  const many = labels.length > 1
  const opts: Electron.MessageBoxOptions = {
    type: 'question',
    message: many ? `Mettre ces ${labels.length} épisodes vus à la corbeille ?` : `Mettre « ${labels[0]} » à la corbeille ?`,
    detail:
      (many ? labels.map((l) => `• ${l}`).join('\n') + '\n\n' : '') +
      'Tu l’as regardé jusqu’au bout. Le fichier va dans la Corbeille de macOS : rien n’est supprimé définitivement, et tu peux l’annuler tant que Myflix est ouvert.',
    buttons: ['Mettre à la corbeille', 'Garder'],
    defaultId: 0,
    cancelId: 1,
    checkboxLabel: 'Me demander confirmation',
    checkboxChecked: true
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
  }
  const res = mainWindow ? await dialog.showMessageBox(mainWindow, opts) : await dialog.showMessageBox(opts)
  return { accepted: res.response === 0, keepAsking: res.checkboxChecked }
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Myflix',
      submenu: [
        { role: 'about', label: 'À propos de Myflix' },
        { type: 'separator' },
        { role: 'hide', label: 'Masquer Myflix' },
        { role: 'hideOthers', label: 'Masquer les autres' },
        { role: 'unhide', label: 'Tout afficher' },
        { type: 'separator' },
        { role: 'quit', label: 'Quitter Myflix' }
      ]
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' },
        { role: 'redo', label: 'Rétablir' },
        { type: 'separator' },
        { label: 'Remettre le dernier fichier mis à la corbeille', click: () => void endActions?.undo() },
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' }
      ]
    },
    {
      label: 'Présentation',
      submenu: [
        { role: 'reload', label: 'Recharger', visible: !app.isPackaged },
        { role: 'toggleDevTools', label: 'Outils de développement', visible: !app.isPackaged },
        { role: 'togglefullscreen', label: 'Plein écran' }
      ]
    },
    { role: 'windowMenu', label: 'Fenêtre' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'
    db = openDatabase(join(app.getPath('userData'), 'myflix.db'))
    const database = db
    library = new LibraryService(database, () => loadSettings(database))
    library.on('changed', () => broadcast(EVENTS.libraryChanged))
    library.on('status', (s) => broadcast(EVENTS.scanStatus, s))
    const lib = library
    player = new PlayerController(lib, () => loadSettings(database), resourcePath('mpv', 'input.conf'))
    player.on('state', (st) => broadcast(EVENTS.playerState, st))
    const pl = player
    endActions = new EndActions({
      endActionFor: (k) => lib.endActionFor(k),
      libraryRootOf: (p) => lib.libraryRootOf(p),
      fileRecord: (p) => lib.fileRecord(p),
      rescan: () => void lib.rescan(),
      playingPath: () => pl.currentPath,
      playerActive: () => pl.active,
      osd: (t) => pl.osd(t),
      settings: () => loadSettings(database),
      setConfirmTrash: (v) => void saveSettings(database, { confirmTrash: v }),
      confirm: (labels) => confirmTrash(labels),
      trash: (p) => moveToTrash(p),
      restore: restoreFromTrash,
      reveal: revealInTrash,
      leftoverFolder,
      annexOnly: annexOnlyContent
    })
    endActions.on('state', (st) => broadcast(EVENTS.trashState, st))
    player.on('released', (r) => endActions?.onReleased(r))
    player.on('closed', (c) => {
      endActions?.onPlayerClosed()
      lib.emit('changed')
      broadcast(EVENTS.playerClosed, c)
      // Back to Myflix when the mpv window closes.
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        app.focus({ steal: true })
      }
    })
    registerIpc(database, library, player, endActions)
    buildMenu()
    mainWindow = createWindow()
    mainWindow.on('closed', () => (mainWindow = null))

    library.startWatching()
    void library.rescan() // rescan at launch
    void runDevHooks(mainWindow, library, player, endActions, database)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => player?.stop())
  app.on('will-quit', () => {
    library?.stopWatching()
    db?.close()
  })
}
