import { describe, expect, it } from 'vitest'
import { setFullScreenSure, type FullscreenWindow } from '../src/main/windowFullscreen'

/** A window that drops the first `drop` requests, like macOS during a Space animation. */
function fakeWindow(drop: number, fs = false): FullscreenWindow & { requests: number } {
  return {
    requests: 0,
    isFullScreen: () => fs,
    isDestroyed: () => false,
    setFullScreen(on: boolean) {
      this.requests++
      if (this.requests > drop) fs = on
    }
  }
}

describe('setFullScreenSure', () => {
  it('already in the right state: asks nothing', async () => {
    const w = fakeWindow(0, true)
    expect(await setFullScreenSure(w, true, { checkMs: 5 })).toBe(0)
    expect(w.requests).toBe(0)
  })
  it('a dropped request is asked again', async () => {
    const w = fakeWindow(1)
    expect(await setFullScreenSure(w, true, { checkMs: 5 })).toBe(2)
    expect(w.isFullScreen()).toBe(true)
  })
  it('works both ways', async () => {
    const w = fakeWindow(0, true)
    expect(await setFullScreenSure(w, false, { checkMs: 5 })).toBe(1)
    expect(w.isFullScreen()).toBe(false)
  })
  it('gives up after a few tries', async () => {
    const w = fakeWindow(99)
    expect(await setFullScreenSure(w, true, { checkMs: 5, tries: 3 })).toBe(-1)
    expect(w.requests).toBe(3)
  })
})
