import { app, BrowserWindow, Menu, nativeTheme, shell } from 'electron'
import { join } from 'node:path'
import { EVENTS } from '@shared/api'
import { openDatabase, type DB } from './db'
import { registerIpc } from './ipc'
import { LibraryService } from './library/service'
import { PlayerController } from './player/player'
import { loadSettings } from './settings'
import { applyDevUserData, runDevHooks } from './devHooks'

app.setName('Myflix')
if (app.isPackaged) process.env.MYFLIX_PACKAGED = '1'
applyDevUserData()

let mainWindow: BrowserWindow | null = null
let db: DB | null = null
let library: LibraryService | null = null
let player: PlayerController | null = null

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
    player.on('closed', (c) => {
      lib.emit('changed')
      broadcast(EVENTS.playerClosed, c)
      // Back to Myflix when the mpv window closes.
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        app.focus({ steal: true })
      }
    })
    registerIpc(database, library, player)
    buildMenu()
    mainWindow = createWindow()
    mainWindow.on('closed', () => (mainWindow = null))

    library.startWatching()
    void library.rescan() // rescan at launch
    void runDevHooks(mainWindow, library, player)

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
