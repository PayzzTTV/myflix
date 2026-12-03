/**
 * Audio fingerprint of the start of an episode, used to find the intro: the
 * passage two episodes of a show have in common.
 *
 * Classic "sub-fingerprint" method (Haitsma & Kalker): the sound is cut in short
 * overlapping frames, each frame's spectrum is split into 33 bands, and each of
 * the 32 bits says whether the energy difference between two neighbouring bands
 * grew or shrank since the previous frame. The same music gives (nearly) the
 * same bits, whatever the volume or the encoder.
 */

/** Mono PCM rate asked from mpv: plenty for 300–2000 Hz, small to process. */
export const SAMPLE_RATE = 5512
const N = 1024 // FFT size (0.19 s)
const HOP = 256 // one frame every 46 ms
const BANDS = 33
const F_MIN = 300
const F_MAX = 2000
/** Below this mean level (about -54 dBFS) a frame is silence: never a match. */
const SILENCE = (32768 * 0.002) ** 2

export interface AudioPrint {
  /** seconds between two frames */
  hop: number
  /** length of the analysed sound, in seconds */
  seconds: number
  bits: Uint32Array
  /** 1: silent frame (no meaningful bits) */
  silent: Uint8Array
}

// --- radix-2 FFT tables -----------------------------------------------------

const LOG2N = Math.log2(N)
const REV = new Uint16Array(N)
for (let i = 0; i < N; i++) {
  let r = 0
  for (let b = 0; b < LOG2N; b++) r |= ((i >> b) & 1) << (LOG2N - 1 - b)
  REV[i] = r
}
const COS = new Float64Array(N / 2)
const SIN = new Float64Array(N / 2)
for (let i = 0; i < N / 2; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N)
  SIN[i] = -Math.sin((2 * Math.PI * i) / N)
}
const WINDOW = new Float64Array(N)
for (let i = 0; i < N; i++) WINDOW[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)) // Hann

const EDGES: number[] = []
for (let k = 0; k <= BANDS; k++) {
  const f = F_MIN * (F_MAX / F_MIN) ** (k / BANDS)
  EDGES.push(Math.round((f * N) / SAMPLE_RATE))
}

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N; i++) {
    const j = REV[i]
    if (j > i) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    const step = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * step]
        const wi = SIN[k * step]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

/**
 * Fingerprint of mono 16-bit PCM at SAMPLE_RATE. Works in slices and yields to
 * the event loop between them, so the app stays responsive.
 */
export async function fingerprint(pcm: Int16Array, framesPerSlice = 600): Promise<AudioPrint> {
  const frames = pcm.length >= N ? Math.floor((pcm.length - N) / HOP) + 1 : 0
  const bits = new Uint32Array(frames)
  const silent = new Uint8Array(frames)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  let prev = new Float64Array(BANDS)
  let cur = new Float64Array(BANDS)
  for (let n = 0; n < frames; n++) {
    if (n > 0 && n % framesPerSlice === 0) await new Promise((r) => setImmediate(r))
    const off = n * HOP
    let energy = 0
    for (let i = 0; i < N; i++) {
      const x = pcm[off + i]
      energy += x * x
      re[i] = x * WINDOW[i]
      im[i] = 0
    }
    fft(re, im)
    for (let m = 0; m < BANDS; m++) {
      let e = 0
      for (let k = EDGES[m]; k < EDGES[m + 1]; k++) e += re[k] * re[k] + im[k] * im[k]
      cur[m] = e
    }
    silent[n] = n === 0 || energy / N < SILENCE ? 1 : 0
    if (n > 0) {
      let v = 0
      for (let m = 0; m < 32; m++) {
        const d = cur[m] - cur[m + 1] - (prev[m] - prev[m + 1])
        if (d > 0) v |= 1 << m
      }
      bits[n] = v >>> 0
    }
    const t = prev
    prev = cur
    cur = t
  }
  return { hop: HOP / SAMPLE_RATE, seconds: pcm.length / SAMPLE_RATE, bits, silent }
}
