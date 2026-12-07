import { app, dialog, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { foldersFromPicks, type LibraryService } from './library/service'
import type { PlayerController } from './player/player'
import type { EndActions } from './library/endActions'
import { saveSettings } from './settings'
import type { DB } from './db'
import type { TrashState } from '@shared/types'

/**
 * Development-only automation, ignored in the packaged app:
 *  MYFLIX_USER_DATA=dir    isolate the database from the real one
 *  MYFLIX_ADD_FOLDER=path  add a library folder (or a video's folder) at startup, like the picker
 *  MYFLIX_SCREENSHOT=file  capture the window after MYFLIX_SCREENSHOT_DELAY ms (default 4000) and quit
 *  MYFLIX_SCREENSHOT_JS=js run this in the page before the capture (e.g. click a card)
 *  MYFLIX_SMOKE_PLAY=1     headless playback scenario (use with MYFLIX_MPV_EXTRA_ARGS="--vo=null --ao=null --force-window=no")
 *  MYFLIX_SMOKE_END=1      intro markers + finished episode to the Trash + undo, on a throwaway test library
 *  MYFLIX_SMOKE_QUIT=1     plays an episode, then asks Myflix to quit (SIGTERM, like npm run install-app)
 *  MYFLIX_SMOKE_CMDTAB=n   real mpv window: another app in front, then back to Myflix (like Cmd-Tab) n times; the video must come back in front (macOS)
 *  MYFLIX_SMOKE_WINDOW=n   real mpv window: moved, then n rounds of fullscreen and back; Myflix must come back at its place (macOS)
 */
export function applyDevUserData(): void {
  if (!app.isPackaged && process.env.MYFLIX_USER_DATA) app.setPath('userData', process.env.MYFLIX_USER_DATA)
}

export async function runDevHooks(win: BrowserWindow, library: LibraryService, player: PlayerController, endActions: EndActions, db: DB): Promise<void> {
  if (app.isPackaged) return
  const folder = process.env.MYFLIX_ADD_FOLDER
  if (folder) {
    for (const f of await foldersFromPicks([folder])) {
      await library.addFolder(f, { acceptCovered: true }).catch((e: unknown) => console.error('[dev] addFolder', e))
    }
  }
  if (process.env.MYFLIX_SMOKE_END) {
    await smokeEnd(library, player, endActions, db, win).catch((e: unknown) => console.error('[smoke] failed', e))
    app.quit()
    return
  }
  if (process.env.MYFLIX_SMOKE_QUIT) {
    await library.rescan()
    for (let i = 0; i < 40 && !library.getSnapshot().shows.length; i++) await wait(250) // first scan still running
    const show = library.getSnapshot().shows[0]
    const ep = show && library.getShow(show.key)!.episodes.find((e) => e.available)
    if (!ep) throw new Error('no episode')
    await player.play({ kind: 'episode', episodeId: ep.id }, { fromStart: true })
    await wait(2500)
    if (process.env.MYFLIX_SMOKE_QUIT === 'dialog') {
      // like "Mettre à la corbeille ?" between two episodes
      win.show()
      void dialog.showMessageBox(win, { message: 'Test de fermeture', buttons: ['OK'] })
      await wait(1000)
    }
    const t0 = Date.now()
    const at = (what: string) => () => console.log(`[smoke] ${what} +${Date.now() - t0} ms`)
    app.on('before-quit', at('before-quit'))
    app.on('will-quit', at('will-quit'))
    app.on('quit', at('quit'))
    app.on('window-all-closed', at('window-all-closed'))
    win.on('close', at('window close'))
    win.on('closed', at('window closed'))
    player.on('closed', at('player closed'))
    if (process.env.MYFLIX_SMOKE_QUIT === 'late') {
      // mpv says it closed after Myflix closed its database (seen on a real Mac): must not throw
      const mpv = player.debugMpv
      app.on('will-quit', () => {
        try {
          mpv?.emit('exit')
          console.log('[smoke] late mpv exit: ok')
        } catch (e) {
          console.log('[smoke] late mpv exit: ERROR', e instanceof Error ? e.message : e)
        }
      })
    }
    console.log('[smoke] playing, now SIGTERM')
    process.kill(process.pid, 'SIGTERM')
    return
  }
  if (process.env.MYFLIX_SMOKE_CMDTAB) {
    await smokeCmdTab(library, player, win).catch((e: unknown) => console.error('[smoke] failed', e))
    app.quit()
    return
  }
  if (process.env.MYFLIX_SMOKE_WINDOW) {
    await smokeWindow(library, player, win).catch((e: unknown) => console.error('[smoke] failed', e))
    app.quit()
    return
  }
  if (process.env.MYFLIX_SMOKE_PLAY) {
    await smokePlay(library, player).catch((e: unknown) => console.error('[smoke] failed', e))
    app.quit()
    return
  }
  const shot = process.env.MYFLIX_SCREENSHOT
  if (shot) {
    const delay = Number(process.env.MYFLIX_SCREENSHOT_DELAY ?? 4000)
    setTimeout(async () => {
      const js = process.env.MYFLIX_SCREENSHOT_JS
      if (js) {
        await win.webContents.executeJavaScript(js).catch((e: unknown) => console.error('[dev] js', e))
        await wait(1200)
      }
      const img = await win.webContents.capturePage()
      writeFileSync(shot, img.toPNG())
      console.log('[dev] screenshot saved to', shot)
      app.quit()
    }, delay)
  }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Plays the first episode, checks resume, end of file, countdown and auto-play of the next one. */
export async function smokePlay(library: LibraryService, player: PlayerController): Promise<void> {
  const log = (...a: unknown[]): void => console.log('[smoke]', ...a)
  await library.rescan()
  const show = library.getSnapshot().shows[0]
  if (!show) throw new Error('no show')
  const detail = library.getShow(show.key)!
  const [first, second] = detail.episodes.filter((e) => e.available)
  log('show', show.title, 'first', `S${first.season}E${first.episode}`, 'second', second && `S${second.season}E${second.episode}`)

  library.recordProgress({ kind: 'episode', episodeId: first.id }, 125, null) // pretend we stopped at 2:05
  await player.play({ kind: 'episode', episodeId: first.id })
  await wait(2500)
  const mpv = player.debugMpv!
  log('resume position', Math.round((await mpv.get<number>('time-pos')) ?? -1), '(expected ~125)')
  log('tracks', JSON.stringify(player.debugTracks.filter((t) => t.type !== 'video').map((t) => ({ type: t.type, id: t.id, lang: t.lang, title: t.title, codec: t.codec, forced: t.forced }))))
  log('selected aid/sid', await mpv.get('aid'), await mpv.get('sid'), 'audio codec', await mpv.get('audio-codec-name'), 'video codec', await mpv.get('video-codec'))

  const duration = (await mpv.get<number>('duration')) ?? 0
  mpv.send('seek', duration - 30, 'absolute')
  await wait(1500)
  log('buttons near the end', player.debugUi)
  mpv.send('seek', duration - 3, 'absolute')
  await wait(2000)
  log('countdown after eof', player.state.countdown)
  log('buttons after eof', player.debugUi)
  await wait(7000)
  const st = player.state
  log('now playing', st.title, st.subtitle)
  const after = library.getShow(show.key)!.episodes
  log('first watched', after.find((e) => e.id === first.id)?.watched)
  mpv.send('seek', 300, 'absolute')
  await wait(6500)
  player.stop()
  await wait(2500)
  const sec = library.getShow(show.key)!.episodes.find((e) => e.id === second?.id)
  log('second saved position', sec && Math.round(sec.position), '(expected ~300)', 'next up', JSON.stringify(library.getShow(show.key)!.next))
}

/** Intro markers with "i", auto-skip offer, then a finished episode goes to the real Trash and comes back. */
export async function smokeEnd(library: LibraryService, player: PlayerController, endActions: EndActions, db: DB, win: BrowserWindow): Promise<void> {
  const log = (...a: unknown[]): void => console.log('[smoke]', ...a)
  await library.rescan()
  const show = library.getSnapshot().shows[0]
  if (!show) throw new Error('no show')
  const [e1] = library.getShow(show.key)!.episodes
  saveSettings(db, { confirmTrash: false, countdownSeconds: 3 })
  library.setShowPrefs(show.key, { endAction: 'trash' })
  endActions.on("state", (s: TrashState) => log('trash state', JSON.stringify({ undo: s.undo, notice: s.notice?.text, folders: s.folders.map((f) => f.name) })))
  const key = (cmd: string): void => player.debugMpv!.send('script-message', 'myflix', cmd)

  await player.play({ kind: 'episode', episodeId: e1.id }, { fromStart: true })
  await wait(1500)
  const mpv = player.debugMpv!
  mpv.send('seek', 4, 'absolute')
  await wait(800)
  key('intro')
  await wait(400)
  log('marking after first i', player.state.intro.marking)
  mpv.send('seek', 12, 'absolute')
  await wait(800)
  key('intro')
  await wait(400)
  log('intro saved', JSON.stringify(library.getShowPrefs(show.key).intro))

  // end of E01 -> countdown -> E02 in the same mpv -> E01 is released and trashed
  mpv.send('seek', 28, 'absolute')
  await wait(9000)
  log('now playing', player.state.subtitle)
  mpv.send('seek', 3, 'absolute')
  await wait(1500)
  log('E02 at 3 s: canSkip', player.state.intro.canSkip)
  player.skipIntro()
  await wait(800)
  log('after skip, position', Math.round((await mpv.get<number>('time-pos')) ?? -1), '(expected ~12)')
  await wait(3000)
  const path1 = e1.files[0].path
  const { existsSync } = await import('node:fs')
  log('E01 file still there?', existsSync(path1))
  const shot = process.env.MYFLIX_SCREENSHOT
  if (shot) {
    await win.webContents.executeJavaScript(`document.querySelector('.hero .btn:not(.btn-primary)')?.click()`).catch(() => undefined)
    await wait(1500)
    writeFileSync(shot, (await win.webContents.capturePage()).toPNG())
  }
  await endActions.undo()
  await wait(500)
  log('E01 back after undo?', existsSync(path1))
  player.stop()
  await wait(2000)
}

/**
 * MYFLIX_TMDB_FAKE=dir (dev only): answers like TMDB without any network, images
 * read from `dir` (poster.jpg, backdrop.jpg, still.jpg). To check the UI without a key.
 */
export function fakeTmdb(dir: string): {
  fetch: (url: string) => Promise<{ status: number; headers: { get(): null }; json(): Promise<unknown> }>
  fetchImage: (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>
} {
  const ok = (body: unknown): { status: number; headers: { get(): null }; json(): Promise<unknown> } => ({ status: 200, headers: { get: () => null }, json: async () => body })
  const idOf = (s: string): number => 1000 + [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 100000, 7)
  return {
    fetch: async (url) => {
      const u = new URL(url)
      const p = u.pathname.replace(/^\/3/, '')
      const q = u.searchParams.get('query') ?? ''
      if (p === '/configuration') return ok({})
      if (p === '/search/tv' || p === '/search/movie') {
        return ok({ results: [{ id: idOf(q), name: q, title: q, first_air_date: '2010-01-01', release_date: '2010-01-01', overview: `Résumé de ${q} (faux TMDB).`, poster_path: '/poster.jpg', popularity: 10 }] })
      }
      const season = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(p)
      if (season) {
        return ok({
          season_number: Number(season[2]),
          episodes: Array.from({ length: 30 }, (_, i) => ({ episode_number: i + 1, name: `Titre officiel ${i + 1}`, overview: `Ce qui se passe dans l’épisode ${i + 1}.`, still_path: '/still.jpg', runtime: 22 }))
        })
      }
      const details = /^\/(tv|movie)\/(\d+)$/.exec(p)
      if (details) {
        return ok({
          id: Number(details[2]),
          name: 'Test Show',
          title: 'Test Show',
          overview: 'Une série de test pour vérifier l’affichage des fiches : affiche, fond, résumé, genres et note viennent du faux TMDB local.',
          genres: [{ id: 1, name: 'Comédie' }, { id: 2, name: 'Drame' }],
          vote_average: 7.84,
          vote_count: 120,
          first_air_date: '2010-01-01',
          poster_path: '/poster.jpg',
          backdrop_path: '/backdrop.jpg',
          episode_run_time: [22]
        })
      }
      return { status: 404, headers: { get: () => null }, json: async () => ({}) }
    },
    fetchImage: async (url) => {
      const { readFile } = await import('node:fs/promises')
      const name = url.split('/').pop()!
      try {
        const buf = await readFile(`${dir}/${name}`)
        return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer }
      } catch {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
      }
    }
  }
}

/** The video window moved or put fullscreen: Myflix comes back at that place. Needs a visible mpv. */
async function smokeWindow(library: LibraryService, player: PlayerController, win: BrowserWindow): Promise<void> {
  await library.rescan()
  for (let i = 0; i < 40 && !library.getSnapshot().shows.length; i++) await wait(250)
  const show = library.getSnapshot().shows[0]
  const ep = show && library.getShow(show.key)!.episodes.find((e) => e.available)
  if (!ep) throw new Error('no episode')
  const log = (what: string): void =>
    console.log(`[smoke] ${what}: myflix ${JSON.stringify(win.getBounds())} fullscreen=${win.isFullScreen()}`)
  const closed = (): Promise<void> => {
    console.log(`[smoke]   video window: ${JSON.stringify(player.windowRestore(win.isFullScreen()))}`)
    return new Promise((r) => player.once('closed', () => setTimeout(r, 1500)))
  }
  const play = async (): Promise<void> => {
    await player.play({ kind: 'episode', episodeId: ep.id }, { fromStart: true })
    await wait(2500)
  }
  win.setBounds({ x: 200, y: 120, width: 1000, height: 640 })
  await wait(500)
  log('start')
  // 1. moved and resized (mpv counts in pixels: Retina, 2 per point)
  await play()
  await player.debugMpv!.set('geometry', '2400x1500+80+200')
  await wait(2000)
  let done = closed()
  player.stop()
  await done
  log('1 after moved video (expect the video window, 1200x750)')
  // 2 and 3, several rounds (MYFLIX_SMOKE_WINDOW=5): fullscreen in the video, then back to a window
  const rounds = Math.max(1, Number(process.env.MYFLIX_SMOKE_WINDOW) || 1)
  for (let i = 1; i <= rounds; i++) {
    await play()
    await player.debugMpv!.set('fullscreen', true)
    await wait(3000)
    let done2 = closed()
    player.stop()
    await done2
    await wait(3000)
    log(`round ${i}/2 after fullscreen video (expect fullscreen=true)`)
    await play() // starts fullscreen, like Myflix
    await player.debugMpv!.set('fullscreen', false)
    await wait(3000)
    await player.debugMpv!.set('geometry', '2200x1400+300+300')
    await wait(2000)
    done2 = closed()
    player.stop()
    await done2
    await wait(3000)
    log(`round ${i}/3 after window again (expect fullscreen=false, 1100x700)`)
  }
}

/** Name of the app in front (lsappinfo: no permission needed). */
function frontApp(): string {
  try {
    const asn = execFileSync('/usr/bin/lsappinfo', ['front']).toString().trim()
    const info = execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'name', asn]).toString()
    return /"([^"]*)"/.exec(info)?.[1] ?? info.trim()
  } catch {
    return '?'
  }
}

