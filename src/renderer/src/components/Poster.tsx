import { useEffect, useState, type CSSProperties } from 'react'
import { posterColors } from '../lib/poster'

export type ImageSize = 'w185' | 'w300' | 'w342' | 'w500' | 'w780' | 'w1280'

/** TMDB path ("/abc.jpg") -> local cached image URL. */
export function tmdbImage(path: string, size: ImageSize): string {
  return `myflix-img://tmdb/${size}/${path.replace(/^\//, '')}`
}

interface Props {
  title: string
  year?: number | null
  /** 'poster' = 2:3, 'wide' = 16:9 */
  shape?: 'poster' | 'wide'
  className?: string
  /** TMDB artwork; the generated poster shows until it loads, and stays if it cannot */
  image?: string | null
  size?: ImageSize
}

/** Typographic poster generated from the title, covered by the TMDB artwork when there is one. */
export function GeneratedArt({ title, year, shape = 'poster', className = '', image, size = 'w342' }: Props): React.JSX.Element {
  const c = posterColors(title)
  const style = { '--art-a': c.a, '--art-b': c.b, '--art-ink': c.ink } as CSSProperties
  const long = title.length > 22
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setLoaded(false)
    setFailed(false)
  }, [image, size])
  const showImg = !!image && !failed
  return (
    <div className={`art art-${shape} ${long ? 'art-long' : ''} ${loaded && showImg ? 'art-loaded' : ''} ${className}`} style={style} aria-hidden>
      <span className="art-title">{title}</span>
      {year ? <span className="art-year">{year}</span> : null}
      {showImg && (
        <img className="art-img" src={tmdbImage(image, size)} alt="" decoding="async" loading="lazy" draggable={false} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      )}
    </div>
  )
}
