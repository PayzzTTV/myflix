import { createContext, useContext } from 'react'
import type { PlayTarget } from '@shared/types'

export type Route =
  | { name: 'home' }
  | { name: 'shows' }
  | { name: 'movies' }
  | { name: 'search'; query: string }
  | { name: 'show'; key: string }
  | { name: 'movie'; key: string }
  | { name: 'review' }
  | { name: 'settings' }

export interface AppApi {
  route: Route
  navigate: (r: Route) => void
  back: () => void
  play: (target: PlayTarget, opts?: { fromStart?: boolean }) => void
  toast: (message: string) => void
  showMpvSetup: () => void
}

export const AppContext = createContext<AppApi | null>(null)

export function useApp(): AppApi {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('AppContext missing')
  return ctx
}

/** The main scrolling element (used by virtualized lists). */
export const ScrollContext = createContext<React.RefObject<HTMLElement | null> | null>(null)
