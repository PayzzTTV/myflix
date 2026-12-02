import { useEffect } from 'react'
import type { TrashState } from '@shared/types'
import { describeLeftovers } from '../lib/format'

const AUTO_HIDE_MS = 12_000

/** Bottom-left stack: what was moved to the Trash (with undo) and leftover folders to clean up. */
export function TrashTray({ state, raised }: { state: TrashState | null; raised: boolean }): React.JSX.Element | null {
  const notice = state?.notice ?? null
  useEffect(() => {
    if (!notice || notice.kind === 'error' || notice.kind === 'manual') return
    const t = window.setTimeout(() => void window.myflix.dismissTrashNotice(), AUTO_HIDE_MS)
    return () => window.clearTimeout(t)
  }, [notice])

  if (!state || (!notice && !state.folders.length)) return null
  return (
    <div className={`tray ${raised ? 'tray-raised' : ''}`} aria-live="polite">
      {state.folders.map((f) => (
        <div key={f.id} className="tray-card">
          <p>
            Le dossier <strong>« {f.name} »</strong> ne contient plus que {describeLeftovers(f.leftovers)}. Le mettre aussi à la corbeille ?
          </p>
          <div className="tray-actions">
            <button className="btn btn-small" onClick={() => void window.myflix.answerFolder(f.id, true)}>
              Mettre à la corbeille
            </button>
            <button className="btn btn-quiet btn-small" onClick={() => void window.myflix.answerFolder(f.id, false)}>
              Garder
            </button>
          </div>
        </div>
      ))}
      {notice && (
        <div className={`tray-card tray-${notice.kind}`} role="status">
          <p>{notice.text}</p>
          <div className="tray-actions">
            {notice.kind === 'trashed' && state.undo && (
              <button className="btn btn-small" onClick={() => void window.myflix.undoTrash()}>
                Annuler
              </button>
            )}
            <button className="btn btn-quiet btn-small" onClick={() => void window.myflix.dismissTrashNotice()} aria-label="Fermer">
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
