import type { PlayerState } from '@shared/types'
import { formatClock } from '../lib/format'

/** Thin bar at the bottom while mpv plays, so the library window reflects it. */
export function PlayerBar({ state }: { state: PlayerState }): React.JSX.Element | null {
  if (!state.active) return null
  const pct = state.duration ? Math.min(100, (state.position / state.duration) * 100) : 0
  return (
    <div className="player-bar" role="status">
      <span className={`pulse ${state.paused ? 'paused' : ''}`} aria-hidden />
      <div className="player-text">
        <strong>{state.title}</strong>
        <span>{state.countdown !== null ? `Épisode suivant dans ${state.countdown} s` : state.subtitle}</span>
      </div>
      {state.intro.marking && (
        <span className="player-note">
          Repérage du générique : appuie sur <kbd>i</kbd> dans mpv quand il se termine
        </span>
      )}
      {state.intro.canSkip && (
        <button className="btn btn-primary" onClick={() => void window.myflix.skipIntro()}>
          Passer le générique
        </button>
      )}
      <span className="player-time">
        {formatClock(state.position)}
        {state.duration ? ` / ${formatClock(state.duration)}` : ''}
      </span>
      <button className="btn btn-quiet" onClick={() => void window.myflix.stop()}>
        Arrêter
      </button>
      <span className="player-progress" style={{ width: `${pct}%` }} />
    </div>
  )
}
