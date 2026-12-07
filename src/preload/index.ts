import { contextBridge, ipcRenderer } from 'electron'
import { EVENTS, IPC, type MyflixApi } from '@shared/api'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: MyflixApi = {
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
  addFolder: () => ipcRenderer.invoke(IPC.foldersAdd),
  removeFolder: (id) => ipcRenderer.invoke(IPC.foldersRemove, id),
  rescan: () => ipcRenderer.invoke(IPC.libraryRescan),
  getLibrary: () => ipcRenderer.invoke(IPC.librarySnapshot),
  getShow: (key) => ipcRenderer.invoke(IPC.libraryShow, key),
  correct: (c) => ipcRenderer.invoke(IPC.libraryCorrect, c),
  setShowPrefs: (key, prefs) => ipcRenderer.invoke(IPC.libraryShowPrefs, key, prefs),
  setWatched: (target, watched) => ipcRenderer.invoke(IPC.libraryWatched, target, watched),
  getScanStatus: () => ipcRenderer.invoke(IPC.scanStatus),
  revealFile: (fileId) => ipcRenderer.invoke(IPC.revealFile, fileId),
  getMovie: (key) => ipcRenderer.invoke(IPC.libraryMovie, key),
  play: (target, opts) => ipcRenderer.invoke(IPC.play, target, opts),
  stop: () => ipcRenderer.invoke(IPC.stop),
  getPlayerState: () => ipcRenderer.invoke(IPC.playerState),
  getMpvStatus: () => ipcRenderer.invoke(IPC.mpvStatus),
  installMpv: () => ipcRenderer.invoke(IPC.mpvInstall),
  chooseMpv: () => ipcRenderer.invoke(IPC.mpvChoose),
  platform: process.platform,
  contextMenu: (items) => ipcRenderer.invoke(IPC.contextMenu, items),
  skipIntro: () => ipcRenderer.invoke(IPC.skipIntro),
  reopen: () => ipcRenderer.invoke(IPC.reopen),
  getTrashState: () => ipcRenderer.invoke(IPC.trashState),
  undoTrash: () => ipcRenderer.invoke(IPC.trashUndo),
  answerFolder: (id, trash) => ipcRenderer.invoke(IPC.trashFolder, id, trash),
  dismissTrashNotice: () => ipcRenderer.invoke(IPC.trashDismiss),
  onTrashState: (cb) => subscribe(EVENTS.trashState, cb),
  getTmdbStatus: () => ipcRenderer.invoke(IPC.tmdbStatus),
  setTmdbKey: (key) => ipcRenderer.invoke(IPC.tmdbSetKey, key),
  clearTmdbKey: () => ipcRenderer.invoke(IPC.tmdbClearKey),
  refreshMetadata: () => ipcRenderer.invoke(IPC.tmdbRefresh),
  searchTmdb: (kind, query, year) => ipcRenderer.invoke(IPC.tmdbSearch, kind, query, year),
  setTmdbMatch: (itemKey, tmdbId) => ipcRenderer.invoke(IPC.tmdbSetMatch, itemKey, tmdbId),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  getUpdateStatus: () => ipcRenderer.invoke(IPC.updateStatus),
  installUpdate: () => ipcRenderer.invoke(IPC.updateInstall),
  dismissUpdate: () => ipcRenderer.invoke(IPC.updateDismiss),
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo),
  onTmdbStatus: (cb) => subscribe(EVENTS.tmdbStatus, cb),
  onPlayerState: (cb) => subscribe(EVENTS.playerState, cb),
  onPlayerClosed: (cb) => subscribe(EVENTS.playerClosed, cb),
  onLibraryChanged: (cb) => subscribe(EVENTS.libraryChanged, cb),
  onScanStatus: (cb) => subscribe(EVENTS.scanStatus, cb)
}

contextBridge.exposeInMainWorld('myflix', api)
