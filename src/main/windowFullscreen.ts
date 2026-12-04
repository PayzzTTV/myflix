/**
 * Puts a window in or out of fullscreen, and checks that it happened. When the
 * video closes from its own fullscreen, macOS is still animating its Space away
 * and may drop the request (seen on a Mac: Myflix stayed in a window): it is
 * then asked again.
 */

export interface FullscreenWindow {
  isFullScreen(): boolean
  setFullScreen(on: boolean): void
  isDestroyed(): boolean
}

/** Time given to macOS to start the change before asking again, and how many times. */
const CHECK_MS = 1200
const TRIES = 3

/** Resolves with the number of requests it took (0: already so; -1: never happened). */
export function setFullScreenSure(
  w: FullscreenWindow,
  on: boolean,
  opts: { checkMs?: number; tries?: number } = {}
): Promise<number> {
  const checkMs = opts.checkMs ?? CHECK_MS
  const tries = opts.tries ?? TRIES
  return new Promise((resolve) => {
    let asked = 0
    const step = (): void => {
      if (w.isDestroyed()) return resolve(-1)
      if (w.isFullScreen() === on) return resolve(asked)
      if (asked >= tries) return resolve(-1)
      asked++
      w.setFullScreen(on)
      setTimeout(step, checkMs)
    }
    step()
  })
}
