import { app, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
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
  mpv.send('seek', duration - 3, 'absolute')
  await wait(2000)
  log('countdown after eof', player.state.countdown)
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
