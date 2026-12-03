import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PlayTarget } from '@shared/types'
import { MpvSetup } from './components/MpvSetup'
import { PlayerBar } from './components/PlayerBar'
import { TrashTray } from './components/TrashTray'
import { UpdateNotice } from './components/UpdateNotice'
import { AppContext, ScrollContext, type AppApi, type Route } from './lib/app'
import { usePlayerState, useLibrary, useScanStatus, useTrashState } from './lib/data'
import { errorMessage, isMpvMissing } from './lib/format'
import { Browse } from './pages/Browse'
import { Home } from './pages/Home'
import { MoviePage } from './pages/MoviePage'
import { ReviewPage } from './pages/ReviewPage'
import { SettingsPage } from './pages/SettingsPage'
import { ShowPage } from './pages/ShowPage'

const NAV: { route: Route; label: string }[] = [
  { route: { name: 'home' }, label: 'Accueil' },
  { route: { name: 'shows' }, label: 'Séries' },
  { route: { name: 'movies' }, label: 'Films' }
]

/** Arrow-key navigation between focusable cards/buttons, by on-screen position. */
function moveFocus(dir: 'left' | 'right' | 'up' | 'down'): boolean {
  const items = [...document.querySelectorAll<HTMLElement>('main [data-nav-item]')].filter((el) => el.offsetParent !== null)
  if (!items.length) return false
  const cur = document.activeElement as HTMLElement | null
  if (!cur || !items.includes(cur)) {
    items[0].focus()
    return true
  }
  const a = cur.getBoundingClientRect()
  const ax = a.left + a.width / 2
  const ay = a.top + a.height / 2
  let best: HTMLElement | null = null
  let bestScore = Infinity
  for (const el of items) {
    if (el === cur) continue
    const b = el.getBoundingClientRect()
    const bx = b.left + b.width / 2
    const by = b.top + b.height / 2
    const dx = bx - ax
    const dy = by - ay
    let primary: number
    let secondary: number
    if (dir === 'right') [primary, secondary] = [dx, Math.abs(dy)]
    else if (dir === 'left') [primary, secondary] = [-dx, Math.abs(dy)]
    else if (dir === 'down') [primary, secondary] = [dy, Math.abs(dx)]
    else [primary, secondary] = [-dy, Math.abs(dx)]
    if (primary <= 4) continue
    // stay in the same row/column when possible
    const overlap = dir === 'left' || dir === 'right' ? b.bottom > a.top + 4 && b.top < a.bottom - 4 : true
    const score = primary + secondary * (dir === 'left' || dir === 'right' ? 3 : 0.6) + (overlap ? 0 : 10_000)
    if (score < bestScore) [best, bestScore] = [el, score]
  }
  if (!best) return false
  best.focus({ preventScroll: true })
  best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  return true
}

