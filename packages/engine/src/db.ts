import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Each entry upgrades the database by one version. Never edit an entry that has shipped; add a new one. */
export const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

  -- What the client sent. "epoch" marks the snapshot a row was last seen in.
  CREATE TABLE pulls (
    id TEXT PRIMARY KEY, revision TEXT NOT NULL, updated_at INTEGER NOT NULL, epoch INTEGER NOT NULL,
    files_revision TEXT, data TEXT NOT NULL
  );
  CREATE INDEX pulls_updated ON pulls (updated_at DESC);
  CREATE TABLE facets (
    pull_id TEXT NOT NULL REFERENCES pulls ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (key, value, pull_id)
  ) WITHOUT ROWID;
  CREATE INDEX facets_pull ON facets (pull_id, key);
  CREATE TABLE threads (id TEXT PRIMARY KEY, pull_id TEXT NOT NULL, epoch INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX threads_pull ON threads (pull_id);
  CREATE TABLE annotations (
    pull_id TEXT NOT NULL, source TEXT NOT NULL, revision TEXT NOT NULL, epoch INTEGER NOT NULL, items TEXT NOT NULL,
    PRIMARY KEY (pull_id, source)
  ) WITHOUT ROWID;
  CREATE TABLE walkthroughs (pull_id TEXT PRIMARY KEY, revision TEXT NOT NULL, epoch INTEGER NOT NULL, markdown TEXT NOT NULL);
  CREATE TABLE activity (id TEXT PRIMARY KEY, pull_id TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX activity_pull ON activity (pull_id, at DESC);
  CREATE TABLE files (
    pull_id TEXT NOT NULL REFERENCES pulls ON DELETE CASCADE, position INTEGER NOT NULL, path TEXT NOT NULL,
    previous_path TEXT, status TEXT NOT NULL, additions INTEGER NOT NULL, deletions INTEGER NOT NULL,
    hash TEXT NOT NULL, patch TEXT,
    PRIMARY KEY (pull_id, position)
  );

  -- What the reviewer did. Never deleted by a sync.
  CREATE TABLE inbox (
    pull_id TEXT PRIMARY KEY, view TEXT, mention INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
    snippet TEXT NOT NULL DEFAULT '', wake TEXT NOT NULL DEFAULT '', seen TEXT NOT NULL DEFAULT '', done TEXT
  );
  CREATE INDEX inbox_view ON inbox (view);
  CREATE TABLE viewed (pull_id TEXT NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (pull_id, path)) WITHOUT ROWID;
  CREATE TABLE drafts (id TEXT PRIMARY KEY, pull_id TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX drafts_pull ON drafts (pull_id);
  CREATE TABLE reviews (pull_id TEXT PRIMARY KEY, approving INTEGER NOT NULL DEFAULT 0, decision TEXT NOT NULL DEFAULT 'comment', summary TEXT NOT NULL DEFAULT '');
  CREATE TABLE submissions (id TEXT PRIMARY KEY, pull_id TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL, message TEXT);
  CREATE INDEX submissions_pull ON submissions (pull_id, created_at DESC);
  CREATE TABLE dismissed (pull_id TEXT NOT NULL, source TEXT NOT NULL, annotation_id TEXT NOT NULL, PRIMARY KEY (pull_id, source, annotation_id)) WITHOUT ROWID;
  CREATE TABLE messages (
    id TEXT PRIMARY KEY, pull_id TEXT NOT NULL, conversation TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
    refs TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_pull ON messages (pull_id, conversation, created_at);
  CREATE TABLE views (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'filter', filter TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

  -- Work that must survive a restart.
  CREATE TABLE index_queue (pull_id TEXT PRIMARY KEY, version INTEGER NOT NULL) WITHOUT ROWID;
  `,
  `
  -- What the author changed from one revision to another. "files" is JSON in the form of the contract.
  CREATE TABLE comparisons (
    pull_id TEXT NOT NULL REFERENCES pulls ON DELETE CASCADE, base TEXT NOT NULL, revision TEXT NOT NULL,
    used_at INTEGER NOT NULL, files TEXT NOT NULL, PRIMARY KEY (pull_id, base, revision)
  );
  CREATE TABLE summaries (
    pull_id TEXT NOT NULL REFERENCES pulls ON DELETE CASCADE, base TEXT NOT NULL, revision TEXT NOT NULL,
    state TEXT NOT NULL, markdown TEXT NOT NULL, PRIMARY KEY (pull_id, base, revision)
  );
  -- A walkthrough that is being written, or that did not finish.
  CREATE TABLE attempts (pull_id TEXT PRIMARY KEY REFERENCES pulls ON DELETE CASCADE, state TEXT NOT NULL, markdown TEXT NOT NULL);
  -- The revision of the reviewer's own last review, while it can still be compared with.
  ALTER TABLE inbox ADD COLUMN reviewed TEXT;
  -- When the client last said that this is how the pull request looks.
  ALTER TABLE pulls ADD COLUMN checked_at INTEGER;
  -- Set when a new revision took back an approval that was not sent yet.
  ALTER TABLE reviews ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0;
  -- Rows from before know nothing about revisions, so ask for everything once more and sort it again.
  DELETE FROM meta WHERE key = 'cursor';
  INSERT INTO meta SELECT 'sort_again', '1' WHERE EXISTS (SELECT 1 FROM pulls);
  `,  `
  -- A pull request is in one of three places: needs your review, waiting for author or merged. Nobody marks it done by hand any more.
  UPDATE inbox SET done = NULL;
  -- What the columns of the table sort by.
  ALTER TABLE inbox ADD COLUMN by_title TEXT; ALTER TABLE inbox ADD COLUMN by_author TEXT; ALTER TABLE inbox ADD COLUMN by_repo TEXT;
  ALTER TABLE inbox ADD COLUMN by_status INTEGER; ALTER TABLE inbox ADD COLUMN by_approvals REAL; ALTER TABLE inbox ADD COLUMN by_checks REAL; ALTER TABLE inbox ADD COLUMN by_changes INTEGER;
  INSERT OR REPLACE INTO meta SELECT 'sort_again', '1' WHERE EXISTS (SELECT 1 FROM pulls);
  `,
  `
  -- Threads now say where they were on earlier revisions, so ask for everything once more.
  -- A comparison with an empty "base" is the whole change of an earlier revision, as it was then.
  DELETE FROM meta WHERE key = 'cursor';
  `,
];

export type Db = ReturnType<typeof openDb>;

export function openDb(file: string, migrations = MIGRATIONS) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('cache_size = -64000');
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version > migrations.length) throw new Error('This database was made by a newer version of Insight. Update Insight to open it.');
  for (let v = version; v < migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }

  const cache = new Map<string, Database.Statement>();
  const prepare = (sql: string) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    return s;
  };
  return {
    get: <T>(sql: string, ...args: unknown[]) => prepare(sql).get(...args) as T | undefined,
    all: <T>(sql: string, ...args: unknown[]) => prepare(sql).all(...args) as T[],
    run: (sql: string, ...args: unknown[]) => prepare(sql).run(...args),
    transaction: <T>(work: () => T): T => db.transaction(work)(),
    meta: (key: string) => (prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null,
    setMeta: (key: string, value: string | null) => {
      if (value === null) prepare('DELETE FROM meta WHERE key = ?').run(key);
      else prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
    },
    close: () => db.close(),
  };
}
