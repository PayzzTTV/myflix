import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { bundledMpv, bundledVulkanDriver, mpvCandidates } from '../platform/mpvLocate'

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** winget "portable" installs land in a versioned folder: …\WinGet\Packages\shinchiro.mpv_<id>\mpv.exe */
function wingetPackages(): string[] {
  const local = process.env.LOCALAPPDATA
  if (process.platform !== 'win32' || !local) return []
  const dir = join(local, 'Microsoft', 'WinGet', 'Packages')
  try {
    return readdirSync(dir)
      .filter((n) => /mpv/i.test(n))
      .map((n) => join(dir, n, 'mpv.exe'))
  } catch {
    return []
  }
}

/**
 * Finds the mpv binary: the one the user picked, else a usual install location
 * (Homebrew on macOS; winget, Scoop, Chocolatey, Program Files or PATH on Windows),
 * else the copy carried inside Myflix.app (macOS).
 */
export function findMpv(chosen?: string | null): string | null {
  const env = process.env.MYFLIX_MPV_PATH
  if (env && !process.env.MYFLIX_PACKAGED && isFile(env)) return env
  if (chosen && isFile(chosen)) return chosen
  const bundled = bundledMpv(process.platform, process.resourcesPath)
  return [...mpvCandidates(process.platform, process.env), ...wingetPackages(), ...(bundled ? [bundled] : [])].find(isFile) ?? null
}

/** Environment for mpv; the copy carried by Myflix gets its own Vulkan driver (MoltenVK). */
export function mpvEnv(mpvPath: string): NodeJS.ProcessEnv {
  if (process.platform !== 'darwin') return process.env
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}` }
  const driver = bundledVulkanDriver(mpvPath)
  if (isFile(driver)) {
    env.VK_DRIVER_FILES = driver
    env.VK_ICD_FILENAMES = driver // older name of the same setting
  }
  return env
}

export interface MpvEvent {
  event: string
  name?: string
  data?: unknown
  reason?: string
  args?: string[]
  [k: string]: unknown
}

/**
 * One mpv process driven through its JSON IPC (a Unix socket, not a network port).
 * Emits: 'event' (MpvEvent), 'exit' (code: number | null).
 */
export class MpvProcess extends EventEmitter {
  private socket: net.Socket | null = null
  private buffer = ''
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private exited = false

  private constructor(
    private readonly proc: ChildProcess,
    private readonly socketPath: string
  ) {
    super()
    proc.on('exit', (code) => this.handleExit(code))
    proc.on('error', () => this.handleExit(-1))
  }

  static async start(mpvPath: string, args: string[], socketPath: string): Promise<MpvProcess> {
    // A stale Unix socket from a crash would block mpv; Windows named pipes vanish on their own.
    if (process.platform !== 'win32' && existsSync(socketPath)) unlinkSync(socketPath)
    const env = mpvEnv(mpvPath)
    const proc = spawn(mpvPath, [`--input-ipc-server=${socketPath}`, ...args], { stdio: 'ignore', env, windowsHide: false })
    const mpv = new MpvProcess(proc, socketPath)
    await mpv.connect()
    return mpv
  }

  private async connect(): Promise<void> {
    const deadline = Date.now() + 8000
    for (;;) {
      if (this.exited) throw new Error('mpv s’est arrêté au démarrage.')
      try {
        await new Promise<void>((resolve, reject) => {
          const s = net.createConnection(this.socketPath)
          s.once('connect', () => {
            this.socket = s
            resolve()
          })
          s.once('error', reject)
        })
        break
      } catch {
        if (Date.now() > deadline) throw new Error('Impossible de se connecter à mpv.')
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    this.socket!.setEncoding('utf8')
    this.socket!.on('data', (chunk: string) => this.onData(chunk))
    this.socket!.on('close', () => (this.socket = null))
    this.socket!.on('error', () => undefined)
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    let nl: number
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim()
      this.buffer = this.buffer.slice(nl + 1)
      if (!line) continue
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      if (typeof msg.request_id === 'number' && this.pending.has(msg.request_id)) {
        const p = this.pending.get(msg.request_id)!
        this.pending.delete(msg.request_id)
        if (msg.error === 'success') p.resolve(msg.data)
        else p.reject(new Error(String(msg.error)))
      } else if (typeof msg.event === 'string') {
        this.emit('event', msg as MpvEvent)
      }
    }
  }

  private handleExit(code: number | null): void {
    if (this.exited) return
    this.exited = true
    for (const p of this.pending.values()) p.reject(new Error('mpv fermé'))
    this.pending.clear()
    this.socket?.destroy()
    try {
      if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    } catch {
      /* ignore */
    }
    this.emit('exit', code)
  }

  get alive(): boolean {
    return !this.exited
  }

  get pid(): number | undefined {
    return this.proc.pid
  }

  command(...args: unknown[]): Promise<unknown> {
    if (this.exited || !this.socket) return Promise.reject(new Error('mpv n’est pas lancé'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.socket!.write(JSON.stringify({ command: args, request_id: id }) + '\n')
    })
  }

  /** Fire-and-forget command (errors ignored). */
  send(...args: unknown[]): void {
    this.command(...args).catch(() => undefined)
  }

  observe(name: string): void {
    this.send('observe_property', this.nextId, name)
  }

  get<T>(name: string): Promise<T> {
    return this.command('get_property', name) as Promise<T>
  }

  set(name: string, value: unknown): void {
    this.send('set_property', name, value)
  }

  osd(text: string, ms = 2000): void {
    this.send('show-text', text, ms)
  }

  quit(): void {
    if (this.exited) return
    this.send('quit')
    setTimeout(() => {
      if (!this.exited) this.proc.kill('SIGTERM')
    }, 1500)
  }
}
