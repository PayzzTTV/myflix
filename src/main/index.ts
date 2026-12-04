import { app, BrowserWindow, dialog, Menu, nativeTheme, protocol, screen, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EVENTS } from '@shared/api'
import { openDatabase, type DB } from './db'
import { registerIpc } from './ipc'
import { LibraryService } from './library/service'
import { PlayerController } from './player/player'
import { loadSettings, saveSettings } from './settings'
import { loadMpvPath } from './player/mpvChoice'
import { findMpv } from './player/mpv'
import { IntroDetector } from './intro/detector'
import { EndActions } from './library/endActions'
import { annexOnlyContent, leftoverFolder } from './library/cleanup'
import { moveToTrash, restoreFromTrash, revealInTrash } from './platform/trash'
import { TmdbClient } from './tmdb/client'
import { ImageCache } from './tmdb/images'
import { loadTmdbKey } from './tmdb/key'
import { dbMetaStore, dbResponseCache, MetadataService, readItemMetas } from './tmdb/metadata'
import { applyDevUserData, fakeTmdb, runDevHooks } from './devHooks'
import { osText } from '@shared/os'
import { setFullScreenSure } from './windowFullscreen'

app.setName('Myflix')
// Local artwork cache served to the UI (a protocol handler, not a network port).
protocol.registerSchemesAsPrivileged([{ scheme: 'myflix-img', privileges: { standard: true, secure: true } }])
if (app.isPackaged) process.env.MYFLIX_PACKAGED = '1'
applyDevUserData()

let mainWindow: BrowserWindow | null = null
let db: DB | null = null
let library: LibraryService | null = null
let player: PlayerController | null = null
let endActions: EndActions | null = null
let metadata: MetadataService | null = null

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
    backgroundColor: '#14110f',
    // macOS: traffic lights over the top bar. Windows: native buttons drawn over it.
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#14110f', symbolColor: '#f2ece3', height: 60 } }
      : { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } }),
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

/** Dialogs Myflix shows while a video plays (the window must stay in front for them). */
let dialogsOpen = 0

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
      `Tu l’as regardé jusqu’au bout. Le fichier va dans ${osText(process.platform).trash} : rien n’est supprimé définitivement, et tu peux l’annuler tant que Myflix est ouvert.`,
    buttons: ['Mettre à la corbeille', 'Garder'],
    defaultId: 0,
    cancelId: 1,
    checkboxLabel: 'Me demander confirmation',
    checkboxChecked: true
  }
  dialogsOpen++ // Myflix comes to the front during playback: do not step aside meanwhile
  try {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
    }
    const res = mainWindow ? await dialog.showMessageBox(mainWindow, opts) : await dialog.showMessageBox(opts)
    return { accepted: res.response === 0, keepAsking: res.checkboxChecked }
  } finally {
    dialogsOpen--
  }
}

