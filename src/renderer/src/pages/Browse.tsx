import { useState } from 'react'
import type { LibrarySnapshot } from '@shared/types'
import { Card } from '../components/Card'
import { allItems, itemKey, itemStatus, itemTitle, type Status } from '../lib/data'
import { normalize } from '../lib/format'

type StatusFilter = 'all' | Status
type TypeFilter = 'all' | 'show' | 'movie'

const STATUS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'in-progress', label: 'En cours' },
  { id: 'unwatched', label: 'Non vus' },
  { id: 'watched', label: 'Vus' }
]

export function Browse({ lib, mode, query = '' }: { lib: LibrarySnapshot; mode: 'shows' | 'movies' | 'search'; query?: string }): React.JSX.Element {
  const [status, setStatus] = useState<StatusFilter>('all')
  const [type, setType] = useState<TypeFilter>('all')
  const q = normalize(query)
  const items = allItems(lib).filter((i) => {
    if (mode === 'shows' && i.type !== 'show') return false
    if (mode === 'movies' && i.type !== 'movie') return false
    if (mode === 'search' && type !== 'all' && i.type !== type) return false
    if (status !== 'all' && itemStatus(i) !== status) return false
    if (!q) return true
    const meta = i.type === 'show' ? i.show.meta : i.movie.meta
    const local = i.type === 'show' ? i.show.fileTitle : i.movie.fileTitle
    return [itemTitle(i), local, meta?.originalTitle ?? ''].some((t) => normalize(t).includes(q))
  })
  const heading = mode === 'shows' ? 'Séries' : mode === 'movies' ? 'Films' : query ? `Résultats pour « ${query} »` : 'Recherche'

  return (
    <div className="page">
      <h1 className="page-title">{heading}</h1>
      <div className="filters" role="toolbar" aria-label="Filtres">
        {STATUS.map((f) => (
          <button key={f.id} className={`chip ${status === f.id ? 'on' : ''}`} aria-pressed={status === f.id} onClick={() => setStatus(f.id)}>
            {f.label}
          </button>
        ))}
        {mode === 'search' && (
          <>
            <span className="filters-gap" />
            {(['all', 'show', 'movie'] as const).map((t) => (
              <button key={t} className={`chip ${type === t ? 'on' : ''}`} aria-pressed={type === t} onClick={() => setType(t)}>
                {t === 'all' ? 'Séries et films' : t === 'show' ? 'Séries' : 'Films'}
              </button>
            ))}
          </>
        )}
      </div>
      {items.length ? (
        <div className="grid" data-nav-row>
          {items.map((i) => (
            <Card key={itemKey(i)} item={i} />
          ))}
        </div>
      ) : (
        <p className="empty-inline">{q ? 'Aucun titre ne correspond à ta recherche.' : 'Rien à afficher avec ce filtre.'}</p>
      )}
    </div>
  )
}