/** Back to Myflix from another app while a video plays: the video must be in front. */
async function smokeCmdTab(library: LibraryService, player: PlayerController, win: BrowserWindow): Promise<void> {
  await library.rescan()
  for (let i = 0; i < 40 && !library.getSnapshot().shows.length; i++) await wait(250)
  const show = library.getSnapshot().shows[0]
  const ep = show && library.getShow(show.key)!.episodes.find((e) => e.available)
  if (!ep) throw new Error('no episode')
  await player.play({ kind: 'episode', episodeId: ep.id }, { fromStart: true })
  await wait(3000)
  player.debugMpv!.set('pause', true)
  console.log(`[smoke] playing: front=${frontApp()}`)
  let closedOrReleased = 0
  player.on('closed', () => closedOrReleased++)
  player.on('released', () => closedOrReleased++)
  const rounds = Math.max(1, Number(process.env.MYFLIX_SMOKE_CMDTAB) || 1)
  for (let i = 1; i <= rounds; i++) {
    execFileSync('/usr/bin/open', ['-a', 'Finder'])
    await wait(1500)
    const before = frontApp()
    app.focus({ steal: true }) // like Cmd-Tab to Myflix
    await wait(2000)
    console.log(`[smoke] round ${i}: before=${before} after=${frontApp()} active=${player.active} (expect Myflix, video still open)`)
    if (i === 1 && process.env.MYFLIX_SMOKE_SHOT) writeFileSync(process.env.MYFLIX_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG())
    const pid = player.debugMpv?.pid
    const pos = player.state.position
    await player.reopen() // "Revenir à la vidéo"
    await wait(3000)
    console.log(`[smoke] round ${i}: reopened front=${frontApp()} newMpv=${player.debugMpv?.pid !== pid} pos ${pos.toFixed(1)} -> ${player.state.position.toFixed(1)} closed/released=${closedOrReleased} (expect mpv, true, about the same, 0)`)
    player.debugMpv!.set('pause', true)
  }
  const done = new Promise((r) => player.once('closed', r))
  player.stop()
  await done
}
