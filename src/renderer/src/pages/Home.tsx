import type { LibrarySnapshot } from '@shared/types'
import { GeneratedArt } from '../components/Poster'
import { Row } from '../components/Row'
import { allItems, continueWatching, itemAdded, itemStatus, itemTitle, useSettings, useTmdbStatus, type Item } from '../lib/data'
import { useApp } from '../lib/app'
import { episodeCode, formatClock } from '../lib/format'

function heroAction(item: Item): { label: string; run: (play: ReturnType<typeof useApp>['play']) => void } | null {
  if (item.type === 'show') {
    const n = item.show.next
    if (!n) return null
    return {
      label: `${n.resume ? 'Reprendre' : 'Lecture'} ${episodeCode(n.season, n.episode)}`,
      run: (play) => play({ kind: 'episode', episodeId: n.episodeId })
    }
  }
  const m = item.movie
  if (!m.available) return null
  return {
    label: m.position > 0 && !m.watched ? `Reprendre à ${formatClock(m.position)}` : 'Lecture',
    run: (play) => play({ kind: 'movie', movieKey: m.key })
  }
}

function Hero({ item }: { item: Item }): React.JSX.Element {
  const { play, navigate } = useApp()
  const title = itemTitle(item)
  const action = heroAction(item)
  const meta = item.type === 'show' ? item.show.meta : item.movie.meta
  const resumeLine =
    item.type === 'show'
      ? item.show.lastPlayedAt
        ? `${item.show.watchedCount} sur ${item.show.episodeCount} épisodes vus`
        : `${item.show.episodeCount} épisodes, pas encore commencée`
      : item.movie.year
        ? `Film de ${item.movie.year}`
        : 'Film'
  return (
    <header className="hero">
      <GeneratedArt title={title} shape="wide" className="hero-art" image={meta?.backdrop} size="w1280" />
      <div className="hero-shade" />
      <div className="hero-body">
        <h1 className="hero-title">{title}</h1>
        <p className="hero-line">{resumeLine}</p>
        {meta?.overview && <p className="hero-overview">{meta.overview}</p>}
        <div className="actions" data-nav-row>
          {action && (
            <button className="btn btn-primary btn-big" data-nav-item onClick={() => action.run(play)} autoFocus>
              <span className="play-glyph" aria-hidden />
              {action.label}
            </button>
          )}
          <button
            className="btn btn-big"
            data-nav-item
            onClick={() => navigate(item.type === 'show' ? { name: 'show', key: item.show.key } : { name: 'movie', key: item.movie.key })}
          >
            Voir la fiche
          </button>
        </div>
      </div>
    </header>
  )
}

export function Home({ lib, scanning }: { lib: LibrarySnapshot; scanning: boolean }): React.JSX.Element {
  const { navigate } = useApp()
  const items = allItems(lib)
  const tmdb = useTmdbStatus()
  const [settings, updateSettings] = useSettings()
  const showBanner = !!tmdb && !tmdb.hasKey && !!settings && !settings.tmdbBannerDismissed

  if (!lib.folders.length) {
    return (
      <div className="empty">
        <h1>Ta bibliothèque est vide</h1>
        <p>Ajoute le dossier où tu ranges tes séries et tes films. Ton dossier Téléchargements fait très bien l’affaire.</p>
        <button className="btn btn-primary btn-big" autoFocus onClick={() => void window.myflix.addFolder().catch(() => undefined)}>
          Ajouter un dossier
        </button>
      </div>
    )
  }
  if (!items.length) {
    return (
      <div className="empty">
        <h1>{scanning ? 'Recherche de tes vidéos…' : 'Aucune vidéo trouvée'}</h1>
        <p>
          {scanning
            ? 'Myflix parcourt tes dossiers. Les séries apparaîtront ici au fur et à mesure.'
            : 'Les dossiers ajoutés ne contiennent pas de vidéo de plus de 50 Mo. Vérifie le dossier choisi dans les réglages.'}
        </p>
        {!scanning && (
          <button className="btn btn-big" onClick={() => navigate({ name: 'settings' })}>
            Ouvrir les réglages
          </button>
        )}
      </div>
    )
  }

  const cont = continueWatching(lib)
  const recent = [...items].sort((a, b) => itemAdded(b) - itemAdded(a)).slice(0, 20)
  const hero = cont[0] ?? recent.find((i) => i.type === 'show') ?? recent[0]
  const shows = items.filter((i) => i.type === 'show')
  const movies = items.filter((i) => i.type === 'movie')
  const notStarted = shows.filter((i) => itemStatus(i) === 'unwatched')
  const review = items.filter((i) => (i.type === 'show' ? i.show.needsReview : i.movie.needsReview))
  const seeAll = (label: string, onClick: () => void): React.JSX.Element => (
    <button className="link" onClick={onClick}>
      {label}
    </button>
  )

  return (
    <div className="home">
      <Hero item={hero} />
      <div className="rows">
        {showBanner && (
          <div className="banner" role="note">
            <span>Ajoute une clé TMDB gratuite pour voir les vraies affiches et les résumés.</span>
            <button className="link link-accent" onClick={() => navigate({ name: 'settings' })}>
              Configurer
            </button>
            <button className="banner-close" aria-label="Masquer ce message" onClick={() => updateSettings({ tmdbBannerDismissed: true })}>
              ×
            </button>
          </div>
        )}
        <Row title="Continuer à regarder" items={cont} wide />
        <Row title="Séries" items={shows} action={seeAll('Tout voir', () => navigate({ name: 'shows' }))} />
        <Row title="Films" items={movies} action={seeAll('Tout voir', () => navigate({ name: 'movies' }))} />
        <Row title="Ajoutés récemment" items={recent} />
        <Row title="Non commencées" items={notStarted} />
        <Row title="À vérifier" items={review} action={seeAll('Corriger', () => navigate({ name: 'review' }))} />
      </div>
    </div>
  )
}
