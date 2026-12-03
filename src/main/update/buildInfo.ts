import type { BuildInfo } from './localUpdate'

// Replaced at build time by electron.vite.config.ts (undefined in tests).
declare const __MYFLIX_COMMIT__: string | undefined
declare const __MYFLIX_SOURCE__: string | undefined

export const BUILD_INFO: BuildInfo = {
  commit: typeof __MYFLIX_COMMIT__ === 'string' && __MYFLIX_COMMIT__ ? __MYFLIX_COMMIT__ : null,
  sourceDir: typeof __MYFLIX_SOURCE__ === 'string' && __MYFLIX_SOURCE__ ? __MYFLIX_SOURCE__ : null
}
