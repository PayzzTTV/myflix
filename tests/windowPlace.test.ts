import { describe, expect, it } from 'vitest'
import { mpvWindowArgs, type WindowFrame } from '../src/main/player/windowPlace'

const retina = { label: 'Built-in Retina Display', x: 0, y: 0, scaleFactor: 2 }
const frame = (over: Partial<WindowFrame> = {}): WindowFrame => ({ x: 200, y: 120, width: 1000, height: 640, fullscreen: false, display: retina, ...over })

describe('mpv window over the Myflix window', () => {
  it('opens at the same place and size, in screen pixels, without a Dock icon', () => {
    expect(mpvWindowArgs('darwin', frame())).toEqual([
      '--macos-app-activation-policy=accessory',
      '--geometry=2000x1280+400+240',
      '--macos-geometry-calculation=whole',
      '--auto-window-resize=no',
      '--keepaspect-window=no',
      '--screen-name=Built-in Retina Display',
      '--fs-screen-name=Built-in Retina Display'
    ])
  })

  it('counts from the corner of the screen Myflix is on', () => {
    const args = mpvWindowArgs('darwin', frame({ x: 1600, y: -900, display: { label: 'DELL U2720Q', x: 1470, y: -1080, scaleFactor: 1 } }))
    expect(args).toContain('--geometry=1000x640+130+180')
    expect(args).toContain('--screen-name=DELL U2720Q')
  })

  it('goes fullscreen when Myflix is', () => {
    expect(mpvWindowArgs('darwin', frame({ fullscreen: true }))).toContain('--fullscreen')
    expect(mpvWindowArgs('darwin', frame())).not.toContain('--fullscreen')
  })

  it('keeps the old behaviour without a Myflix window, and on Windows', () => {
    expect(mpvWindowArgs('darwin', null)).toEqual(['--macos-app-activation-policy=accessory', '--autofit-larger=90%x90%'])
    expect(mpvWindowArgs('win32', frame())).toEqual(['--autofit-larger=90%x90%'])
  })
})
