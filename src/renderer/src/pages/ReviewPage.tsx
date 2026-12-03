import { useState } from 'react'
import type { LibrarySnapshot, ReviewItem, ReviewReason } from '@shared/types'
import { FixForm, type FixTarget } from '../components/FixForm'
import { useApp } from '../lib/app'
import { episodeCode } from '../lib/format'
import { IS_WINDOWS } from '../lib/os'

const REASONS: Record<ReviewReason, string> = {
  'no-title': 'Aucun nom de série trouvé',
  'root-title': 'Nom déduit du dossier de la bibliothèque',
  duplicate: 'Plusieurs copies du même épisode',
  'movie-in-show-folder': 'Rangé comme film au milieu des épisodes d’une série',
  'mixed-seasons': 'Numéro de saison deviné'
}

function detected(r: ReviewItem): string {
  if (r.kind === 'episode') return `Détecté comme ${r.title}, ${episodeCode(r.season ?? 1, r.episode ?? 1)}`
  return `Détecté comme le film ${r.title}`
}

export function ReviewPage({ lib }: { lib: LibrarySnapshot }): React.JSX.Element {
  const { toast, navigate } = useApp()
  const [fix, setFix] = useState<FixTarget | null>(null)

  if (!lib.review.length) {
    return (
      <div className="empty">
        <h1>Rien à vérifier</h1>
        <p>Toutes tes vidéos ont été reconnues sans ambiguïté.</p>
        <button className="btn" onClick={() => navigate({ name: 'home' })}>
          Retour à l’accueil
        </button>
      </div>
    )
  }

  const keep = (r: ReviewItem): void => {
    void window.myflix.correct({ type: 'prefer', fingerprint: r.fingerprint, preferred: true })
    // the other copies of the same slot stop being preferred
    for (const o of lib.review) {
      if (o.fileId !== r.fileId && o.reasons.includes('duplicate') && o.kind === r.kind && o.showKey === r.showKey && o.movieKey === r.movieKey && o.season === r.season && o.episode === r.episode) {
        void window.myflix.correct({ type: 'prefer', fingerprint: o.fingerprint, preferred: false })
      }
    }
    toast('Cette copie sera utilisée')
  }

  return (
    <div className="page">
      <h1 className="page-title">À vérifier</h1>
      <p className="page-intro">
        Ces fichiers ont été reconnus avec un doute. Corrige ceux qui sont faux : tes corrections sont gardées et passent avant la détection
        automatique. Aucun fichier n’est renommé ni déplacé.
      </p>
      <ul className="review-list">
        {lib.review.map((r) => (
          <li key={r.fileId} className="review-item" data-nav-row>
            <div className="review-text">
              <strong>{detected(r)}</strong>
              <span className="path">{r.relPath}</span>
              <span className="review-reasons">{r.reasons.map((x) => REASONS[x]).join('. ')}.</span>
            </div>
            <div className="review-actions">
              {r.reasons.includes('duplicate') && (
                <button className="btn" data-nav-item onClick={() => keep(r)}>
                  Garder cette copie
                </button>
              )}
              <button
                className="btn"
                data-nav-item
                onClick={() =>
                  setFix({
                    fingerprint: r.fingerprint,
                    relPath: r.relPath,
                    kind: r.kind,
                    showTitle: r.kind === 'episode' && !r.reasons.includes('no-title') ? r.title : '',
                    season: r.season,
                    episode: r.episode,
                    movieTitle: r.kind === 'movie' ? r.title : ''
                  })
                }
              >
                Corriger…
              </button>
              <button
                className="btn btn-quiet"
                data-nav-item
                onClick={() => void window.myflix.correct({ type: 'file', fingerprint: r.fingerprint, data: { reviewed: true } })}
              >
                C’est correct
              </button>
              <button className="btn btn-quiet" data-nav-item onClick={() => void window.myflix.revealFile(r.fileId)}>
                {IS_WINDOWS ? 'Explorateur' : 'Finder'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {fix && <FixForm target={fix} showTitles={lib.shows.map((s) => s.title)} onClose={() => setFix(null)} />}
    </div>
  )
}
