import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EndAction, EpisodeItem, LibrarySnapshot, PlayerState, ShowDetail, ShowPrefsPatch } from '@shared/types'
import { Modal } from '../components/Modal'
import { GeneratedArt, tmdbImage } from '../components/Poster'
import { MatchDialog } from '../components/MatchDialog'
import { ScrollContext, useApp } from '../lib/app'
import { useSettings, useTmdbStatus } from '../lib/data'
import { episodeCode, errorMessage, formatClock, formatDuration, formatSize, pad, parseClock } from '../lib/format'
import { OS } from '../lib/os'

function EpisodeRow({ ep, playing, dimWatched, thumbs }: { ep: EpisodeItem; playing: boolean; dimWatched: boolean; thumbs: boolean }): React.JSX.Element {
  const { play, toast } = useApp()
  const pct = ep.duration && ep.position ? Math.min(100, (ep.position / ep.duration) * 100) : 0
  const copies = ep.files.length
  const missing = copies === 0
  const offline = !ep.available && ep.files.some((f) => f.offline)

  const menu = async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    const items = [
      { id: 'play', label: ep.position > 0 && !ep.watched ? 'Reprendre' : 'Lire', enabled: ep.available },
      { id: 'restart', label: 'Lire depuis le début', enabled: ep.available },
      { id: 'watched', label: ep.watched ? 'Marquer comme non vu' : 'Marquer comme vu', separatorBefore: true },
      { id: 'reveal', label: OS.reveal, enabled: ep.files.some((f) => f.present) },
      ...ep.files.map((f, i) => ({
        id: `prefer:${f.id}`,
        label: `Copie ${f.resolution ? `${f.resolution}p` : '?'} · ${formatSize(f.size)}${f.present ? '' : ' (absente)'}`,
        checked: i === 0,
        separatorBefore: i === 0 && copies > 1,
        enabled: copies > 1
      }))
    ]
    const id = await window.myflix.contextMenu(copies > 1 ? items : items.slice(0, 4))
    if (!id) return
    if (id === 'play') play({ kind: 'episode', episodeId: ep.id })
    if (id === 'restart') play({ kind: 'episode', episodeId: ep.id }, { fromStart: true })
    if (id === 'watched') void window.myflix.setWatched({ episodeId: ep.id }, !ep.watched)
    if (id === 'reveal') void window.myflix.revealFile(ep.files.find((f) => f.present)!.id)
    if (id.startsWith('prefer:')) {
      const chosen = ep.files.find((f) => f.id === Number(id.slice(7)))
      if (!chosen) return
      for (const f of ep.files) await window.myflix.correct({ type: 'prefer', fingerprint: f.fingerprint, preferred: f.id === chosen.id })
      toast('Cette copie sera utilisée')
    }
  }

  return (
    <button
      className={`ep-row ${ep.watched && dimWatched ? 'is-watched' : ''} ${playing ? 'is-playing' : ''}`}
      data-nav-item
      disabled={false}
      aria-disabled={!ep.available}
      onClick={() => (ep.available ? play({ kind: 'episode', episodeId: ep.id }) : toast(offline ? 'Le disque de cet épisode n’est pas connecté.' : 'Le fichier de cet épisode n’est plus là.'))}
      onContextMenu={(e) => void menu(e)}
    >
      <span className="ep-num">{pad(ep.episode)}</span>
      {thumbs && (
        <span className="ep-still" aria-hidden>
          {ep.meta?.still && <img src={tmdbImage(ep.meta.still, 'w300')} alt="" loading="lazy" decoding="async" draggable={false} onError={(e) => (e.currentTarget.style.display = 'none')} />}
        </span>
      )}
      <span className="ep-main">
        <span className="ep-title">
          {ep.title ?? `Épisode ${ep.episode}`}
          {ep.episodeEnd ? <span className="dim"> et {ep.episodeEnd}</span> : null}
        </span>
        <span className="ep-meta">
          {playing && <span className="tag tag-live">En lecture</span>}
          {ep.watched && <span className="tag tag-seen">Vu</span>}
          {!ep.watched && ep.position > 0 && <span>Arrêté à {Math.round(pct)} %</span>}
          {formatDuration(ep.duration) && <span>{formatDuration(ep.duration)}</span>}
          {copies > 1 && <span>{copies} copies</span>}
          {offline && <span className="tag tag-off">Disque non connecté</span>}
          {missing && <span className="tag">Fichier supprimé</span>}
        </span>
        {ep.meta?.overview && <span className="ep-overview">{ep.meta.overview}</span>}
      </span>
      {pct > 0 && !ep.watched && (
        <span className="ep-meter">
          <span style={{ width: `${pct}%` }} />
        </span>
      )}
    </button>
  )
}

