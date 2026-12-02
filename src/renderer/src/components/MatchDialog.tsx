import { useEffect, useState } from 'react'
import type { MetaCandidate } from '@shared/types'
import { errorMessage } from '../lib/format'
import { Modal } from './Modal'
import { GeneratedArt } from './Poster'

interface Props {
  kind: 'tv' | 'movie'
  itemKey: string
  /** title to search first (the one read from the file names) */
  query: string
  year: number | null
  currentId: number | null
  onClose: () => void
}

/** « Ce n’est pas la bonne série ? » : search TMDB and pick the right one (or none). */
export function MatchDialog({ kind, itemKey, query, year, currentId, onClose }: Props): React.JSX.Element {
  const [q, setQ] = useState(query)
  const [results, setResults] = useState<MetaCandidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const search = (text: string, y: number | null): void => {
    if (!text.trim()) return
    setError(null)
    setResults(null)
    window.myflix
      .searchTmdb(kind, text.trim(), y)
      .then(setResults)
      .catch((e: unknown) => setError(errorMessage(e)))
  }
  useEffect(() => search(query, null), []) // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (id: number | null | 'auto'): void => {
    setBusy(true)
    window.myflix
      .setTmdbMatch(itemKey, id)
      .then(onClose)
      .catch((e: unknown) => {
        setBusy(false)
        setError(errorMessage(e))
      })
  }

  return (
    <Modal title={kind === 'tv' ? 'Choisir la bonne série' : 'Choisir le bon film'} onClose={onClose}>
      <form
        className="match-search"
        onSubmit={(e) => {
          e.preventDefault()
          search(q, null)
        }}
      >
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label="Titre à chercher sur TMDB" />
        <button className="btn" type="submit">
          Chercher
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <ul className="match-list" aria-busy={!results && !error}>
        {results === null && !error && <li className="dim">Recherche sur TMDB…</li>}
        {results?.length === 0 && <li className="dim">Aucun résultat. Essaie le titre original ou un titre plus court.</li>}
        {results?.map((r) => (
          <li key={r.tmdbId}>
            <button className={`match-item ${r.tmdbId === currentId ? 'on' : ''}`} disabled={busy} onClick={() => choose(r.tmdbId)}>
              <GeneratedArt title={r.title} image={r.poster} size="w185" className="match-poster" />
              <span className="match-text">
                <strong>
                  {r.title}
                  {r.year ? <span className="dim"> ({r.year})</span> : null}
                </strong>
                {r.originalTitle && r.originalTitle !== r.title && <span className="dim">{r.originalTitle}</span>}
                {r.overview && <span className="match-overview">{r.overview}</span>}
                {r.tmdbId === currentId && <span className="tag">Choix actuel</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button className="btn btn-quiet" disabled={busy} onClick={() => choose(null)}>
          Aucune correspondance (garder l’affiche générée)
        </button>
        <button className="btn btn-quiet" disabled={busy} onClick={() => choose('auto')}>
          Laisser Myflix choisir
        </button>
      </div>
      {year ? <p className="dim match-hint">Titre lu sur tes fichiers : {query} ({year})</p> : null}
    </Modal>
  )
}
