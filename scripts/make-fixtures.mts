// Usage: node scripts/make-fixtures.mts [target-dir]   (default: ./fixtures-library)
import { closeSync, mkdirSync, openSync, ftruncateSync, utimesSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { FIXTURE_TREE } from '../tests/fixtureTree.ts'

export function makeFixtures(target: string): void {
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000)
  for (const f of FIXTURE_TREE) {
    const full = join(target, f.path)
    mkdirSync(dirname(full), { recursive: true })
    const fd = openSync(full, 'w')
    ftruncateSync(fd, Math.round(f.mb * 1024 * 1024)) // sparse file
    closeSync(fd)
    if (!f.fresh) utimesSync(full, yesterday, yesterday)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const target = resolve(process.argv[2] ?? 'fixtures-library')
  makeFixtures(target)
  console.log(`Fixtures created in ${target}`)
}
