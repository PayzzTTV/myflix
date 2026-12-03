import { useEffect, useState } from 'react'
import { useMpvStatus } from '../lib/data'
import { errorMessage } from '../lib/format'
import { IS_WINDOWS } from '../lib/os'

/** Shown when mpv (the video engine) is missing. Polls until it appears. */
export function MpvSetup({ onClose }: { onClose: () => void }): React.JSX.Element {
  const status = useMpvStatus(true)
  const [launched, setLaunched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (status?.found && launched) {
      const t = setTimeout(onClose, 1500)
      return () => clearTimeout(t)
    }
  }, [status, launched, onClose])

  return (
    <div className="overlay" role="dialog" aria-modal aria-labelledby="mpv-title">
      <div className="sheet">
        <h1 id="mpv-title">{status?.found ? 'mpv est prêt' : 'Il manque le lecteur vidéo'}</h1>
        {status?.found ? (
          <p>Tout est en place : tu peux lancer tes vidéos.</p>
        ) : (
          <>
            <p>
              Myflix lit tes vidéos avec <strong>mpv</strong>, un lecteur libre qui gère les MKV, le HEVC/x265, la 4K et les sons
              AC3, E-AC3 et DTS. {IS_WINDOWS ? 'Il s’installe avec winget, l’outil d’installation de Windows.' : 'Il s’installe avec Homebrew.'}
            </p>
            <p className="dim">
              {IS_WINDOWS ? (
                <>
                  Le bouton ouvre une fenêtre de commande et lance <code>winget install shinchiro.mpv</code>.
                </>
              ) : (
                <>
                  Le bouton ouvre le Terminal et lance <code>brew install mpv</code>.
                </>
              )}{' '}
              Compte quelques minutes ; cette fenêtre se met à jour toute seule. Déjà installé ailleurs ? Choisis-le à la main.
            </p>
            {error && <p className="error">{error}</p>}
          </>
        )}
        <div className="actions">
          {!status?.found && (
            <button
              className="btn btn-primary"
              autoFocus
              onClick={() =>
                void window.myflix
                  .installMpv()
                  .then(() => setLaunched(true))
                  .catch((e: unknown) => setError(errorMessage(e)))
              }
            >
              {launched ? 'Installation en cours…' : 'Installer mpv'}
            </button>
          )}
          {!status?.found && (
            <button
              className="btn"
              onClick={() =>
                void window.myflix
                  .chooseMpv()
                  .then((st) => st.found && onClose())
                  .catch((e: unknown) => setError(errorMessage(e)))
              }
            >
              {IS_WINDOWS ? 'Choisir mpv.exe…' : 'Choisir mpv…'}
            </button>
          )}
          <button className="btn" onClick={onClose} autoFocus={!!status?.found}>
            {status?.found ? 'Continuer' : 'Plus tard'}
          </button>
        </div>
      </div>
    </div>
  )
}
