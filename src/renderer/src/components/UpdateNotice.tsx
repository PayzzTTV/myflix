import { useCallback, useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/types'
import { errorMessage } from '../lib/format'

/**
 * « Nouvelle version de Myflix » : shown when the source folder this app was built
 * from has a newer version. Checked at launch and whenever the window comes back.
 */
export function UpdateNotice(): React.JSX.Element | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const check = useCallback(() => {
    window.myflix
      .getUpdateStatus()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])
  useEffect(() => {
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [check])

  if (!status?.available) return null
  return (
    <aside className="update-notice" role="status">
      <div className="update-text">
        <strong>Nouvelle version de Myflix</strong>
        <span>
          {busy
            ? 'Le Terminal construit la nouvelle version, puis Myflix redémarre tout seul.'
            : 'Elle est prête dans ton dossier de code. Ta bibliothèque et ta progression sont gardées.'}
        </span>
        {error && <span className="error">{error}</span>}
      </div>
      {!busy && (
        <div className="update-actions">
          <button
            className="btn btn-primary"
            onClick={() => {
              setBusy(true)
              setError(null)
              window.myflix.installUpdate().catch((e: unknown) => {
                setBusy(false)
                setError(errorMessage(e))
              })
            }}
          >
            Mettre à jour
          </button>
          <button className="btn btn-quiet" onClick={() => void window.myflix.dismissUpdate().then(check)}>
            Plus tard
          </button>
        </div>
      )}
    </aside>
  )
}
