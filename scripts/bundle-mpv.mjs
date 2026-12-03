#!/usr/bin/env node
// Copies the mpv installed with Homebrew, with the libraries it needs, into
// build/mpv-mac-<arch>/ so that Myflix.app can carry its own video player
// (Contents/Resources/mpv-bin, added by scripts/after-pack.cjs).
//
// Nothing is downloaded: only the mpv already on this Mac is used. If mpv is
// missing, or built for another processor, the app is built without it and
// uses the mpv installed on the Mac, as before.
//
// Usage: node scripts/bundle-mpv.mjs [arm64|x64]
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, rmSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const arch = process.argv[2] ?? process.arch
const root = join(dirname(new URL(import.meta.url).pathname), '..')
const out = join(root, 'build', `mpv-mac-${arch}`)

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function skip(why) {
  rmSync(out, { recursive: true, force: true })
  console.log(`ℹ mpv ne sera pas inclus dans l'app (${why}) : Myflix utilisera le mpv installé sur le Mac.`)
  process.exit(0)
}

if (process.platform !== 'darwin') skip('construction hors macOS')
const prefix = arch === 'arm64' ? '/opt/homebrew' : '/usr/local'
const mpvLink = join(prefix, 'bin', 'mpv')
if (!existsSync(mpvLink)) skip(`pas de mpv Homebrew dans ${prefix}`)
const mpv = realpathSync(mpvLink)
const archs = run('lipo', ['-archs', mpv]).trim().split(/\s+/)
if (!archs.includes(arch === 'x64' ? 'x86_64' : 'arm64')) skip(`le mpv installé n'est pas ${arch}`)

/** Libraries a Mach-O file loads, outside the system (Homebrew or relative paths). */
function deps(file) {
  return run('otool', ['-L', file])
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(' (')[0])
    .filter((d) => d && !d.startsWith('/usr/lib/') && !d.startsWith('/System/'))
}

/** Where a referenced library really is. */
function resolveDep(ref, from) {
  if (ref.startsWith('/')) return realpathSync(ref)
  const name = basename(ref)
  for (const dir of [dirname(from), dirname(realpathSync(from)), join(prefix, 'lib')]) {
    const p = join(dir, name)
    if (existsSync(p)) return realpathSync(p)
  }
  throw new Error(`bibliothèque introuvable : ${ref} (pour ${from})`)
}

// Walk the dependency tree. Each library is stored under the name it is referenced by.
const libs = new Map() // real path -> file name in lib/
const refs = new Map() // file -> [{ ref, name }]
const todo = [mpv]
while (todo.length) {
  const file = todo.pop()
  const list = []
  for (const ref of deps(file)) {
    const real = resolveDep(ref, file)
    if (real === realpathSync(file)) continue // its own id
    let name = libs.get(real)
    if (!name) {
      name = basename(ref)
      libs.set(real, name)
      todo.push(real)
    }
    list.push({ ref, name })
  }
  refs.set(file, list)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'bin'), { recursive: true })
mkdirSync(join(out, 'lib'), { recursive: true })

const binOut = join(out, 'bin', 'mpv')
copyFileSync(mpv, binOut)
chmodSync(binOut, 0o755)
for (const [real, name] of libs) {
  const dest = join(out, 'lib', name)
  copyFileSync(real, dest)
  chmodSync(dest, 0o644)
}

// Point every reference at the copies, relative to the file that loads them.
for (const ref of refs.get(mpv)) run('install_name_tool', ['-change', ref.ref, `@executable_path/../lib/${ref.name}`, binOut])
for (const [real, name] of libs) {
  const dest = join(out, 'lib', name)
  run('install_name_tool', ['-id', `@loader_path/${name}`, dest])
  for (const ref of refs.get(real) ?? []) run('install_name_tool', ['-change', ref.ref, `@loader_path/${ref.name}`, dest])
}

// mpv draws the video with Vulkan; on a Mac, Vulkan goes through MoltenVK (on top of Metal),
// which the Vulkan loader finds through a small "driver" file. Carry both: Myflix points
// the loader at this file (VK_DRIVER_FILES) when it starts this copy of mpv.
const molten = join(prefix, 'lib', 'libMoltenVK.dylib')
if (!existsSync(molten)) skip('MoltenVK absent (brew install molten-vk)')
const moltenOut = join(out, 'lib', 'libMoltenVK.dylib')
copyFileSync(realpathSync(molten), moltenOut)
chmodSync(moltenOut, 0o644)
run('install_name_tool', ['-id', '@loader_path/libMoltenVK.dylib', moltenOut])
const left = deps(moltenOut).filter((d) => !d.startsWith('@'))
if (left.length) throw new Error(`MoltenVK dépend de ${left.join(', ')}`)
mkdirSync(join(out, 'share', 'vulkan', 'icd.d'), { recursive: true })
writeFileSync(
  join(out, 'share', 'vulkan', 'icd.d', 'MoltenVK_icd.json'),
  JSON.stringify({ file_format_version: '1.0.0', ICD: { library_path: '../../../lib/libMoltenVK.dylib', api_version: '1.4.0', is_portability_driver: true } }, null, 2) + '\n'
)

// Rewriting invalidates signatures, and Apple Silicon refuses unsigned code: sign again (ad hoc).
for (const name of readdirSync(join(out, 'lib'))) run('codesign', ['--force', '--sign', '-', join(out, 'lib', name)])
run('codesign', ['--force', '--sign', '-', binOut])

// Check: nothing left that points to Homebrew, and the copy starts.
for (const file of [binOut, ...readdirSync(join(out, 'lib')).map((n) => join(out, 'lib', n))]) {
  const left = deps(file).filter((d) => !d.startsWith('@'))
  if (left.length) throw new Error(`${basename(file)} dépend encore de ${left.join(', ')}`)
}
const version = run(binOut, ['--no-config', '--version']).split('\n')[0]
let size = 0
for (const n of readdirSync(join(out, 'lib'))) size += Number(run('stat', ['-f', '%z', join(out, 'lib', n)]))
console.log(`✔ ${version} inclus (${libs.size + 1} bibliothèques avec MoltenVK, ${Math.round(size / 1e6)} Mo) → ${out}`)
