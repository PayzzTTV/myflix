import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { TMDB_IMAGES } from './client'

// TMDB artwork, downloaded once into userData and served to the UI through the
// local "myflix-img:" protocol (no network port; the page never loads remote URLs).

export const IMAGE_SIZES = ['w185', 'w300', 'w342', 'w500', 'w780', 'w1280'] as const
export type ImageSize = (typeof IMAGE_SIZES)[number]
const RX_FILE = /^[A-Za-z0-9_-]{4,80}\.(jpg|jpeg|png)$/

export type ImageFetch = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>

export function isValidImageRequest(size: string, file: string): size is ImageSize {
  return (IMAGE_SIZES as readonly string[]).includes(size) && RX_FILE.test(file)
}

/** "/abc.jpg" (TMDB path) -> URL the UI can load. */
export function imageUrl(path: string, size: ImageSize): string {
  return `myflix-img://tmdb/${size}/${path.replace(/^\//, '')}`
}

export class ImageCache {
  private inflight = new Map<string, Promise<string | null>>()
  private running = 0
  private queue: (() => void)[] = []

  constructor(
    private readonly dir: string,
    /** downloads only happen while a TMDB key is configured */
    private readonly enabled: () => boolean,
    private readonly fetchImpl: ImageFetch = (url) => fetch(url, { signal: AbortSignal.timeout(20_000) })
  ) {}

  /** Local file for a TMDB image, downloading it the first time. Null if unavailable. */
  async file(size: string, name: string): Promise<string | null> {
    if (!isValidImageRequest(size, name)) return null
    const target = join(this.dir, size, name)
    try {
      await fs.access(target)
      return target
    } catch {
      /* not cached yet */
    }
    if (!this.enabled()) return null
    const key = `${size}/${name}`
    let p = this.inflight.get(key)
    if (!p) {
      p = this.download(size, name, target).finally(() => this.inflight.delete(key))
      this.inflight.set(key, p)
    }
    return p
  }

  private async download(size: string, name: string, target: string): Promise<string | null> {
    while (this.running >= 4) await new Promise<void>((r) => this.queue.push(r))
    this.running++
    try {
      const res = await this.fetchImpl(`${TMDB_IMAGES}/${size}/${name}`)
      if (!res.ok) return null
      const buf = Buffer.from(await res.arrayBuffer())
      await fs.mkdir(join(this.dir, size), { recursive: true })
      const tmp = `${target}.${process.pid}.part`
      await fs.writeFile(tmp, buf)
      await fs.rename(tmp, target)
      return target
    } catch {
      return null
    } finally {
      this.running--
      this.queue.shift()?.()
    }
  }
}
