import type { BuildInfo } from './localUpdate'

// Replaced at build time by electron.vite.config.ts (undefined in tests).
declare const __MYFLIX_COMMIT__: string | undefined
declare const __MYFLIX_SOURCE__: string | undefined
declare const __MYFLIX_DIRTY__: boolean | undefined
declare const __MYFLIX_BUILT_AT__: string | undefined

export const BUILD_INFO: BuildInfo & { dirty: boolean; builtAt: string | null } = {
  commit: typeof __MYFLIX_COMMIT__ === 'string' && __MYFLIX_COMMIT__ ? __MYFLIX_COMMIT__ : null,
  sourceDir: typeof __MYFLIX_SOURCE__ === 'string' && __MYFLIX_SOURCE__ ? __MYFLIX_SOURCE__ : null,
  /** built with uncommitted changes */
  dirty: typeof __MYFLIX_DIRTY__ === 'boolean' ? __MYFLIX_DIRTY__ : false,
  builtAt: typeof __MYFLIX_BUILT_AT__ === 'string' ? __MYFLIX_BUILT_AT__ : null
}
