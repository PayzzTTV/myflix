import { useCallback, useEffect, useState } from 'react'
import type { LibrarySnapshot, MovieSummary } from '@shared/types'
import { FixForm } from '../components/FixForm'
import { GeneratedArt } from '../components/Poster'
import { useApp } from '../lib/app'
import { formatClock, formatDuration, formatSize } from '../lib/format'

export function MoviePage({ movieKey, lib }: { movieKey: string; lib: LibrarySnapshot }): React.JSX.Element {
  const { play, navigate } = useApp()
  const [movie, setMovie] = useState<MovieSummary | null | undefined>(undefined)
  const [fixing, setFixing] = useState(false)
  const reload = useCallback(() => void window.myflix.getMovie(movieKey).then(setMovie), [movieKey])
  useEffect(() => reload(), [reload, lib])

  if (movie === undefined) return <div className="page" />
  if (!movie) {
    return (
      <div className="empty">
        <h1>Ce film n’est plus dans la bibliothèque</h1>
        <button className="btn" onClick={() => navigate({ name: 'home' })}>
          Retour à l’accueil
        </button>
      </div>
    )
  }
  const resume = movie.position > 0 && !movie.watched
  const pct = movie.duration ? (movie.position / movie.duration) * 100 : 0
  const file = movie.files[0]

  return (
    <div className="detail">
      <div className="detail-backdrop">
        <GeneratedArt title={movie.title} shape="wide" />
      </div>
      <div className="detail-head">
        <GeneratedArt title={movie.title} year={movie.year} className="detail-poster" />
        <div className="detail-info">
          <h1 className="detail-title">{movie.title}</h1>
          <p className="detail-meta">
            {movie.year && <span>{movie.year}</span>}
            {formatDuration(movie.duration) && <span>{formatDuration(movie.duration)}</span>}
            {movie.watched && <span className="tag tag-seen">Vu</span>}
            {movie.offline && <span className="tag tag-off">Disque non connecté</span>}
            {movie.needsReview && (
              <button className="tag tag-review" onClick={() => navigate({ name: 'review' })}>
                À vérifier
              </button>
            )}
          </p>
          {resume && (
            <div className="detail-progress">
              <span className="meter meter-inline">
                <span style={{ width: `${pct}%` }} />
              </span>
              <span className="dim">Arrêté à {formatClock(movie.position)}</span>
            </div>
          )}
          <div className="actions" data-nav-row>
            {movie.available ? (
              <>
                <button className="btn btn-primary btn-big" data-nav-item autoFocus onClick={() => play({ kind: 'movie', movieKey: movie.key })}>
                  <span className="play-glyph" aria-hidden />
                  {resume ? 'Reprendre' : 'Lecture'}
                </button>
                {resume && (
                  <button className="btn btn-big" data-nav-item onClick={() => play({ kind: 'movie', movieKey: movie.key }, { fromStart: true })}>
                    Depuis le début
                  </button>
                )}
              </>
            ) : (
              <span className="dim">{movie.offline ? 'Branche le disque pour regarder ce film.' : 'Le fichier de ce film est introuvable.'}</span>
            )}
            <button className="btn btn-big" data-nav-item onClick={() => void window.myflix.setWatched({ movieKey: movie.key }, !movie.watched)}>
              {movie.watched ? 'Marquer comme non vu' : 'Marquer comme vu'}
            </button>
            <button className="btn btn-big" data-nav-item onClick={() => setFixing(true)}>
              Corriger…
            </button>
          </div>
          {file && (
            <p className="file-line">
              <button className="link" onClick={() => void window.myflix.revealFile(file.id)}>
                Afficher dans le Finder
              </button>
              <span className="dim">
                {file.resolution ? `${file.resolution}p, ` : ''}
                {formatSize(file.size)}
                {movie.files.length > 1 ? `, ${movie.files.length} copies` : ''}
              </span>
            </p>
          )}
        </div>
      </div>
      {fixing && file && (
        <FixForm
          target={{ fingerprint: file.fingerprint, relPath: file.relPath, kind: 'movie', movieTitle: movie.title, year: movie.year }}
          showTitles={lib.shows.map((s) => s.title)}
          onClose={() => setFixing(false)}
        />
      )}
    </div>
  )
}
