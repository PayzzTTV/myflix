// electron-builder "afterPack": on macOS, puts the copy of mpv prepared by
// scripts/bundle-mpv.mjs (build/mpv-mac-<arch>) into Myflix.app/Contents/Resources/mpv-bin.
// No copy for this processor: the app is built without it and uses the mpv installed on the Mac.
const { cpSync, existsSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { Arch } = require('electron-builder')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const arch = Arch[context.arch]
  const src = join(context.packager.projectDir, 'build', `mpv-mac-${arch}`)
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const dest = join(app, 'Contents', 'Resources', 'mpv-bin')
  rmSync(dest, { recursive: true, force: true })
  if (!existsSync(join(src, 'bin', 'mpv'))) {
    console.log(`  • mpv non inclus (${arch}) : l'app utilisera le mpv installé sur le Mac`)
    return
  }
  cpSync(src, dest, { recursive: true })
  console.log(`  • mpv inclus dans l'app (${arch})`)
}
