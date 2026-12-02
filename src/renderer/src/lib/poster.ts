/** Deterministic two-tone palette for a generated poster, derived from the title. */
export function posterColors(title: string): { a: string; b: string; ink: string } {
  let h = 2166136261
  for (const ch of title) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const hue = Math.abs(h) % 360
  const shift = 28 + (Math.abs(h >> 9) % 50)
  return {
    a: `hsl(${hue} 46% 30%)`,
    b: `hsl(${(hue + shift) % 360} 52% 13%)`,
    ink: `hsl(${hue} 60% 92%)`
  }
}
