import nodePath from 'node:path'

// Where an installed mpv can be found, per OS. Pure functions (tested on any OS).

export type Env = Record<string, string | undefined>

/** Ordered list of places to look for mpv. */
export function mpvCandidates(platform: string, env: Env): string[] {
  if (platform === 'win32') {
    const w = nodePath.win32
    const out: string[] = []
    const add = (dir: string | undefined, ...rest: string[]): void => {
      if (dir) out.push(w.join(dir, ...rest))
    }
    const local = env.LOCALAPPDATA
    add(local, 'Microsoft', 'WinGet', 'Links', 'mpv.exe') // winget (portable packages)
    add(env.ProgramFiles, 'mpv', 'mpv.exe') // installers
    add(env['ProgramFiles(x86)'], 'mpv', 'mpv.exe')
    add(local, 'Programs', 'mpv', 'mpv.exe')
    add(env.SCOOP, 'shims', 'mpv.exe') // Scoop
    add(env.USERPROFILE, 'scoop', 'shims', 'mpv.exe')
    add(env.ChocolateyInstall ?? 'C:\\ProgramData\\chocolatey', 'bin', 'mpv.exe') // Chocolatey
    for (const dir of (env.PATH ?? env.Path ?? '').split(';')) if (dir.trim()) add(dir.trim(), 'mpv.exe')
    return [...new Set(out)]
  }
  return [
    '/opt/homebrew/bin/mpv', // Homebrew, Apple Silicon
    '/usr/local/bin/mpv', // Homebrew, Intel
    '/Applications/mpv.app/Contents/MacOS/mpv' // app downloaded from mpv.io
  ]
}

/** A file the user picked as "mpv": only the mpv executable itself is accepted. */
export function looksLikeMpv(path: string, platform: string): boolean {
  const base = (platform === 'win32' ? nodePath.win32 : nodePath.posix).basename(path)
  return platform === 'win32' ? /^mpv\.exe$/i.test(base) : base === 'mpv'
}

/** Named pipe on Windows, Unix socket elsewhere (never a network port). */
export function mpvIpcPath(platform: string, pid: number, tmp: string): string {
  return platform === 'win32' ? `\\\\.\\pipe\\myflix-mpv-${pid}` : nodePath.posix.join(tmp, `myflix-mpv-${pid}.sock`)
}

/** mpv carried inside Myflix.app (scripts/bundle-mpv.mjs): used when no mpv is installed. */
export function bundledMpv(platform: string, resourcesPath: string | undefined): string | null {
  if (platform !== 'darwin' || !resourcesPath) return null
  return nodePath.posix.join(resourcesPath, 'mpv-bin', 'bin', 'mpv')
}

/**
 * Vulkan driver file (MoltenVK) that goes with a copy of mpv made by
 * scripts/bundle-mpv.mjs (…/bin/mpv → …/share/vulkan/icd.d/MoltenVK_icd.json).
 */
export function bundledVulkanDriver(mpvPath: string): string {
  const p = nodePath.posix
  return p.join(p.dirname(p.dirname(mpvPath)), 'share', 'vulkan', 'icd.d', 'MoltenVK_icd.json')
}
