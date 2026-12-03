import Database from 'better-sqlite3'

export type DB = Database.Database

/**
 * Ordered schema migrations. Each entry runs once, in a transaction, and bumps
 * PRAGMA user_version. Never edit a shipped migration: append a new one.
 */
const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE library_folders (
    id           INTEGER PRIMARY KEY,
    path         TEXT NOT NULL UNIQUE,
    added_at     INTEGER NOT NULL,
    last_scan_at INTEGER,
    online       INTEGER NOT NULL DEFAULT 1
  );

  -- One row per video file found on disk (or known but on an unplugged disk).
  CREATE TABLE files (
    id            INTEGER PRIMARY KEY,
    path          TEXT NOT NULL UNIQUE,
    folder_id     INTEGER NOT NULL REFERENCES library_folders(id) ON DELETE CASCADE,
    rel_path      TEXT NOT NULL,
    fingerprint   TEXT NOT NULL,
    size          INTEGER NOT NULL,
    mtime         INTEGER NOT NULL,
    present       INTEGER NOT NULL DEFAULT 1,
    kind          TEXT NOT NULL CHECK (kind IN ('episode', 'movie')),
    show_key      TEXT,
    season        INTEGER,
    episode       INTEGER,
    episode_end   INTEGER,
    episode_title TEXT,
    movie_key     TEXT,
    resolution    INTEGER,
    absolute      INTEGER NOT NULL DEFAULT 0,
    review        TEXT NOT NULL DEFAULT '[]',
    added_at      INTEGER NOT NULL,
    last_seen_at  INTEGER NOT NULL
  );
  CREATE INDEX files_show ON files(show_key, season, episode);
  CREATE INDEX files_movie ON files(movie_key);
  CREATE INDEX files_fingerprint ON files(fingerprint);

  -- Shows and movies are logical items: they survive their files (history is kept).
  CREATE TABLE shows (
    key        TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    year       INTEGER,
    prefs      TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE episodes (
    id             INTEGER PRIMARY KEY,
    show_key       TEXT NOT NULL,
    season         INTEGER NOT NULL,
    episode        INTEGER NOT NULL,
    title          TEXT,
    watched        INTEGER NOT NULL DEFAULT 0,
    watched_at     INTEGER,
    position       REAL NOT NULL DEFAULT 0,
    duration       REAL,
    last_played_at INTEGER,
    created_at     INTEGER NOT NULL,
    UNIQUE (show_key, season, episode)
  );

  CREATE TABLE movies (
    key            TEXT PRIMARY KEY,
    title          TEXT NOT NULL,
    year           INTEGER,
    prefs          TEXT NOT NULL DEFAULT '{}',
    watched        INTEGER NOT NULL DEFAULT 0,
    watched_at     INTEGER,
    position       REAL NOT NULL DEFAULT 0,
    duration       REAL,
    last_played_at INTEGER,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );

  -- Manual corrections ("À vérifier"), durable and applied over detection.
  --   scope 'file'   target = file fingerprint  data = FileCorrection
  --   scope 'show'   target = show key          data = ShowCorrection
  --   scope 'prefer' target = file fingerprint  data = {}  (preferred duplicate)
  CREATE TABLE corrections (
    scope      TEXT NOT NULL,
    target     TEXT NOT NULL,
    data       TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (scope, target)
  );
  `,
  /* 2 */ `
  -- TMDB link per show / movie. tmdb_id NULL + locked = the user chose "no match".
  CREATE TABLE metadata (
    item_key   TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('tv', 'movie')),
    tmdb_id    INTEGER,
    locked     INTEGER NOT NULL DEFAULT 0,
    data       TEXT,
    status     TEXT NOT NULL CHECK (status IN ('ok', 'none', 'error')),
    query      TEXT,
    fetched_at INTEGER NOT NULL
  );

  CREATE TABLE episode_meta (
    tmdb_id INTEGER NOT NULL,
    season  INTEGER NOT NULL,
    episode INTEGER NOT NULL,
    data    TEXT NOT NULL,
    PRIMARY KEY (tmdb_id, season, episode)
  );

  -- Raw TMDB answers (never the API key): no needless call, works offline once cached.
  CREATE TABLE http_cache (
    key        TEXT PRIMARY KEY,
    body       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );
  `,
  /* 3 */ `
  -- Intro found by comparing the sound of neighbouring episodes (one row per file).
  -- intro_start/intro_end NULL: analysed, no intro found. size: redo if the file changes.
  CREATE TABLE intro_detect (
    path        TEXT PRIMARY KEY,
    size        INTEGER NOT NULL,
    intro_start REAL,
    intro_end   REAL,
    algo        INTEGER NOT NULL,
    analyzed_at INTEGER NOT NULL
  );
  `,
  /* 4 */ `
  -- End credits found the same way, from the last minutes of each file.
  -- from_end: seconds before the end where they start; NULL: analysed, none found.
  CREATE TABLE credits_detect (
    path        TEXT PRIMARY KEY,
    size        INTEGER NOT NULL,
    from_end    REAL,
    algo        INTEGER NOT NULL,
    analyzed_at INTEGER NOT NULL
  );
  `
]

export function openDatabase(file: string): DB {
  const db = new Database(file)
  db.pragma('journal_mode = WAL') // crash-safe, concurrent reads
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v])
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
}
