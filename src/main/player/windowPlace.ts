/**
 * Where the mpv window opens: exactly over the Myflix window (same size, same
 * place, same screen, fullscreen if Myflix is), so starting a video looks like
 * Myflix itself turning into the player. macOS only for now (Windows: tried on
 * a real PC first, see PLAN.md).
 */

export interface WindowFrame {
  /** Myflix window, in screen points (Electron coordinates: origin top-left of the main screen) */
  x: number
  y: number
  width: number
  height: number
  fullscreen: boolean
  /** the screen it is on */
  display: { label: string; x: number; y: number; scaleFactor: number }
}

export function mpvWindowArgs(platform: NodeJS.Platform, frame: WindowFrame | null): string[] {
  if (platform !== 'darwin') return ['--autofit-larger=90%x90%']
  // no Dock icon and not in Cmd-Tab: Myflix stays the only app (see index.ts, did-become-active)
  const args = ['--macos-app-activation-policy=accessory']
  if (!frame || !(frame.width > 0) || !(frame.height > 0)) return [...args, '--autofit-larger=90%x90%']
  // mpv counts in screen pixels, from the top-left corner of the whole screen (menu bar included)
  const sf = frame.display.scaleFactor > 0 ? frame.display.scaleFactor : 1
  const px = (v: number): number => Math.max(0, Math.round(v * sf))
  args.push(
    `--geometry=${px(frame.width)}x${px(frame.height)}+${px(frame.x - frame.display.x)}+${px(frame.y - frame.display.y)}`,
    '--macos-geometry-calculation=whole',
    // keep that size when the next episode starts, black bars rather than another shape
    '--auto-window-resize=no',
    '--keepaspect-window=no'
  )
  if (frame.display.label) args.push(`--screen-name=${frame.display.label}`, `--fs-screen-name=${frame.display.label}`)
  if (frame.fullscreen) args.push('--fullscreen')
  return args
}