function EpisodeList({ episodes, playingId, dimWatched, thumbs }: { episodes: EpisodeItem[]; playingId: number | null; dimWatched: boolean; thumbs: boolean }): React.JSX.Element {
  const scrollRef = useContext(ScrollContext)
  const listRef = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const el = listRef.current
    const sc = scrollRef?.current
    if (el && sc) setOffset(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop)
  }, [scrollRef, episodes.length])
  const v = useVirtualizer({
    count: episodes.length,
    getScrollElement: () => scrollRef?.current ?? null,
    estimateSize: () => (thumbs ? 112 : 84),
    overscan: 8,
    scrollMargin: offset
  })
  return (
    <div ref={listRef} className="ep-list" style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((row) => {
        const ep = episodes[row.index]
        return (
          <div key={ep.id} className="ep-slot" data-nav-row style={{ transform: `translateY(${row.start - offset}px)`, height: row.size }}>
            <EpisodeRow ep={ep} playing={ep.id === playingId} dimWatched={dimWatched} thumbs={thumbs} />
          </div>
        )
      })}
    </div>
  )
}

export function ShowPage({ showKey, lib, player }: { showKey: string; lib: LibrarySnapshot; player: PlayerState | null }): React.JSX.Element {
  const { play, navigate, toast } = useApp()
  const [settings] = useSettings()
  const tmdb = useTmdbStatus()
  const [show, setShow] = useState<ShowDetail | null | undefined>(undefined)
  const [season, setSeason] = useState<number | null>(null)
  const [dialog, setDialog] = useState<'rename' | 'merge' | 'match' | null>(null)

  const reload = useCallback(() => void window.myflix.getShow(showKey).then(setShow), [showKey])
  useEffect(() => reload(), [reload, lib])
  // live progress while this show is playing
  const playingHere = player?.active && player.showKey === showKey
  useEffect(() => {
    if (playingHere) reload()
  }, [playingHere, player?.target, Math.floor((player?.position ?? 0) / 10), reload])

  useEffect(() => {
    if (show && (season === null || !show.seasons.includes(season))) {
      setSeason(show.next?.season ?? show.seasons[0] ?? null)
    }
  }, [show, season])

  if (show === undefined) return <div className="page" />
  if (!show) {
    return (
      <div className="empty">
        <h1>Cette série n’est plus dans la bibliothèque</h1>
        <button className="btn" onClick={() => navigate({ name: 'home' })}>
          Retour à l’accueil
        </button>
      </div>
    )
  }

  const episodes = show.episodes.filter((e) => e.season === season)
  const allSeasons = [...new Set(show.episodes.map((e) => e.season))].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
  const playingId = playingHere && player?.target?.kind === 'episode' ? player.target.episodeId : null
  const next = show.next
  const setPrefs = (p: ShowPrefsPatch): void =>
    void window.myflix
      .setShowPrefs(show.key, p)
      .then(reload)
      .catch((err: unknown) => toast(errorMessage(err)))
  const defaultAction: EndAction = settings?.endActionDefault ?? 'keep'
  const endAction: EndAction = show.prefs.endAction ?? defaultAction
  const otherShows = lib.shows.filter((s) => s.key !== show.key)

  const more = async (): Promise<void> => {
    const id = await window.myflix.contextMenu([
      { id: 'rename', label: 'Renommer la série…' },
      { id: 'merge', label: 'Fusionner avec une autre série…', enabled: otherShows.length > 0 },
      { id: 'movies', label: 'Ce sont des films, pas une série' },
      ...(tmdb?.hasKey ? [{ id: 'match', label: show.meta ? 'Ce n’est pas la bonne série ?' : 'Chercher cette série sur TMDB…' }] : []),
      { id: 'all-seen', label: 'Tout marquer comme vu', separatorBefore: true },
      { id: 'season-seen', label: `Marquer la saison ${season} comme vue` }
    ])
    if (id === 'rename' || id === 'merge' || id === 'match') setDialog(id)
    if (id === 'movies') {
      await window.myflix.correct({ type: 'show', showKey: show.key, data: { asMovies: true } })
      toast('Les fichiers sont maintenant rangés dans les films')
      navigate({ name: 'movies' })
    }
    if (id === 'all-seen' || id === 'season-seen') {
      for (const e of show.episodes) if (!e.watched && (id === 'all-seen' || e.season === season)) await window.myflix.setWatched({ episodeId: e.id }, true)
    }
  }

  return (
    <div className="detail">
      <div className="detail-backdrop">
        <GeneratedArt title={show.title} shape="wide" image={show.meta?.backdrop} size="w1280" />
      </div>
      <div className="detail-head">
        <GeneratedArt title={show.title} year={show.year} className="detail-poster" image={show.meta?.poster} size="w500" />
        <div className="detail-info">
          <h1 className="detail-title">{show.title}</h1>
          <p className="detail-meta">
            {show.year && <span>{show.year}</span>}
            <span>{show.seasons.length > 1 ? `${show.seasons.length} saisons` : `Saison ${show.seasons[0] ?? 1}`}</span>
            {show.meta?.genres.length ? <span>{show.meta.genres.slice(0, 3).join(', ')}</span> : null}
            {show.meta?.rating ? <span className="rating">{show.meta.rating.toFixed(1).replace('.', ',')}/10</span> : null}
            <span>
              {show.watchedCount} sur {show.episodeCount} épisodes vus
            </span>
            {show.offline && <span className="tag tag-off">Disque non connecté</span>}
            {show.needsReview && (
              <button className="tag tag-review" onClick={() => navigate({ name: 'review' })}>
                À vérifier
              </button>
            )}
          </p>
          {show.meta?.overview && <p className="detail-overview">{show.meta.overview}</p>}
          <div className="actions" data-nav-row>
            {next ? (
              <button className="btn btn-primary btn-big" data-nav-item autoFocus onClick={() => play({ kind: 'episode', episodeId: next.episodeId })}>
                <span className="play-glyph" aria-hidden />
                {next.resume ? 'Reprendre' : 'Lecture'} {episodeCode(next.season, next.episode)}
              </button>
            ) : (
              <span className="dim">{show.offline ? 'Branche le disque pour regarder.' : 'Tous les épisodes disponibles sont vus.'}</span>
            )}
            <button className="btn btn-big" data-nav-item onClick={() => void more()} aria-label="Plus d’actions">
              Plus…
            </button>
          </div>
          <div className="prefs">
            <label className="switch">
              <input type="checkbox" checked={show.prefs.autoplay !== false} onChange={(e) => setPrefs({ autoplay: e.target.checked })} />
              <span>Lecture automatique de l’épisode suivant</span>
            </label>
            <label className="pref-select">
              <span>Après un épisode</span>
              <select
                value={show.prefs.endAction ?? 'default'}
                onChange={(e) => setPrefs({ endAction: e.target.value === 'default' ? null : (e.target.value as EndAction) })}
              >
                <option value="default">Réglage général ({END_ACTION_LABEL[defaultAction].toLowerCase()})</option>
                <option value="keep">{END_ACTION_LABEL.keep}</option>
                <option value="mark">{END_ACTION_LABEL.mark}</option>
                <option value="trash">{END_ACTION_LABEL.trash}</option>
              </select>
            </label>
            {endAction === 'trash' && (
              <p className="pref-note">
                Une fois vu jusqu’au bout, l’épisode part dans {OS.trash}, jamais pendant sa lecture.
                {settings?.confirmTrash ? ' Myflix te le demande quand tu fermes la fenêtre de lecture.' : ' Sans confirmation : tu peux annuler tant que Myflix est ouvert.'}
              </p>
            )}
          </div>
          <IntroBox show={show} setPrefs={setPrefs} />
        </div>
      </div>

      {allSeasons.length > 1 && (
        <div className="season-tabs" role="tablist" data-nav-row>
          {allSeasons.map((s) => (
            <button key={s} role="tab" data-nav-item aria-selected={s === season} className={s === season ? 'on' : ''} onClick={() => setSeason(s)}>
              {s === 0 ? 'Épisodes spéciaux' : `Saison ${s}`}
            </button>
          ))}
        </div>
      )}
      {allSeasons.length <= 1 && <h2 className="season-heading">{season === 0 ? 'Épisodes spéciaux' : `Saison ${season ?? 1}`}</h2>}
      <EpisodeList episodes={episodes} playingId={playingId} dimWatched={endAction !== 'keep'} thumbs={!!show.meta} />
      <p className="hint">Clic droit sur un épisode pour le marquer comme vu, l’afficher {OS.inFileManager} ou choisir une autre copie.</p>

      {dialog === 'match' && (
        <MatchDialog kind="tv" itemKey={show.key} query={show.fileTitle} year={show.year} currentId={show.meta?.tmdbId ?? null} onClose={() => setDialog(null)} />
      )}
      {dialog === 'rename' && <RenameDialog show={show} onClose={() => setDialog(null)} />}
      {dialog === 'merge' && (
        <MergeDialog
          show={show}
          others={otherShows.map((s) => ({ key: s.key, title: s.title }))}
          onClose={(merged) => {
            setDialog(null)
            if (merged) navigate({ name: 'show', key: merged })
          }}
        />
      )}
    </div>
  )
}

