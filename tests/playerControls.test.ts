import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

function mpvPath(): string | null {
  for (const p of ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv']) if (existsSync(p)) return p
  try {
    return execFileSync('which', ['mpv']).toString().trim() || null
  } catch {
    return null
  }
}
const MPV = mpvPath()
const RES = resolve(__dirname, '../resources/mpv')

describe.skipIf(!MPV)('player controls (myflix_ui.lua), clicked without a window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'myflix-controls-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('play/pause, progress bar, +10 s, subtitles menu, video clicks, skip and close', () => {
    const video = join(dir, 'clip.mkv')
    // a 60 s test video made by mpv itself (no other tool needed)
    execFileSync(MPV!, ['--no-config', '--really-quiet', 'av://lavfi:testsrc2=duration=60:size=1920x1080:rate=2', '--audio-file=av://lavfi:sine=frequency=300:duration=60', `--o=${video}`, '--ovc=mpeg4', '--ovcopts=q=31', '--oac=flac'])
    const subs = join(dir, 'clip.fr.srt')
    writeFileSync(subs, '1\n00:00:01,000 --> 00:00:59,000\nBonjour\n')
    const log = execFileSync(
      MPV!,
      ['--no-config', '--vo=null', '--ao=null', '--force-window=no', '--start=20', '--osc=no', `--sub-file=${subs}`, '--sid=no',
        `--input-conf=${join(RES, 'input.conf')}`, `--script=${join(RES, 'myflix_ui.lua')}`,
        `--script=${resolve(__dirname, 'fixtures/mpv-controls-probe.lua')}`, video],
      { timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }
    ).toString()
    const results: string[] = []
    for (const m of log.matchAll(/RESULT (\S+)=(.*)/g)) results.push(`${m[1]}=${m[2].trim()}`)
    const get = (k: string): string | undefined => results.find((r) => r.startsWith(`${k}=`))?.slice(k.length + 1)
    expect(get('pause_after_button')).toBe('yes')
    expect(get('pause_after_button2')).toBe('no')
    expect(Math.abs(Number(get('pos_after_bar')) - 30)).toBeLessThanOrEqual(2)
    expect(Number(get('pos_after_fwd')) - Number(get('pos_after_bar'))).toBeGreaterThanOrEqual(9)
    expect(get('sid_after_off')).toBe('no')
    expect(get('sid_after_pick')).toBe('1')
    expect(get('pause_after_video')).toBe('no')
    expect(get('fullscreen_after_double')).toBe('yes')
    expect(get('pause_after_double')).toBe('no')
    expect(results.filter((r) => r.startsWith('message='))).toEqual(['message=intro', 'message=stop'])
  }, 90_000)

  it('shows a picture of the video over the progress bar, read by a second mpv', () => {
    const video = join(dir, 'clip.mkv') // made by the test above
    const thumbs = mkdtempSync(join(dir, 'thumbs-'))
    const log = execFileSync(
      MPV!,
      ['--no-config', '--vo=null', '--ao=null', '--force-window=no', '--start=5', '--osc=no',
        `--input-conf=${join(RES, 'input.conf')}`, `--script=${join(RES, 'myflix_ui.lua')}`,
        `--script=${resolve(__dirname, 'fixtures/mpv-thumbs-probe.lua')}`,
        `--script-opts=probe-thumbs=${thumbs}`, `--script-opts-append=myflix_ui-thumbs=${thumbs}`, `--script-opts-append=myflix_ui-mpv=${MPV}`, video],
      { timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }
    ).toString()
    const get = (k: string): string | undefined => log.match(new RegExp(`RESULT ${k}=(.*)`))?.[1].trim()
    expect(get('first')).toBe('1.bgra')
    // 1080p window: 260 x 146 pixels, 4 bytes each, nothing half written
    expect(Number(get('first_bytes'))).toBe(260 * 146 * 4)
    expect(get('second')).toBe('1.bgra,2.bgra')
  }, 90_000)
})

