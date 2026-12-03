import { useEffect, useState } from 'react'
import type { AppInfo, LibrarySnapshot, MpvStatus } from '@shared/types'
import { useApp } from '../lib/app'
import { useMpvStatus, useSettings, useTmdbStatus, useTrashState } from '../lib/data'
import { errorMessage } from '../lib/format'
import { OS } from '../lib/os'

export function SettingsPage({ lib }: { lib: LibrarySnapshot }): React.JSX.Element {
  const { toast, showMpvSetup } = useApp()
  const [settings, update] = useSettings()
  const polledMpv = useMpvStatus()
  const [chosenMpv, setMpv] = useState<MpvStatus | null>(null)
  const mpv = chosenMpv ?? polledMpv
  const trash = useTrashState()
  const tmdb = useTmdbStatus()
  const [keyInput, setKeyInput] = useState('')
  const [keyError, setKeyError] = useState<string | null>(null)
  const [keyBusy, setKeyBusy] = useState(false)
  const saveKey = (): void => {
    setKeyBusy(true)
    setKeyError(null)
    window.myflix
      .setTmdbKey(keyInput)
      .then(() => {
        setKeyInput('')
        toast('Clé TMDB enregistrée : les affiches arrivent')
      })
      .catch((e: unknown) => setKeyError(errorMessage(e)))
      .finally(() => setKeyBusy(false))
  }
  const add = (): void => void window.myflix.addFolder().catch((e: unknown) => toast(errorMessage(e)))

  return (
    <div className="page settings">
      <h1 className="page-title">Réglages</h1>

      <section className="set-section">
        <h2>Dossiers de la bibliothèque</h2>
        <p className="dim">Myflix lit ces dossiers et surveille les nouveaux téléchargements. Il ne renomme, ne déplace et ne modifie jamais tes fichiers.</p>
        <ul className="folder-list">
          {lib.folders.map((f) => (
            <li key={f.id}>
              <div>
                <strong>{f.name}</strong>
                <span className="path">{f.path}</span>
              </div>
              {!f.online && <span className="tag tag-off">Disque non connecté</span>}
              <span className="dim">
                {f.fileCount} vidéo{f.fileCount > 1 ? 's' : ''}
              </span>
              <button className="btn btn-quiet" onClick={() => void window.myflix.removeFolder(f.id)}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button className="btn btn-primary" onClick={add}>
            Ajouter un dossier
          </button>
          <button className="btn" onClick={() => void window.myflix.rescan()}>
            Analyser à nouveau
          </button>
        </div>
      </section>

      <section className="set-section" id="tmdb">
        <h2>Affiches et résumés</h2>
        {tmdb?.hasKey ? (
          <>
            <p>
              Les affiches, les résumés et les titres d’épisodes viennent de TMDB, puis restent sur ton Mac.
              {tmdb.pending > 0 ? ` Mise à jour en cours, encore ${tmdb.pending}…` : ''}
            </p>
            {tmdb.error && <p className="error">{tmdb.error}</p>}
            <div className="actions">
              <button className="btn" onClick={() => void window.myflix.refreshMetadata().catch((e: unknown) => toast(errorMessage(e)))}>
                Mettre à jour les informations
              </button>
              <button className="btn btn-quiet" onClick={() => void window.myflix.clearTmdbKey()}>
                Retirer la clé
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Myflix peut afficher les vraies affiches et les résumés grâce à TMDB, une base de films et de séries gratuite. Il te faut une clé, gratuite elle aussi :
            </p>
            <ol className="steps">
              <li>
                Crée un compte sur{' '}
                <button className="link link-accent" onClick={() => void window.myflix.openExternal('https://www.themoviedb.org/signup')}>
                  themoviedb.org
                </button>
                .
              </li>
              <li>
                Ouvre{' '}
                <button className="link link-accent" onClick={() => void window.myflix.openExternal('https://www.themoviedb.org/settings/api')}>
                  Paramètres › API
                </button>{' '}
                et demande une clé (usage personnel).
              </li>
              <li>Copie la « Clé d’API » et colle-la ici.</li>
            </ol>
            <form
              className="key-form"
              onSubmit={(e) => {
                e.preventDefault()
                saveKey()
              }}
            >
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Clé d’API TMDB"
                aria-label="Clé d’API TMDB"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={!keyInput.trim() || keyBusy}>
                {keyBusy ? 'Vérification…' : 'Enregistrer'}
              </button>
            </form>
            {keyError && <p className="error">{keyError}</p>}
          </>
        )}
        <p className="dim">
          La clé est rangée {OS.keyStore}. Myflix n’envoie à TMDB que les titres à chercher, rien d’autre. Ce produit utilise l’API TMDB mais n’est ni
          approuvé ni certifié par TMDB.
        </p>
      </section>

      <section className="set-section">
        <h2>Lecteur vidéo</h2>
        {mpv?.found ? (
          <p>
            mpv est installé <span className="path">{mpv.path}</span>{' '}
            <button className="link" onClick={() => void window.myflix.chooseMpv().then(setMpv).catch((e: unknown) => toast(errorMessage(e)))}>
              Changer
            </button>
          </p>
        ) : (
          <div className="actions">
            <p>mpv n’est pas installé : il faut l’installer pour lire tes vidéos.</p>
            <button className="btn btn-primary" onClick={showMpvSetup}>
              Installer mpv
            </button>
          </div>
        )}
      </section>

      {settings && (
        <>
          <section className="set-section">
            <h2>Lecture</h2>
            <label className="set-row">
              <span>Compte à rebours avant l’épisode suivant</span>
              <select value={settings.countdownSeconds} onChange={(e) => update({ countdownSeconds: Number(e.target.value) })}>
                {[0, 3, 5, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Aucun' : `${n} secondes`}
                  </option>
                ))}
              </select>
            </label>
            <label className="set-row">
              <span>Demander « Tu es toujours là ? »</span>
              <select value={settings.stillWatchingAfter} onChange={(e) => update({ stillWatchingAfter: Number(e.target.value) })}>
                <option value={0}>Jamais</option>
                {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                  <option key={n} value={n}>
                    Après {n} épisodes d’affilée
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="set-section">
            <h2>Épisodes terminés</h2>
            <p className="dim">Réglage par défaut. Chaque série peut avoir le sien, sur sa fiche.</p>
            <label className="set-row">
              <span>Quand un épisode est vu jusqu’au bout</span>
              <select value={settings.endActionDefault} onChange={(e) => update({ endActionDefault: e.target.value as 'keep' | 'mark' | 'trash' })}>
                <option value="keep">Garder le fichier</option>
                <option value="mark">Le marquer comme vu (grisé)</option>
                <option value="trash">Le mettre à la corbeille</option>
              </select>
            </label>
            <label className="set-row switch">
              <input type="checkbox" checked={settings.confirmTrash} onChange={(e) => update({ confirmTrash: e.target.checked })} />
              <span>Me demander confirmation avant de mettre à la corbeille</span>
            </label>
            <p className="dim">
              Un fichier ne part jamais pendant sa lecture, seulement une fois l’épisode terminé, et uniquement s’il est dans un dossier de la bibliothèque. Il va dans {OS.trash} : rien
              n’est supprimé définitivement. Avec la confirmation, Myflix pose la question quand tu fermes la fenêtre de lecture.
            </p>
            {trash?.undo && (
              <div className="actions">
                <button className="btn" onClick={() => void window.myflix.undoTrash()}>
                  Remettre {trash.undo.label}
                </button>
              </div>
            )}
          </section>

          <section className="set-section">
            <h2>Audio et sous-titres</h2>
            <label className="set-row">
              <span>Langue audio préférée</span>
              <select value={settings.audioPref} onChange={(e) => update({ audioPref: e.target.value as 'vf' | 'vo' })} disabled={settings.alwaysVOWithFrSubs}>
                <option value="vf">Version française (VF)</option>
                <option value="vo">Version originale (VO)</option>
              </select>
            </label>
            <label className="set-row">
              <span>Sous-titres en VO</span>
              <select value={settings.subtitlePref} onChange={(e) => update({ subtitlePref: e.target.value as 'fr' | 'en' | 'none' })} disabled={settings.alwaysVOWithFrSubs}>
                <option value="fr">Français</option>
                <option value="en">Anglais</option>
                <option value="none">Aucun</option>
              </select>
            </label>
            <label className="set-row switch">
              <input type="checkbox" checked={settings.forcedSubsOnlyWithVF} onChange={(e) => update({ forcedSubsOnlyWithVF: e.target.checked })} />
              <span>En VF, afficher seulement les sous-titres forcés (panneaux, dialogues étrangers)</span>
            </label>
            <label className="set-row switch">
              <input type="checkbox" checked={settings.alwaysVOWithFrSubs} onChange={(e) => update({ alwaysVOWithFrSubs: e.target.checked })} />
              <span>Toujours en VO avec sous-titres français</span>
            </label>
            <p className="dim">Si tu changes de piste pendant la lecture (touches j et v), ton choix est retenu pour toute la série.</p>
          </section>

          <section className="set-section">
            <h2>Analyse des dossiers</h2>
            <label className="set-row">
              <span>Ignorer les vidéos de moins de</span>
              <select value={settings.minFileSizeMB} onChange={(e) => update({ minFileSizeMB: Number(e.target.value) })}>
                {[0, 20, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Ne rien ignorer' : `${n} Mo`}
                  </option>
                ))}
              </select>
            </label>
            <p className="dim">Une vidéo seule dans son dossier est toujours gardée, même petite.</p>
          </section>

          <section className="set-section">
            <h2>Raccourcis pendant la lecture</h2>
            <dl className="keys">
              <dt>Espace</dt><dd>Pause</dd>
              <dt>← →</dt><dd>Reculer ou avancer de 10 s</dd>
              <dt>↑ ↓</dt><dd>Volume</dd>
              <dt>f</dt><dd>Plein écran</dd>
              <dt>n / p</dt><dd>Épisode suivant ou précédent</dd>
              <dt>i</dt><dd>Passer le générique (la première fois : i au début, puis i à la fin)</dd>
              <dt>Maj + I</dt><dd>Repérer à nouveau le générique</dd>
              <dt>m</dt><dd>Couper le son</dd>
              <dt>j / v</dt><dd>Changer les sous-titres ou l’audio</dd>
              <dt>Échap</dt><dd>Annuler l’épisode suivant</dd>
              <dt>q</dt><dd>Quitter la lecture</dd>
            </dl>
          </section>
        </>
      )}
      <VersionLine />
    </div>
  )
}

/** Small « Myflix 0.1.0 · version 5c00b2f · 3 déc. 2026 à 01:22 » line, to know which build runs. */
function VersionLine(): React.JSX.Element | null {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    void window.myflix.getAppInfo().then(setInfo)
  }, [])
  if (!info) return null
  const parts = [`Myflix ${info.version}`]
  if (info.commit) parts.push(`version ${info.commit}${info.dirty ? ' + modifications' : ''}`)
  if (info.builtAt) {
    const d = new Date(info.builtAt)
    parts.push(`construite le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`)
  }
  if (!info.packaged) parts.push('mode développement')
  return <p className="version-line">{parts.join(' · ')}</p>
}
