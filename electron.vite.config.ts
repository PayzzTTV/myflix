import { execSync } from 'node:child_process'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Commit and source folder baked into the app, for « Nouvelle version disponible ».
const commit = ((): string => {
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
})()

const dirty = ((): boolean => {
  try {
    return execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() !== ''
  } catch {
    return false
  }
})()

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    define: {
      __MYFLIX_COMMIT__: JSON.stringify(commit),
      __MYFLIX_SOURCE__: JSON.stringify(process.cwd()),
      __MYFLIX_DIRTY__: JSON.stringify(dirty),
      __MYFLIX_BUILT_AT__: JSON.stringify(new Date().toISOString())
    }
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared'), '@renderer': resolve('src/renderer/src') } },
    plugins: [react()]
  }
})
