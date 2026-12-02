import type { CSSProperties } from 'react'
import { posterColors } from '../lib/poster'

interface Props {
  title: string
  year?: number | null
  /** 'poster' = 2:3, 'wide' = 16:9 */
  shape?: 'poster' | 'wide'
  className?: string
}

/** Typographic poster generated from the title (used until TMDB artwork exists). */
export function GeneratedArt({ title, year, shape = 'poster', className = '' }: Props): React.JSX.Element {
  const c = posterColors(title)
  const style = { '--art-a': c.a, '--art-b': c.b, '--art-ink': c.ink } as CSSProperties
  const long = title.length > 22
  return (
    <div className={`art art-${shape} ${long ? 'art-long' : ''} ${className}`} style={style} aria-hidden>
      <span className="art-title">{title}</span>
      {year ? <span className="art-year">{year}</span> : null}
    </div>
  )
}
