import type {
  AppSettings,
  Correction,
  LibraryFolder,
  LibrarySnapshot,
  MovieSummary,
  MpvStatus,
  PlayerClosed,
  PlayerState,
  PlayTarget,
  ScanStatus,
  ShowDetail,
  ShowPrefs,
  ShowPrefsPatch,
  TrashState
} from './types'

/** IPC channel names (renderer -> main, invoke/handle). */
export const IPC = {
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  foldersAdd: 'folders:add',
  foldersRemove: 'folders:remove',
  libraryRescan: 'library:rescan',
  librarySnapshot: 'library:snapshot',
  libraryShow: 'library:show',
  libraryCorrect: 'library:correct',
  libraryShowPrefs: 'library:show-prefs',
  libraryWatched: 'library:watched',
  scanStatus: 'scan:status',
  revealFile: 'file:reveal',
  libraryMovie: 'library:movie',
  play: 'player:play',
  stop: 'player:stop',
  playerState: 'player:state',
  mpvStatus: 'mpv:status',
  mpvInstall: 'mpv:install',
  contextMenu: 'ui:context-menu',
  skipIntro: 'player:skip-intro',
  trashState: 'trash:state',
  trashUndo: 'trash:undo',
  trashFolder: 'trash:folder',
  trashDismiss: 'trash:dismiss'
} as const

/** Events pushed from main to the renderer. */
export const EVENTS = {
  libraryChanged: 'event:library-changed',
  scanStatus: 'event:scan-status',
  playerState: 'event:player-state',
  playerClosed: 'event:player-closed',
  trashState: 'event:trash-state'
} as const

export interface ContextMenuItem {
  id: string
  label: string
  enabled?: boolean
  checked?: boolean
  separatorBefore?: boolean
}

/** API exposed to the UI as `window.myflix` by the preload script. */
export interface MyflixApi {
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** Opens the native folder picker; resolves to null if cancelled. */
  addFolder(): Promise<LibraryFolder | null>
  removeFolder(id: number): Promise<void>
  rescan(): Promise<void>
  getLibrary(): Promise<LibrarySnapshot>
  getShow(key: string): Promise<ShowDetail | null>
  correct(c: Correction): Promise<void>
  setShowPrefs(showKey: string, prefs: ShowPrefsPatch): Promise<ShowPrefs>
  setWatched(target: { episodeId?: number; movieKey?: string }, watched: boolean): Promise<void>
  getScanStatus(): Promise<ScanStatus>
  revealFile(fileId: number): Promise<void>
  getMovie(key: string): Promise<MovieSummary | null>
  play(target: PlayTarget, opts?: { fromStart?: boolean }): Promise<void>
  stop(): Promise<void>
  getPlayerState(): Promise<PlayerState>
  getMpvStatus(): Promise<MpvStatus>
  /** Opens Terminal with `brew install mpv`. */
  installMpv(): Promise<void>
  /** Native context menu; resolves to the chosen item id or null. */
  contextMenu(items: ContextMenuItem[]): Promise<string | null>
  /** Same as the "i" key in mpv: skips the intro when inside it. */
  skipIntro(): Promise<void>
  getTrashState(): Promise<TrashState>
  /** Puts back the last file moved to the Trash by Myflix. */
  undoTrash(): Promise<void>
  /** Answers a "move this leftover folder to the Trash too?" proposal. */
  answerFolder(id: number, trash: boolean): Promise<void>
  dismissTrashNotice(): Promise<void>
  onTrashState(cb: (s: TrashState) => void): () => void
  onPlayerState(cb: (s: PlayerState) => void): () => void
  onPlayerClosed(cb: (c: PlayerClosed) => void): () => void
  onLibraryChanged(cb: () => void): () => void
  onScanStatus(cb: (s: ScanStatus) => void): () => void
}
