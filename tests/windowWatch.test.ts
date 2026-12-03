import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { MpvWindowTracker, parseFrame, restorePlan, watchMpvWindow, type Rect } from '../src/main/player/windowWatch'

const A: Rect = { x: 200, y: 120, width: 1000, height: 640 }
const B: Rect = { x: 40, y: 60, width: 800, height: 500 }

describe('parseFrame', () => {
  it('reads the lines of the script', () => {
    expect(parseFrame('{"x":200,"y":120.4,"width":1000,"height":640}\n')).toEqual(A)
    expect(parseFrame('null')).toBeNull()
  })
  it('ignores anything else', () => {
    expect(parseFrame('')).toBeUndefined()
    expect(parseFrame('execution error: x')).toBeUndefined()
    expect(parseFrame('{"x":1,"y":2,"width":0,"height":5}')).toBeUndefined()
    expect(parseFrame('{"x":"1","y":2,"width":3,"height":5}')).toBeUndefined()
  })
})

describe('MpvWindowTracker', () => {
  it('keeps the last place of the window', () => {
    const t = new MpvWindowTracker()
    t.frame(A, 0)
    t.frame(null, 100) // minimised or another Space: the place stays
    t.frame(B, 5000)
    expect(t.windowed).toEqual(B)
  })
  it('a frame seen while fullscreen, or during the animation, is not a place', () => {
    const t = new MpvWindowTracker()
    t.setFullscreen(false, 0)
    t.frame(A, 0)
    t.frame({ x: 100, y: 60, width: 1200, height: 800 }, 9500) // growing towards fullscreen
    t.setFullscreen(true, 10_000)
    t.frame({ x: 0, y: 0, width: 1470, height: 956 }, 10_500)
    expect(t.windowed).toEqual(A)
    expect(t.fullscreen).toBe(true)
  })
  it('back to a window: the new place counts', () => {
    const t = new MpvWindowTracker()
    t.setFullscreen(true, 0)
    t.frame({ x: 0, y: 0, width: 1470, height: 956 }, 100)
    expect(t.windowed).toBeNull()
    t.setFullscreen(false, 5000)
    t.frame(B, 6000)
    expect(t.windowed).toEqual(B)
  })
})

describe('restorePlan', () => {
  it('nothing known: Myflix stays as it was', () => {
    expect(restorePlan({ fullscreen: null, windowed: null }, false)).toBeNull()
    expect(restorePlan({ fullscreen: true, windowed: null }, true)).toBeNull()
  })
  it('moved or resized: Myflix comes back at that place', () => {
    expect(restorePlan({ fullscreen: false, windowed: B }, false)).toEqual({ fullscreen: false, bounds: B })
  })
  it('follows fullscreen both ways', () => {
    expect(restorePlan({ fullscreen: true, windowed: A }, false)).toEqual({ fullscreen: true, bounds: A })
    expect(restorePlan({ fullscreen: false, windowed: B }, true)).toEqual({ fullscreen: false, bounds: B })
    expect(restorePlan({ fullscreen: false, windowed: null }, true)).toEqual({ fullscreen: false, bounds: null })
  })
})

describe.skipIf(process.platform !== 'darwin')('watchMpvWindow (macOS)', () => {
  it('a process without window: says so, then stops with it', async () => {
    const proc = spawn('/bin/sleep', ['1'])
    const seen: (Rect | null)[] = []
    const stop = watchMpvWindow(proc.pid!, (f) => seen.push(f))
    await new Promise((r) => proc.on('exit', r))
    await new Promise((r) => setTimeout(r, 1500))
    stop()
    expect(seen).toEqual([null])
  }, 10_000)
})