const END_ACTION_LABEL: Record<EndAction, string> = {
  keep: 'Garder le fichier',
  mark: 'Marquer comme vu',
  trash: 'Mettre à la corbeille'
}

/** Intro: found automatically per episode; markers set with "i" (or here) win and are shared by the whole show. */
function IntroBox({ show, setPrefs }: { show: ShowDetail; setPrefs: (p: ShowPrefsPatch) => void }): React.JSX.Element {
  const intro = show.prefs.intro
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  useEffect(() => {
    setStart(intro ? formatClock(intro.start) : '')
    setEnd(intro ? formatClock(intro.end) : '')
  }, [intro?.start, intro?.end])

  const autoSkip = (
    <label className="switch">
      <input type="checkbox" checked={show.prefs.autoSkipIntro === true} onChange={(ev) => setPrefs({ autoSkipIntro: ev.target.checked })} />
      <span>Le passer automatiquement</span>
    </label>
  )
  if (!intro) {
    return (
      <div className="intro-box">
        <h3>Générique</h3>
        <span>
          Myflix le trouve tout seul (chapitres du fichier, ou son commun aux épisodes). S’il se trompe, appuie sur <kbd>i</kbd> au début du générique, puis sur <kbd>i</kbd> à la fin : ton repère vaut pour toute la série.
        </span>
        {autoSkip}
      </div>
    )
  }
  const s = parseClock(start)
  const e = parseClock(end)
  const valid = s !== null && e !== null && e - s >= 3
  const commit = (): void => {
    // Fields show whole seconds: save only what the user actually edited.
    const changed = start !== formatClock(intro.start) || end !== formatClock(intro.end)
    if (valid && changed) {
      setPrefs({ intro: { start: start !== formatClock(intro.start) ? s : intro.start, end: end !== formatClock(intro.end) ? e : intro.end } })
    }
  }
  const onKey = (ev: React.KeyboardEvent): void => {
    if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur()
  }
  return (
    <div className="intro-box">
      <h3>Générique</h3>
      <span className="intro-times">
        de
        <input aria-label="Début du générique" value={start} aria-invalid={!valid} onChange={(ev) => setStart(ev.target.value)} onBlur={commit} onKeyDown={onKey} />
        à
        <input aria-label="Fin du générique" value={end} aria-invalid={!valid} onChange={(ev) => setEnd(ev.target.value)} onBlur={commit} onKeyDown={onKey} />
      </span>
      {autoSkip}
      <button className="btn btn-quiet btn-small" onClick={() => setPrefs({ intro: null })}>
        Réinitialiser
      </button>
    </div>
  )
}

