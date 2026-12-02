import { useState } from 'react'
import type { FileCorrection } from '@shared/types'
import { Modal } from './Modal'

export interface FixTarget {
  fingerprint: string
  relPath: string
  kind: 'episode' | 'movie'
  showTitle?: string
  season?: number | null
  episode?: number | null
  movieTitle?: string
  year?: number | null
}

/** "Corriger" dialog: force episode (show / season / episode) or movie (title / year). */
export function FixForm({ target, showTitles, onClose }: { target: FixTarget; showTitles: string[]; onClose: () => void }): React.JSX.Element {
  const [kind, setKind] = useState(target.kind)
  const [showTitle, setShowTitle] = useState(target.showTitle ?? '')
  const [season, setSeason] = useState(String(target.season ?? 1))
  const [episode, setEpisode] = useState(String(target.episode ?? 1))
  const [movieTitle, setMovieTitle] = useState(target.movieTitle ?? '')
  const [year, setYear] = useState(target.year ? String(target.year) : '')
  const [error, setError] = useState<string | null>(null)

  const save = (): void => {
    let data: FileCorrection
    if (kind === 'episode') {
      const s = Number(season)
      const e = Number(episode)
      if (!showTitle.trim()) return setError('Indique le nom de la série.')
      if (!Number.isInteger(s) || s < 0 || !Number.isInteger(e) || e < 0) return setError('Saison et épisode doivent être des nombres.')
      data = { kind: 'episode', showTitle: showTitle.trim(), season: s, episode: e, reviewed: true }
    } else {
      if (!movieTitle.trim()) return setError('Indique le titre du film.')
      const y = Number(year)
      data = { kind: 'movie', movieTitle: movieTitle.trim(), reviewed: true, ...(year && Number.isInteger(y) ? { year: y } : {}) }
    }
    void window.myflix
      .correct({ type: 'file', fingerprint: target.fingerprint, data })
      .then(onClose)
      .catch((e: unknown) => setError(String(e)))
  }

  return (
    <Modal title="Corriger la détection" onClose={onClose}>
      <p className="dim path">{target.relPath}</p>
      <div className="segmented" role="radiogroup" aria-label="Type">
        <button role="radio" aria-checked={kind === 'episode'} className={kind === 'episode' ? 'on' : ''} onClick={() => setKind('episode')}>
          Épisode de série
        </button>
        <button role="radio" aria-checked={kind === 'movie'} className={kind === 'movie' ? 'on' : ''} onClick={() => setKind('movie')}>
          Film
        </button>
      </div>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {kind === 'episode' ? (
          <>
            <label>
              Série
              <input autoFocus list="fix-shows" value={showTitle} onChange={(e) => setShowTitle(e.target.value)} />
              <datalist id="fix-shows">
                {showTitles.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <div className="form-pair">
              <label>
                Saison
                <input type="number" min={0} value={season} onChange={(e) => setSeason(e.target.value)} />
              </label>
              <label>
                Épisode
                <input type="number" min={0} value={episode} onChange={(e) => setEpisode(e.target.value)} />
              </label>
            </div>
          </>
        ) : (
          <div className="form-pair">
            <label className="grow">
              Titre du film
              <input autoFocus value={movieTitle} onChange={(e) => setMovieTitle(e.target.value)} />
            </label>
            <label>
              Année
              <input type="number" min={1880} max={2100} placeholder="optionnel" value={year} onChange={(e) => setYear(e.target.value)} />
            </label>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <p className="dim">Ta correction est gardée en mémoire et passe avant la détection automatique.</p>
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Enregistrer
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </Modal>
  )
}