export default function App(): React.JSX.Element {
  const lib = useLibrary()
  const scan = useScanStatus()
  const player = usePlayerState()
  const trash = useTrashState()
  const [history, setHistory] = useState<Route[]>([{ name: 'home' }])
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [mpvSetup, setMpvSetup] = useState(false)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const [scrolled, setScrolled] = useState(false)
  const route = history[history.length - 1]

  const navigate = useCallback((r: Route) => {
    setHistory((h) => {
      const top = h[h.length - 1]
      if (JSON.stringify(top) === JSON.stringify(r)) return h
      if (top.name === 'search' && r.name === 'search') return [...h.slice(0, -1), r]
      return [...h, r].slice(-50)
    })
  }, [])
  const back = useCallback(() => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h)), [])

  const toast = useCallback((m: string) => {
    setToastMsg(m)
    window.setTimeout(() => setToastMsg((cur) => (cur === m ? null : cur)), 3500)
  }, [])

  const play = useCallback(
    (target: PlayTarget, opts?: { fromStart?: boolean }) => {
      window.myflix.play(target, opts).catch((err: unknown) => {
        if (isMpvMissing(err)) setMpvSetup(true)
        else toast(errorMessage(err))
      })
    },
    [toast]
  )

  const api: AppApi = useMemo(
    () => ({ route, navigate, back, play, toast, showMpvSetup: () => setMpvSetup(true) }),
    [route, navigate, back, play, toast]
  )

  // Scroll to top on page change
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
    setScrolled(false)
  }, [route])

  // When mpv closes, come back to the show/movie that was playing.
  useEffect(
    () =>
      window.myflix.onPlayerClosed((c) => {
        if (c.showKey) navigate({ name: 'show', key: c.showKey })
        else if (c.movieKey) navigate({ name: 'movie', key: c.movieKey })
      }),
    [navigate]
  )

  // Keyboard: "/" search, Esc back, arrows move between items
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
      if (e.key === '/' && !typing) {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }
      if (e.key === 'Escape') {
        if (typing) {
          t.blur()
          if (t === searchRef.current && !query) back()
        } else back()
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      const dir = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const)[e.key as 'ArrowLeft']
      if (dir && moveFocus(dir)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [back, query])

  const onSearch = (q: string): void => {
    setQuery(q)
    if (q.trim()) navigate({ name: 'search', query: q })
    else if (route.name === 'search') back()
  }

  const reviewCount = lib?.review.length ?? 0
  const overHero = route.name === 'home' && !!lib && (lib.shows.length + lib.movies.length > 0)

  let page: React.ReactNode = null
  if (lib) {
    switch (route.name) {
      case 'home':
        page = <Home lib={lib} scanning={!!scan?.running} />
        break
      case 'shows':
      case 'movies':
        page = <Browse key={route.name} lib={lib} mode={route.name} />
        break
      case 'search':
        page = <Browse lib={lib} mode="search" query={route.query} />
        break
      case 'show':
        page = <ShowPage key={route.key} showKey={route.key} lib={lib} player={player} />
        break
      case 'movie':
        page = <MoviePage key={route.key} movieKey={route.key} lib={lib} />
        break
      case 'review':
        page = <ReviewPage lib={lib} />
        break
      case 'settings':
        page = <SettingsPage lib={lib} />
        break
    }
  }

  return (
    <AppContext.Provider value={api}>
      <ScrollContext.Provider value={mainRef}>
        <header className={`topbar ${overHero && !scrolled ? 'topbar-over' : ''}`}>
          <button className="brand" onClick={() => navigate({ name: 'home' })} aria-label="Accueil Myflix">
            Myflix
          </button>
          <nav aria-label="Navigation principale">
            {NAV.map((n) => (
              <button key={n.label} className={route.name === n.route.name ? 'on' : ''} onClick={() => navigate(n.route)}>
                {n.label}
              </button>
            ))}
            {reviewCount > 0 && (
              <button className={route.name === 'review' ? 'on' : ''} onClick={() => navigate({ name: 'review' })}>
                À vérifier <span className="count">{reviewCount}</span>
              </button>
            )}
          </nav>
          <span className="topbar-gap" />
          {scan?.running && <span className="scan-note">Analyse des dossiers…</span>}
          <label className="search">
            <span className="sr-only">Rechercher</span>
            <input
              ref={searchRef}
              type="search"
              placeholder="Rechercher  /"
              value={query}
              onChange={(e) => onSearch(e.target.value)}
              onFocus={() => query && navigate({ name: 'search', query })}
            />
          </label>
          <button className={`icon-btn ${route.name === 'settings' ? 'on' : ''}`} onClick={() => navigate({ name: 'settings' })} aria-label="Réglages" title="Réglages">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path
                fill="currentColor"
                d="M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3.5h-4L10.7 6a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 1.7 1l.3 2.5h4l.3-2.5a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"
                transform="translate(-1 0)"
              />
            </svg>
          </button>
        </header>
        <main
          ref={mainRef}
          className={overHero ? 'main-over' : ''}
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 40)}
        >
          {page}
        </main>
        {player && <PlayerBar state={player} />}
        <TrashTray state={trash} raised={!!player?.active} />
        <UpdateNotice />
        {toastMsg && (
          <div className="toast" role="status">
            {toastMsg}
          </div>
        )}
        {mpvSetup && <MpvSetup onClose={() => setMpvSetup(false)} />}
      </ScrollContext.Provider>
    </AppContext.Provider>
  )
}