function RenameDialog({ show, onClose }: { show: ShowDetail; onClose: () => void }): React.JSX.Element {
  const [title, setTitle] = useState(show.title)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title="Renommer la série" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return setError('Le nom ne peut pas être vide.')
          void window.myflix
            .correct({ type: 'show', showKey: show.key, data: { title: title.trim() } })
            .then(onClose)
            .catch((err: unknown) => setError(errorMessage(err)))
        }}
      >
        <label>
          Nom affiché
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <p className="dim">Si ce nom est celui d’une autre série de ta bibliothèque, les deux seront réunies.</p>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Renommer
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </Modal>
  )
}

function MergeDialog({ show, others, onClose }: { show: ShowDetail; others: { key: string; title: string }[]; onClose: (merged?: string) => void }): React.JSX.Element {
  const [target, setTarget] = useState(others[0]?.key ?? '')
  return (
    <Modal title="Fusionner avec une autre série" onClose={() => onClose()}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void window.myflix.correct({ type: 'show', showKey: show.key, data: { mergeInto: target } }).then(() => onClose(target))
        }}
      >
        <label>
          Les épisodes de « {show.title} » rejoignent
          <select autoFocus value={target} onChange={(e) => setTarget(e.target.value)}>
            {others.map((o) => (
              <option key={o.key} value={o.key}>
                {o.title}
              </option>
            ))}
          </select>
        </label>
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Fusionner
          </button>
          <button type="button" className="btn" onClick={() => onClose()}>
            Annuler
          </button>
        </div>
      </form>
    </Modal>
  )
}
