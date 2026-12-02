import { itemProgress, itemStatus, itemTitle, type Item } from '../lib/data'
import { useApp } from '../lib/app'
import { episodeCode } from '../lib/format'
import { GeneratedArt } from './Poster'

/** Poster card for a show or a movie. Enter/click opens the page. */
export function Card({ item, wide = false }: { item: Item; wide?: boolean }): React.JSX.Element {
  const { navigate } = useApp()
  const title = itemTitle(item)
  const year = item.type === 'show' ? item.show.year : item.movie.year
  const status = itemStatus(item)
  const progress = itemProgress(item)
  const offline = item.type === 'show' ? item.show.offline : item.movie.offline
  const review = item.type === 'show' ? item.show.needsReview : item.movie.needsReview
  const next = item.type === 'show' ? item.show.next : null
  const meta = item.type === 'show' ? item.show.meta : item.movie.meta
  const sub =
    item.type === 'show'
      ? wide && next
        ? `${next.resume ? 'Reprendre' : 'Suivant'} ${episodeCode(next.season, next.episode)}`
        : `${item.show.seasons.length > 1 ? `${item.show.seasons.length} saisons` : `${item.show.episodeCount} épisode${item.show.episodeCount > 1 ? 's' : ''}`}`
      : (year ?? 'Film')

  return (
    <button
      className={`card ${wide ? 'card-wide' : ''}`}
      data-nav-item
      onClick={() => navigate(item.type === 'show' ? { name: 'show', key: item.show.key } : { name: 'movie', key: item.movie.key })}
      aria-label={`${title}${offline ? ', disque non connecté' : ''}`}
    >
      <div className="card-art">
        <GeneratedArt title={title} year={wide ? null : year} shape={wide ? 'wide' : 'poster'} image={wide ? meta?.backdrop : meta?.poster} size={wide ? 'w780' : 'w342'} />
        {offline && <span className="flag flag-off">Disque non connecté</span>}
        {!offline && review && <span className="flag flag-review">À vérifier</span>}
        {status === 'watched' && <span className="seen-dot" title="Vu" />}
        {status === 'in-progress' && progress > 0 && (
          <span className="meter">
            <span style={{ width: `${Math.max(4, progress * 100)}%` }} />
          </span>
        )}
      </div>
      <span className="card-title">{title}</span>
      <span className="card-sub">{sub}</span>
    </button>
  )
}