function buildMenu(): void {
  if (process.platform === 'win32') {
    // Windows: the top bar replaces the menu bar; undoing a trash move stays in the trash tray.
    Menu.setApplicationMenu(null)
    return
  }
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
    if (process.platform === 'darwin') app.setAboutPanelOptions({
      applicationName: 'Myflix',
      credits:
        'Affiches, résumés et titres : TMDB (themoviedb.org).\nCe produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB.\nThis product uses the TMDB API but is not endorsed or certified by TMDB.'
    })
    library = new LibraryService(database, () => loadSettings(database))
    library.on('changed', () => broadcast(EVENTS.libraryChanged))
    library.on('status', (s) => broadcast(EVENTS.scanStatus, s))
    const lib = library
    const introFinder = new IntroDetector(database, () => findMpv(loadMpvPath(database)))
    player = new PlayerController(lib, () => loadSettings(database), resourcePath('mpv', 'input.conf'), () => loadMpvPath(database), introFinder)
    player.on('state', (st) => broadcast(EVENTS.playerState, st))
    // the video opens where the Myflix window is, at its size (macOS)
    player.setWindowFrame(() => {
      const w = mainWindow
      if (!w || w.isDestroyed() || w.isMinimized()) return null
      const b = w.getBounds()
      const d = screen.getDisplayMatching(b)
      return { ...b, fullscreen: w.isFullScreen(), display: { label: d.label, x: d.bounds.x, y: d.bounds.y, scaleFactor: d.scaleFactor } }
    })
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
    // Playback started from Myflix: step aside so the mpv window comes to the front.
    // (macOS 14+ won't let a background app such as mpv take the focus by itself;
    // hiding Myflix hands it over. Windows: mpv's own --focus-on does it.)
    player.on('focus', () => {
      if (process.platform === 'darwin') app.hide()
    })
    // mpv has no Dock icon nor Cmd-Tab entry (windowPlace.ts): going back to Myflix
    // (Dock, Cmd-Tab) while a video plays means going back to the video.
    app.on('did-become-active', () => {
      if (process.platform === 'darwin' && pl.active && dialogsOpen === 0) app.hide()
    })
    player.on('closed', (c) => {
      endActions?.onPlayerClosed()
      lib.emit('changed')
      broadcast(EVENTS.playerClosed, c)
      // Back to Myflix when the mpv window closes.
      if (mainWindow) {
        if (process.platform === 'darwin') app.show()
        if (mainWindow.isMinimized()) mainWindow.restore()
        // where the video window was (moved, resized, fullscreen or not): Myflix comes back there
        const w = mainWindow
        const place = pl.windowRestore(w.isFullScreen())
        if (place?.bounds && !w.isFullScreen()) w.setBounds(place.bounds)
        mainWindow.show()
        app.focus({ steal: true })
        // fullscreen only works on a visible window, and may be dropped while the
        // video leaves its own fullscreen: checked and asked again (windowFullscreen.ts)
        if (place && place.fullscreen !== w.isFullScreen()) {
          if (place.bounds && !place.fullscreen) w.once('leave-full-screen', () => !w.isDestroyed() && w.setBounds(place.bounds!))
          void setFullScreenSure(w, place.fullscreen).then((n) => {
            if (!app.isPackaged) console.log(`[window] fullscreen=${place.fullscreen}: ${n < 0 ? 'failed' : `${n} request(s)`}`)
          })
        }
      }
    })
    // TMDB: the key lives in the Keychain (safeStorage), read on demand.
    let tmdbKey = loadTmdbKey(database)
    const fake = !app.isPackaged && process.env.MYFLIX_TMDB_FAKE ? fakeTmdb(process.env.MYFLIX_TMDB_FAKE) : null
    if (fake) tmdbKey = 'f'.repeat(32) // dev only, never stored
    const client = new TmdbClient({ key: () => tmdbKey, cache: dbResponseCache(database), fetch: fake?.fetch })
    const images = new ImageCache(join(app.getPath('userData'), 'cache', 'tmdb'), () => !!tmdbKey, fake?.fetchImage)
    metadata = new MetadataService(client, dbMetaStore(database), () => lib.metaItems())
    const meta = metadata
    meta.on('status', (st) => broadcast(EVENTS.tmdbStatus, st))
    meta.on('changed', () => {
      lib.emit('changed')
      // keep posters and backdrops on disk so the library looks right offline
      for (const m of readItemMetas(database).values()) {
        if (m.meta?.poster) void images.file('w342', m.meta.poster.slice(1))
        if (m.meta?.backdrop) void images.file('w1280', m.meta.backdrop.slice(1))
      }
    })
    library.on('changed', () => meta.schedule())
    protocol.handle('myflix-img', async (req) => {
      const u = new URL(req.url)
      const [size, name] = u.pathname.replace(/^\//, '').split('/')
      const file = u.hostname === 'tmdb' && size && name ? await images.file(size, name) : null
      if (!file) return new Response(null, { status: 404 })
      const type = file.endsWith('.png') ? 'image/png' : 'image/jpeg'
      return new Response(await readFile(file), { headers: { 'content-type': type, 'cache-control': 'max-age=31536000' } })
    })

    registerIpc(database, library, player, endActions, {
      metadata: meta,
      client,
      setKey: (k) => {
        tmdbKey = k
      }
    })
    buildMenu()
    mainWindow = createWindow()
    mainWindow.on('closed', () => (mainWindow = null))

    library.startWatching()
    void library.rescan().then(() => meta.sync()) // rescan at launch, then fetch missing details
    void runDevHooks(mainWindow, library, player, endActions, database)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => player?.stop())
  // npm run install-app closes Myflix with SIGTERM: quit cleanly so the position is saved.
  // If something still holds the quit (once, Myflix stayed open after mpv had closed),
  // leave anyway: the position is already saved by then (player.stop in before-quit).
  process.on('SIGTERM', () => {
    app.quit()
    setTimeout(() => app.exit(0), 8000).unref()
  })
  app.on('will-quit', () => {
    player?.cleanup()
    library?.stopWatching()
    metadata?.stop()
    db?.close()
  })
}
