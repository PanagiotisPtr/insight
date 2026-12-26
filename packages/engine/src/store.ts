import { createHash, randomUUID } from 'node:crypto';
import { ErrorCode, PullRequest, RpcError, type Activity, type Annotation, type Change, type ClientInfo, type FileChange, type SubmitResult, type Thread } from '@insight/protocol';
import {
  DEFAULT_SETTINGS,
  type ChatMessage, type Chip, type Draft, type DraftData, type FileInfo, type Filter, type InboxPage, type InboxRow, type Preview,
  type Comparison, type PullDetail, type SavedView, type Settings, type Snapshot, type SourceAnnotation, type Submission, type Sort, type SortKey, type Status, type Summary, type ViewId, type WalkthroughState,
} from './api-types.ts';
import type { Db } from './db.ts';
import type { Bus } from './bus.ts';
import { approvals, place } from './inbox.ts';
import { findLine, patchLines } from './patch.ts';
import { activityThen, approvalsThen, threadsThen, type Follow } from './past.ts';

type PullRow = { id: string; revision: string; files_revision: string | null; data: string; checked_at: number | null };
type FileRow = { path: string; previous_path: string | null; status: FileChange['status']; additions: number; deletions: number; patch: string | null };
type InboxState = { view: ViewId | null; mention: number; reason: string; snippet: string; wake: string; seen: string };
type Joined = PullRow & InboxState & { has_walkthrough: number };

const STATUS: Record<Status, string | null> = { review: 'Needs your review', waiting: 'Waiting for author', merged: 'Merged', closed: 'Closed', open: null };
const RANK: Status[] = ['review', 'waiting', 'open', 'merged', 'closed'];
const statusOf = (view: ViewId | null, state: PullRequest['state']): Status => view ?? state;
export const BUILT_IN_FILTERS = [
  { key: 'package', label: 'Packages', description: 'Packages the change touches' },
  { key: 'author', label: 'Authors', description: 'Who opened the pull request' },
  { key: 'repo', label: 'Repositories', description: 'Repository' },
  { key: 'file', label: 'Changed files', description: 'Path of a changed file' },
  { key: 'status', label: 'Status', description: 'Where the review stands' },
  { key: 'approval', label: 'Approval', description: 'Approved, or still pending' },
  { key: 'checks', label: 'Checks', description: 'Passing, failing or running' },
];

const SELECT = `SELECT p.id, p.revision, p.files_revision, p.data, i.view, i.mention, i.reason, i.snippet, i.wake, i.seen,
  w.pull_id IS NOT NULL AS has_walkthrough
  FROM pulls p JOIN inbox i ON i.pull_id = p.id LEFT JOIN walkthroughs w ON w.pull_id = p.id`;

const VIEW_WHERE: Record<ViewId, string> = {
  review: `i.view = 'review'`, waiting: `i.view = 'waiting'`, merged: `i.view = 'merged'`,
};
const UNREAD = `i.seen <> i.wake AND (i.view = 'review' OR i.mention = 1)`;
/** Text sorts from A, and everything else with the smallest first. Rows that are equal go by time, the newest first. */
const ORDER: Record<SortKey, string> = {
  title: 'i.by_title COLLATE NOCASE', author: 'i.by_author COLLATE NOCASE', repo: 'i.by_repo COLLATE NOCASE', reason: 'i.reason COLLATE NOCASE', status: 'i.by_status',
  approvals: 'i.by_approvals', checks: 'i.by_checks', changes: 'i.by_changes', walkthrough: 'w.pull_id IS NOT NULL', updated: 'p.updated_at',
};

/** How many comparisons of one pull request stay. */
const COMPARISONS = 16;

/** Every pull request has its current revision in the list, also when the client never sent one. */
function tidy(p: PullRequest): PullRequest {
  const revisions = p.revisions ?? [];
  if (revisions.at(-1)?.id === p.revision) return p;
  const rest = revisions.filter((r) => r.id !== p.revision);
  return { ...p, revisions: [...rest, { id: p.revision, number: (rest.at(-1)?.number ?? 0) + 1, createdAt: p.updatedAt, title: '' }] };
}
export type Before = Map<string, { pull: PullRequest | null; threads: Thread[]; approving: boolean }>;

/** All reads and writes of the SQLite database. */
export class Store {
  /** Pull requests whose walkthrough is being generated now. */
  readonly generating = new Set<string>();
  me: ClientInfo['reviewer'] | null = null;
  private db: Db;
  private bus: Bus;

  constructor(db: Db, bus: Bus) {
    this.db = db;
    this.bus = bus;
    const client = this.clientInfo();
    if (client) this.me = client.reviewer;
    // A crash leaves these behind. Nothing is running any more, so say what we know.
    db.run(`UPDATE submissions SET state = 'unknown' WHERE state = 'sending'`);
    // Nobody stopped these. Insight ended while they were being written.
    for (const table of ['messages', 'summaries', 'attempts']) db.run(`UPDATE ${table} SET state = 'failed' WHERE state = 'streaming'`);
    // An older Insight sorted these.
    if (this.me && db.meta('sort_again')) db.transaction(() => { this.placeAll(); db.setMeta('sort_again', null); });
  }

  clientInfo(): ClientInfo | null {
    const json = this.db.meta('client');
    return json ? (JSON.parse(json) as ClientInfo) : null;
  }

  setClientInfo(info: ClientInfo) {
    const before = this.me;
    this.db.setMeta('client', JSON.stringify(info));
    this.me = info.reviewer;
    if (JSON.stringify(before) !== JSON.stringify(info.reviewer)) this.db.transaction(() => this.placeAll());
  }

  private placeAll() {
    for (const { id } of this.db.all<{ id: string }>('SELECT id FROM pulls')) this.place(id);
  }

  // ---- What the client sends ----

  cursor() { return this.db.meta('cursor'); }

  beginSnapshot() {
    this.db.transaction(() => {
      this.db.setMeta('cursor', null);
      this.db.setMeta('epoch', String(this.epoch() + 1));
    });
  }

  private epoch() { return Number(this.db.meta('epoch') ?? 0); }

  /** Applies a batch and its cursor together, so a crash can never separate them. Returns what changed. */
  applyPush(changes: Change[], cursor: string | null, options: { snapshot: boolean; complete: boolean }) {
    return this.db.transaction(() => {
      const before: Before = new Map();
      const remember = (id: string) => {
        if (!before.has(id)) before.set(id, { pull: this.pull(id), threads: this.threads(id), approving: this.review(id).approving });
      };
      for (const c of changes) this.apply(c, remember);
      const touched = new Set(before.keys());
      if (options.complete) for (const id of this.dropMissing()) touched.add(id);
      for (const id of touched) if (this.exists(id)) this.place(id);
      // Until a snapshot is complete, a restart must ask for all of it again.
      if (cursor !== null && (!options.snapshot || options.complete)) this.db.setMeta('cursor', cursor);
      return before;
    });
  }

  private exists(id: string) { return this.db.get('SELECT 1 FROM pulls WHERE id = ?', id) !== undefined; }

  private apply(change: Change, remember: (id: string) => void) {
    const { db } = this;
    const epoch = this.epoch();
    switch (change.type) {
      case 'pullRequest.set': {
        remember(change.pullRequest.id);
        this.setPull(change.pullRequest);
        break;
      }
      case 'pullRequest.update': {
        const { id, ...patch } = change.pullRequest;
        const now = this.pull(id);
        if (!now) throw new RpcError(ErrorCode.invalidParams, `pullRequest.update is for "${id}", which Insight does not have. Send it with pullRequest.set first.`);
        remember(id);
        // Only what is there replaces something. Null clears a field that may be missing.
        const merged: Record<string, unknown> = { ...now };
        for (const [k, v] of Object.entries(patch)) if (v === null) delete merged[k]; else if (v !== undefined) merged[k] = v;
        const whole = PullRequest.safeParse(merged);
        if (!whole.success) throw new RpcError(ErrorCode.invalidParams, `After pullRequest.update, "${id}" is not a valid pull request: ${whole.error.message}`);
        this.setPull(whole.data);
        break;
      }
      case 'pullRequest.remove':
        remember(change.id);
        this.removePull(change.id);
        break;
      case 'thread.set': {
        const t = change.thread;
        remember(t.pullRequest);
        db.run(`INSERT INTO threads VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET pull_id = excluded.pull_id, epoch = excluded.epoch, data = excluded.data`,
          t.id, t.pullRequest, epoch, JSON.stringify(t));
        this.queueIndex(t.pullRequest);
        break;
      }
      case 'thread.remove': {
        const row = db.get<{ pull_id: string }>('SELECT pull_id FROM threads WHERE id = ?', change.id);
        if (!row) break;
        remember(row.pull_id);
        db.run('DELETE FROM threads WHERE id = ?', change.id);
        this.queueIndex(row.pull_id);
        break;
      }
      case 'annotations.set':
        remember(change.pullRequest);
        db.run(`INSERT INTO annotations VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (pull_id, source) DO UPDATE SET revision = excluded.revision, epoch = excluded.epoch, items = excluded.items`,
          change.pullRequest, change.source, change.revision, epoch, JSON.stringify(change.items));
        break;
      case 'walkthrough.set':
        remember(change.pullRequest);
        this.setWalkthrough(change.pullRequest, change.revision, change.markdown);
        break;
      case 'activity.add': {
        const a = change.activity;
        remember(a.pullRequest);
        db.run('INSERT OR REPLACE INTO activity VALUES (?, ?, ?, ?)', a.id, a.pullRequest, Date.parse(a.at), JSON.stringify(a));
        break;
      }
    }
  }

  private setPull(raw: PullRequest) {
    const { db } = this;
    const p = tidy(raw);
    const was = db.get<{ revision: string }>('SELECT revision FROM pulls WHERE id = ?', p.id)?.revision;
    db.run(`INSERT INTO pulls (id, revision, updated_at, epoch, data, checked_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at, epoch = excluded.epoch, data = excluded.data, checked_at = excluded.checked_at`,
      p.id, p.revision, Date.parse(p.updatedAt), this.epoch(), JSON.stringify(p), Date.now());
    const checks = p.checks.failed > 0 ? 'Failing' : p.checks.passed < p.checks.total ? 'Running' : 'Passing';
    const facets: [string, string][] = [
      ['author', p.author.name], ['repo', p.repo], ['checks', checks],
      ...p.packages.map((v): [string, string] => ['package', v]),
      ...Object.entries(p.fields).flatMap(([k, vs]) => vs.map((v): [string, string] => [k, v])),
    ];
    db.run(`DELETE FROM facets WHERE pull_id = ? AND key NOT IN ('file', 'status', 'approval')`, p.id);
    for (const [k, v] of facets) db.run('INSERT OR IGNORE INTO facets VALUES (?, ?, ?)', p.id, k, v);
    this.queueIndex(p.id);
    // An approval is for the code that was read, so one that was chosen but not sent goes back.
    if (was !== undefined && was !== p.revision) db.run('UPDATE reviews SET approving = 0, cleared = 1 WHERE pull_id = ? AND approving = 1', p.id);
    // A force push can take revisions away, and what was compared with them.
    const left = JSON.stringify(p.revisions.map((r) => r.id));
    db.run(`DELETE FROM comparisons WHERE pull_id = ? AND ((base <> '' AND base NOT IN (SELECT value FROM json_each(?))) OR revision NOT IN (SELECT value FROM json_each(?)))`, p.id, left, left);
  }

  private removePull(id: string) {
    for (const table of ['threads', 'annotations', 'walkthroughs', 'activity']) this.db.run(`DELETE FROM ${table} WHERE pull_id = ?`, id);
    this.db.run('DELETE FROM pulls WHERE id = ?', id);
    this.queueIndex(id);
  }

  private dropMissing() {
    const epoch = this.epoch();
    const touched = new Set<string>();
    for (const { id } of this.db.all<{ id: string }>('SELECT id FROM pulls WHERE epoch < ?', epoch)) {
      this.removePull(id);
      touched.add(id);
    }
    for (const table of ['threads', 'annotations', 'walkthroughs']) {
      for (const { pull_id } of this.db.all<{ pull_id: string }>(`SELECT DISTINCT pull_id FROM ${table} WHERE epoch < ?`, epoch)) {
        touched.add(pull_id);
        this.queueIndex(pull_id);
      }
      this.db.run(`DELETE FROM ${table} WHERE epoch < ?`, epoch);
    }
    return touched;
  }

  setWalkthrough(id: string, revision: string, markdown: string) {
    this.db.run(`INSERT INTO walkthroughs VALUES (?, ?, ?, ?)
      ON CONFLICT (pull_id) DO UPDATE SET revision = excluded.revision, epoch = excluded.epoch, markdown = excluded.markdown`,
      id, revision, this.epoch(), markdown);
    this.setAttempt(id, null);
  }

  attempt(id: string): Summary | null {
    return this.db.get<Summary>('SELECT state, markdown FROM attempts WHERE pull_id = ?', id) ?? null;
  }

  setAttempt(id: string, a: Summary | null) {
    if (a) this.db.run('INSERT OR REPLACE INTO attempts SELECT id, ?, ? FROM pulls WHERE id = ?', a.state, a.markdown, id);
    else this.db.run('DELETE FROM attempts WHERE pull_id = ?', id);
  }

  // ---- Files ----

  /** The newest pull requests come first, so what the reviewer sees is ready soonest. */
  nextWithoutFiles(skip: Set<string>): { id: string; revision: string } | null {
    const rows = this.db.all<{ id: string; revision: string }>(`SELECT p.id, p.revision FROM pulls p JOIN inbox i ON i.pull_id = p.id
      WHERE p.files_revision IS NOT p.revision ORDER BY i.view IS 'review' DESC, i.view IS 'waiting' DESC, p.updated_at DESC LIMIT ?`, skip.size + 1);
    return rows.find((r) => !skip.has(r.id)) ?? null;
  }

  needsFiles(id: string) {
    const r = this.db.get<PullRow>('SELECT * FROM pulls WHERE id = ?', id);
    return r && r.files_revision !== r.revision ? r.revision : null;
  }

  /** Stores the files of one revision and moves drafts to where their lines went. False if a newer revision has arrived. */
  setFiles(id: string, revision: string, files: FileChange[]): boolean {
    return this.db.transaction(() => {
      const row = this.db.get<PullRow>('SELECT * FROM pulls WHERE id = ?', id);
      if (!row || row.revision !== revision) return false;
      // What was the whole change until now can be looked at again later, also offline.
      const old = row.files_revision !== null && row.files_revision !== revision ? this.db.all<FileRow>('SELECT * FROM files WHERE pull_id = ? ORDER BY position', id) : [];
      if (old.length) this.setComparison(id, '', row.files_revision!, old.map((f): FileChange => ({ path: f.path, ...(f.previous_path ? { previousPath: f.previous_path } : {}), status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch })));
      this.db.run('DELETE FROM files WHERE pull_id = ?', id);
      this.db.run(`DELETE FROM facets WHERE pull_id = ? AND key = 'file'`, id);
      files.forEach((f, i) => {
        const hash = createHash('sha1').update(f.status).update(f.patch ?? revision).digest('base64url');
        this.db.run('INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, i, f.path, f.previousPath ?? null, f.status, f.additions, f.deletions, hash, f.patch);
        this.db.run(`INSERT OR IGNORE INTO facets VALUES (?, 'file', ?)`, id, f.path);
      });
      this.db.run('UPDATE pulls SET files_revision = ? WHERE id = ?', revision, id);
      const patches = new Map(files.map((f) => [f.path, f.patch]));
      for (const d of this.drafts(id)) {
        if (d.type !== 'comment' || d.line === null || d.lineText === undefined) continue;
        const patch = patches.get(d.path);
        const line = patch ? findLine(patch, d.side, d.lineText, d.line) : null;
        const { id: draftId, createdAt: _, error: _e, ...data } = d;
        const moved: DraftData = { ...data, line: line ?? d.line, outdated: line === null };
        if (line !== null && d.suggestion) {
          const by = line - d.line;
          moved.suggestion = { ...d.suggestion, startLine: d.suggestion.startLine + by, endLine: d.suggestion.endLine + by };
        }
        this.db.run('UPDATE drafts SET data = ? WHERE id = ?', JSON.stringify(moved), draftId);
      }
      this.queueIndex(id);
      return true;
    });
  }

  patches(id: string) {
    const row = this.db.get<PullRow>('SELECT * FROM pulls WHERE id = ?', id);
    if (!row?.files_revision) return null;
    return {
      revision: row.files_revision,
      files: this.db.all<{ path: string; patch: string | null }>('SELECT path, patch FROM files WHERE pull_id = ? ORDER BY position', id),
    };
  }

  // ---- Between two revisions ----

  setComparison(id: string, base: string, revision: string, files: FileChange[]) {
    return this.db.transaction(() => {
      const known = this.pull(id)?.revisions.map((r) => r.id) ?? [];
      if ((base && !known.includes(base)) || !known.includes(revision)) return false;
      this.db.run('INSERT OR REPLACE INTO comparisons VALUES (?, ?, ?, ?, ?)', id, base, revision, Date.now(), JSON.stringify(files));
      this.db.run(`DELETE FROM comparisons WHERE pull_id = ? AND rowid NOT IN (SELECT rowid FROM comparisons WHERE pull_id = ? ORDER BY used_at DESC, rowid DESC LIMIT ${COMPARISONS})`, id, id);
      return true;
    });
  }

  comparison(id: string, base: string, revision: string): Omit<Comparison, 'summary'> | null {
    const row = this.db.get<{ files: string }>('SELECT files FROM comparisons WHERE pull_id = ? AND base = ? AND revision = ?', id, base, revision);
    if (!row) return null;
    this.db.run('UPDATE comparisons SET used_at = ? WHERE pull_id = ? AND base = ? AND revision = ?', Date.now(), id, base, revision);
    const files = JSON.parse(row.files) as FileChange[];
    return {
      base, revision,
      files: files.map(({ patch, ...f }) => ({ ...f, viewed: false, hasPatch: patch !== null })),
      patches: files.map((f) => ({ path: f.path, patch: f.patch })),
    };
  }

  /** Everything as it was while an earlier revision was the newest. Null when its code is not here. */
  snapshot(id: string, revision: string): Snapshot | null {
    const pull = this.pull(id);
    const code = pull && this.comparison(id, '', revision);
    if (!code) return null;
    const patches = new Map([[revision, new Map(code.patches.map((p) => [p.path, p.patch]))]]);
    const patchOf = (r: string, path: string) => {
      let of = patches.get(r);
      if (!of) {
        const now = r === pull.revision ? this.patches(id) : null;
        patches.set(r, of = new Map((now?.revision === r ? now.files : this.comparison(id, '', r)?.patches ?? []).map((p) => [p.path, p.patch])));
      }
      return of.get(path) ?? null;
    };
    const follow: Follow = (from, at, to) => {
      const before = patchOf(from, at.path), after = patchOf(to, at.path);
      if (!before || !after) return null;
      for (const l of patchLines(before)) if ((at.side === 'old' ? l.old : l.new) === at.line) return findLine(after, at.side, l.text, at.line);
      return null;
    };
    return {
      revision, files: code.files, patches: code.patches, approvals: approvalsThen(pull, revision),
      threads: threadsThen(pull, this.threads(id), revision, follow), activity: activityThen(pull, this.activity(id), revision),
    };
  }

  /** Pull requests in the inbox that changed since the reviewer's last review, so that reading what is new works offline. */
  nextWithoutComparison(skip: Set<string>): { id: string; base: string; revision: string } | null {
    const rows = this.db.all<{ id: string; base: string; revision: string }>(`SELECT p.id, i.reviewed AS base, p.revision FROM inbox i JOIN pulls p ON p.id = i.pull_id
      WHERE i.view IN ('review', 'waiting') AND i.reviewed IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM comparisons c WHERE c.pull_id = p.id AND c.base = i.reviewed AND c.revision = p.revision) ORDER BY p.updated_at DESC LIMIT ?`, skip.size + 1);
    return rows.find((r) => !skip.has(`${r.id} ${r.base} ${r.revision}`)) ?? null;
  }

  summary(id: string, base: string, revision: string): Summary | null {
    return this.db.get<Summary>('SELECT state, markdown FROM summaries WHERE pull_id = ? AND base = ? AND revision = ?', id, base, revision) ?? null;
  }

  setSummary(id: string, base: string, revision: string, s: Summary) {
    if (this.exists(id)) this.db.run('INSERT OR REPLACE INTO summaries VALUES (?, ?, ?, ?, ?)', id, base, revision, s.state, s.markdown);
  }

  checkedAt(id: string) { return this.db.get<PullRow>('SELECT * FROM pulls WHERE id = ?', id)?.checked_at ?? null; }
  setChecked(id: string) { this.db.run('UPDATE pulls SET checked_at = ? WHERE id = ?', Date.now(), id); }

  private files(id: string): FileInfo[] {
    return this.db.all<{ path: string; previous_path: string | null; status: FileInfo['status']; additions: number; deletions: number; viewed: number; has_patch: number }>(
      `SELECT f.path, f.previous_path, f.status, f.additions, f.deletions, v.hash IS f.hash AS viewed, f.patch IS NOT NULL AS has_patch
       FROM files f LEFT JOIN viewed v ON v.pull_id = f.pull_id AND v.path = f.path WHERE f.pull_id = ? ORDER BY f.position`, id)
      .map((f) => ({
        path: f.path, ...(f.previous_path ? { previousPath: f.previous_path } : {}), status: f.status,
        additions: f.additions, deletions: f.deletions, viewed: f.viewed === 1, hasPatch: f.has_patch === 1,
      }));
  }

  setViewed(id: string, path: string, viewed: boolean) {
    if (viewed) this.db.run('INSERT OR REPLACE INTO viewed SELECT pull_id, path, hash FROM files WHERE pull_id = ? AND path = ?', id, path);
    else this.db.run('DELETE FROM viewed WHERE pull_id = ? AND path = ?', id, path);
  }

  // ---- Inbox ----

  pull(id: string): PullRequest | null {
    const row = this.db.get<{ data: string }>('SELECT data FROM pulls WHERE id = ?', id);
    return row ? tidy(JSON.parse(row.data) as PullRequest) : null;
  }

  threads(id: string): Thread[] {
    return this.db.all<{ data: string }>('SELECT data FROM threads WHERE pull_id = ? ORDER BY id', id).map((r) => JSON.parse(r.data) as Thread);
  }

  inboxState(id: string) { return this.db.get<InboxState>('SELECT * FROM inbox WHERE pull_id = ?', id); }

  private place(id: string) {
    const pull = this.pull(id);
    if (!pull || !this.me) return;
    const p = place(pull, this.threads(id), this.me);
    const a = approvals(pull);
    const status = statusOf(p.view, pull.state);
    const { failed, passed, total } = pull.checks;
    const row = {
      view: p.view, mention: p.mention ? 1 : 0, reason: p.reason, snippet: p.snippet, wake: p.wake, reviewed: p.reviewed,
      by_title: pull.title, by_author: pull.author.name, by_repo: `${pull.repo} ${String(pull.number).padStart(9, '0')}`, by_status: RANK.indexOf(status),
      by_approvals: a.needed ? Math.min(1, a.given.length / a.needed) : 1, by_changes: pull.additions + pull.deletions,
      // Failing ones first, then those that still run, passed, and without checks.
      by_checks: failed ? failed / (total + 1) - 1 : !total ? 2 : passed / total,
    };
    const names = Object.keys(row);
    this.db.run(`INSERT INTO inbox (pull_id, ${names.join(', ')}) VALUES (?${', ?'.repeat(names.length)}) ON CONFLICT (pull_id) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`).join(', ')}`, id, ...Object.values(row));
    this.db.run(`DELETE FROM facets WHERE pull_id = ? AND key IN ('status', 'approval')`, id);
    this.db.run(`INSERT INTO facets VALUES (?, 'approval', ?)`, id, a.given.length >= a.needed ? 'Approved' : 'Pending');
    if (STATUS[status]) this.db.run(`INSERT INTO facets VALUES (?, 'status', ?)`, id, STATUS[status]);
  }

  private row(r: Joined): InboxRow {
    const p = JSON.parse(r.data) as PullRequest;
    return {
      id: r.id, repo: p.repo, number: p.number, title: p.title, author: p.author, reason: r.reason, snippet: r.snippet, status: statusOf(r.view, p.state),
      unread: r.seen !== r.wake && (r.view === 'review' || r.mention === 1), additions: p.additions, deletions: p.deletions, updatedAt: p.updatedAt,
      approvals: { given: approvals(p).given.length, needed: p.approvals.needed }, checks: p.checks, walkthrough: this.walkthroughState(r.id, r.has_walkthrough === 1, p.walkthroughs),
    };
  }

  private walkthroughState(id: string, has: boolean, allowed: boolean): WalkthroughState {
    if (this.generating.has(id)) return 'busy';
    if (has) return 'ready';
    return allowed && this.clientInfo()?.capabilities.walkthroughGenerate ? 'none' : 'unsupported';
  }

  /** SQL that keeps pull requests matching every key, and any value within a key. */
  private where(chips: Chip[]) {
    const byKey = new Map<string, string[]>();
    for (const c of chips) byKey.set(c.key, [...(byKey.get(c.key) ?? []), c.value]);
    const sql: string[] = [];
    const args: string[] = [];
    for (const [key, values] of byKey) {
      sql.push(`p.id IN (SELECT pull_id FROM facets WHERE key = ? AND value IN (${values.map(() => '?').join(',')}))`);
      args.push(key, ...values);
    }
    return { sql: sql.length ? sql.join(' AND ') : '1', args };
  }

  inbox(view: ViewId, limit: number, sort?: Sort): InboxPage {
    return this.page(VIEW_WHERE[view], [], limit, sort);
  }

  filtered(chips: Chip[], limit: number, sort?: Sort): InboxPage {
    const w = this.where(chips);
    return this.page(w.sql, w.args, limit, sort);
  }

  among(ids: string[], limit: number, sort?: Sort): InboxPage {
    return this.page('p.id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)], limit, sort);
  }

  private page(where: string, args: string[], limit: number, sort: Sort = { by: 'updated', down: true }): InboxPage {
    const n = this.db.get<{ total: number; unread: number }>(
      `SELECT count(*) AS total, coalesce(sum(${UNREAD}), 0) AS unread FROM pulls p JOIN inbox i ON i.pull_id = p.id WHERE ${where}`, ...args)!;
    const rows = this.db.all<Joined>(`${SELECT} WHERE ${where} ORDER BY ${ORDER[sort.by]} ${sort.down ? 'DESC' : 'ASC'}, p.updated_at DESC, p.id LIMIT ?`, ...args, limit).map((r) => this.row(r));
    return { rows, ...n };
  }

  /** Every id that matches the chips. */
  matchingIds(chips: Chip[]): string[] {
    const w = this.where(chips);
    return this.db.all<{ id: string }>(`SELECT p.id FROM pulls p WHERE ${w.sql}`, ...w.args).map((r) => r.id);
  }

  rows(ids: string[]): InboxRow[] {
    return ids.flatMap((id) => {
      const r = this.db.get<Joined>(`${SELECT} WHERE p.id = ?`, id);
      return r ? [this.row(r)] : [];
    });
  }

  /** The values of one filter among the pull requests that match, most common first. */
  facetValues(key: string, want: string, chips: Chip[], ids: string[] | null, limit = 200) {
    const w = this.where(chips.filter((c) => c.key !== key));
    const taken = new Set(chips.filter((c) => c.key === key).map((c) => c.value));
    const inIds = ids ? `AND p.id IN (SELECT value FROM json_each(?))` : '';
    const rows = this.db.all<{ value: string; count: number; data: string }>(
      `SELECT f.value, count(*) AS count, p.data FROM facets f JOIN pulls p ON p.id = f.pull_id
       WHERE f.key = ? AND instr(lower(f.value), lower(?)) > 0 AND ${w.sql} ${inIds} GROUP BY f.value ORDER BY count DESC, f.value LIMIT ?`,
      key, want, ...w.args, ...(ids ? [JSON.stringify(ids)] : []), limit + taken.size);
    return rows.filter((r) => !taken.has(r.value)).slice(0, limit)
      .map((r) => ({ value: r.value, count: r.count, ...(key === 'author' ? { avatar: (JSON.parse(r.data) as PullRequest).author } : {}) }));
  }

  viewCounts() {
    return (Object.keys(VIEW_WHERE) as ViewId[]).map((id) => {
      const n = this.db.get<{ count: number; unread: number }>(
        `SELECT count(*) AS count, coalesce(sum(${UNREAD}), 0) AS unread FROM inbox i JOIN pulls p ON p.id = i.pull_id WHERE ${VIEW_WHERE[id]}`)!;
      return { id, ...n };
    });
  }

  /** The number on the Dock icon. */
  unread() { return this.db.get<{ n: number }>(`SELECT count(*) AS n FROM inbox i JOIN pulls p ON p.id = i.pull_id WHERE ${UNREAD}`)!.n; }

  markSeen(id: string) {
    return this.db.run('UPDATE inbox SET seen = wake WHERE pull_id = ? AND seen <> wake', id).changes > 0;
  }

  preview(id: string): Preview | null {
    const row = this.rows([id])[0];
    const pull = this.pull(id);
    if (!row || !pull) return null;
    return {
      row, summary: pull.summary, details: pull.details,
      files: this.db.all('SELECT path, additions, deletions FROM files WHERE pull_id = ? ORDER BY additions + deletions DESC, position LIMIT 5', id),
      fileCount: this.db.get<{ n: number }>('SELECT count(*) AS n FROM files WHERE pull_id = ?', id)!.n,
      approvals: approvals(pull),
    };
  }

  // ---- One pull request ----

  detail(id: string): Omit<PullDetail, 'fresh'> | null {
    const pull = this.pull(id);
    const row = this.rows([id])[0];
    if (!pull || !row) return null;
    const files = this.needsFiles(id) === null ? this.files(id) : null;
    const walk = this.db.get<{ revision: string; markdown: string }>('SELECT * FROM walkthroughs WHERE pull_id = ?', id);
    return {
      pull, row, files,
      walkthrough: walk ? { markdown: walk.markdown, stale: walk.revision !== pull.revision } : null,
      attempt: this.attempt(id),
      threads: this.threads(id),
      annotations: this.annotations(id, pull.revision),
      activity: this.activity(id),
      drafts: this.drafts(id),
      approvals: approvals(pull),
      review: this.review(id),
      submission: this.db.get<Submission>('SELECT id, state, message FROM submissions WHERE pull_id = ? ORDER BY created_at DESC LIMIT 1', id) ?? null,
      messages: this.messages(id),
    };
  }

  private activity(id: string) { return this.db.all<{ data: string }>('SELECT data FROM activity WHERE pull_id = ? ORDER BY at DESC LIMIT 200', id).map((r) => JSON.parse(r.data) as Activity); }

  private annotations(id: string, revision: string): SourceAnnotation[] {
    const dismissed = new Set(this.db.all<{ k: string }>(`SELECT source || char(0) || annotation_id AS k FROM dismissed WHERE pull_id = ?`, id).map((r) => r.k));
    return this.db.all<{ source: string; revision: string; items: string }>('SELECT * FROM annotations WHERE pull_id = ? ORDER BY source', id)
      .flatMap((r) => (JSON.parse(r.items) as Annotation[])
        .filter((a) => !dismissed.has(`${r.source}\0${a.id}`))
        .map((a) => ({ ...a, source: r.source, revision: r.revision, stale: r.revision !== revision })));
  }

  dismiss(id: string, source: string, annotation: string, dismissed: boolean) {
    if (dismissed) this.db.run('INSERT OR IGNORE INTO dismissed VALUES (?, ?, ?)', id, source, annotation);
    else this.db.run('DELETE FROM dismissed WHERE pull_id = ? AND source = ? AND annotation_id = ?', id, source, annotation);
  }

  // ---- Drafts and submitting ----

  drafts(id: string): Draft[] {
    return this.db.all<{ id: string; created_at: number; data: string }>('SELECT * FROM drafts WHERE pull_id = ? ORDER BY created_at, rowid', id)
      .map((r) => ({ id: r.id, createdAt: r.created_at, ...(JSON.parse(r.data) as DraftData) }));
  }

  draftOwner(id: string) { return this.db.get<{ pull_id: string }>('SELECT pull_id FROM drafts WHERE id = ?', id)?.pull_id ?? null; }

  addDraft(pullId: string, data: DraftData): string {
    const id = randomUUID();
    this.db.transaction(() => {
      // Resolving a thread twice before submitting cancels out.
      if (data.type === 'resolve') {
        const same = this.drafts(pullId).find((d) => d.type === 'resolve' && d.threadId === data.threadId);
        if (same) this.removeDraft(same.id);
        const thread = this.threads(pullId).find((t) => t.id === data.threadId);
        if (thread?.resolved === data.resolved) return;
      }
      this.db.run('INSERT INTO drafts VALUES (?, ?, ?, ?)', id, pullId, Date.now(), JSON.stringify(data));
    });
    return id;
  }

  updateDraft(id: string, patch: Partial<DraftData>) {
    const row = this.db.get<{ data: string }>('SELECT data FROM drafts WHERE id = ?', id);
    if (!row) return;
    const { error: _, ...data } = { ...JSON.parse(row.data), ...patch } as DraftData & { error?: string };
    this.db.run('UPDATE drafts SET data = ? WHERE id = ?', JSON.stringify(data), id);
  }

  removeDraft(id: string) { this.db.run('DELETE FROM drafts WHERE id = ?', id); }

  private review(id: string): PullDetail['review'] {
    const r = this.db.get<{ approving: number; decision: 'comment' | 'requestChanges'; summary: string; cleared: number }>('SELECT * FROM reviews WHERE pull_id = ?', id);
    return { approving: r?.approving === 1, decision: r?.decision ?? 'comment', summary: r?.summary ?? '', cleared: r?.cleared === 1 };
  }

  setReview(id: string, patch: Partial<Omit<PullDetail['review'], 'cleared'>>) {
    const now = this.review(id);
    const r = { ...now, ...patch, cleared: now.cleared && patch.approving === undefined };
    this.db.run('INSERT OR REPLACE INTO reviews (pull_id, approving, decision, summary, cleared) VALUES (?, ?, ?, ?, ?)', id, r.approving ? 1 : 0, r.decision, r.summary, r.cleared ? 1 : 0);
  }

  createSubmission(id: string, pullId: string, payload: unknown) {
    this.db.run(`INSERT INTO submissions VALUES (?, ?, 'sending', ?, ?, NULL)`, id, pullId, Date.now(), JSON.stringify(payload));
  }

  setSubmission(id: string, state: Submission['state'], message: string | null) {
    this.db.run('UPDATE submissions SET state = ?, message = ? WHERE id = ?', state, message, id);
  }

  submissionPayload<T>(id: string): T | null {
    const row = this.db.get<{ payload: string }>('SELECT payload FROM submissions WHERE id = ?', id);
    return row ? (JSON.parse(row.payload) as T) : null;
  }

  unknownSubmissions() {
    return this.db.all<{ id: string; pull_id: string }>(`SELECT id, pull_id FROM submissions WHERE state = 'unknown'`);
  }

  /** Removes what was posted and keeps what was not, in one step with the resulting threads. */
  finishSubmission(id: string, pullId: string, sent: string[], result: SubmitResult) {
    return this.db.transaction(() => {
      const failed = new Map(result.failed.map((f) => [f.id, f.reason]));
      const posted = result.status === 'accepted' ? sent : result.status === 'partial' ? sent.filter((i) => !failed.has(i)) : [];
      const drafts = new Map(this.drafts(pullId).map((d) => [d.id, d]));
      for (const id of posted) {
        const d = drafts.get(id);
        // The annotation lives on as the posted comment.
        if (d?.type === 'comment' && d.origin) this.dismiss(pullId, d.origin.source, d.origin.annotationId, true);
        this.removeDraft(id);
      }
      for (const [draft, error] of failed) {
        const row = this.db.get<{ data: string }>('SELECT data FROM drafts WHERE id = ?', draft);
        if (row) this.db.run('UPDATE drafts SET data = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.data), error }), draft);
      }
      if (result.status === 'accepted' || (result.status === 'partial' && result.decisionPosted)) this.db.run('DELETE FROM reviews WHERE pull_id = ?', pullId);
      this.setSubmission(id, result.status, result.message ?? null);
      const before = this.applyPush([...this.myReview(id, pullId, result), ...result.changes], null, { snapshot: false, complete: false });
      if (result.status === 'accepted') this.markSeen(pullId);
      return before;
    });
  }

  /** What was just posted counts at once, also when the client does not send it back. What it does send comes after this and wins. */
  private myReview(submission: string, pullId: string, result: SubmitResult): Change[] {
    const pull = this.pull(pullId);
    const sent = this.submissionPayload<{ revision: string; decision: PullRequest['reviews'][number]['decision']; summary: string }>(submission);
    if (!result.decisionPosted || !pull || !sent || !this.me) return [];
    const { id, name, avatar } = this.me;
    const review = { person: { id, name, ...(avatar ? { avatar } : {}) }, decision: sent.decision, revision: sent.revision, summary: sent.summary, at: new Date().toISOString() };
    return [{ type: 'pullRequest.update', pullRequest: { id: pullId, reviews: [...pull.reviews, review] } }];
  }

  // ---- AI chat ----

  messages(id: string, conversation?: string): ChatMessage[] {
    return this.db.all<{ id: string; conversation: string; role: ChatMessage['role']; text: string; refs: string; state: ChatMessage['state']; created_at: number }>(
      `SELECT * FROM messages WHERE pull_id = ? AND (? IS NULL OR conversation = ?) ORDER BY created_at, rowid`, id, conversation ?? null, conversation ?? null)
      .map((m) => ({ id: m.id, conversation: m.conversation, role: m.role, text: m.text, references: JSON.parse(m.refs), state: m.state, createdAt: m.created_at }));
  }

  saveMessage(pullId: string, m: ChatMessage) {
    this.db.run(`INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET text = excluded.text, refs = excluded.refs, state = excluded.state`,
      m.id, pullId, m.conversation, m.role, m.text, JSON.stringify(m.references), m.state, m.createdAt);
  }

  // ---- Views and settings ----

  savedViews(): SavedView[] {
    return this.db.all<{ id: string; name: string; icon: string; filter: string }>('SELECT * FROM views ORDER BY position, id').map((v) => {
      const filter = JSON.parse(v.filter) as Filter;
      const { total, unread } = filter.text ? { total: 0, unread: 0 } : this.filtered(filter.chips, 0);
      return { id: v.id, name: v.name, icon: v.icon, filter, count: total, unread };
    });
  }

  addView(name: string, filter: Filter, icon = 'filter') {
    const id = randomUUID();
    this.db.run('INSERT INTO views SELECT ?, ?, ?, ?, coalesce(max(position), 0) + 1 FROM views', id, name, icon, JSON.stringify(filter));
    return id;
  }

  renameView(id: string, name: string) { this.db.run('UPDATE views SET name = ? WHERE id = ?', name, id); }
  removeView(id: string) { this.db.run('DELETE FROM views WHERE id = ?', id); }

  settings(): Settings {
    const saved = Object.fromEntries(this.db.all<{ key: string; value: string }>('SELECT * FROM settings').map((r) => [r.key, JSON.parse(r.value)])) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...saved, panels: { ...DEFAULT_SETTINGS.panels, ...saved.panels } };
  }

  setSettings(patch: Partial<Settings>) {
    for (const [k, v] of Object.entries(patch)) this.db.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', k, JSON.stringify(v));
  }

  resetSettings() { this.db.run('DELETE FROM settings'); }

  // ---- Search index queue ----

  private queueIndex(id: string) {
    this.db.run('INSERT INTO index_queue VALUES (?, 1) ON CONFLICT (pull_id) DO UPDATE SET version = version + 1', id);
  }

  queueEverything() {
    this.db.run('INSERT INTO index_queue SELECT id, 1 FROM pulls WHERE true ON CONFLICT (pull_id) DO UPDATE SET version = version + 1');
  }

  /** Pull requests that text search does not know yet, or not in their latest form. */
  waitingForIndex() {
    return new Set(this.db.all<{ pull_id: string }>('SELECT pull_id FROM index_queue').map((q) => q.pull_id));
  }

  indexBatch(limit: number) {
    return this.db.all<{ pull_id: string; version: number }>(
      'SELECT q.* FROM index_queue q LEFT JOIN pulls p ON p.id = q.pull_id ORDER BY p.updated_at DESC LIMIT ?', limit);
  }

  indexed(batch: { pull_id: string; version: number }[]) {
    this.db.transaction(() => {
      for (const b of batch) this.db.run('DELETE FROM index_queue WHERE pull_id = ? AND version = ?', b.pull_id, b.version);
    });
  }

  meta(key: string) { return this.db.meta(key); }
  setMeta(key: string, value: string | null) { this.db.setMeta(key, value); }

  changed(ids: Iterable<string>) {
    for (const id of ids) this.bus.emit({ type: 'pull', id, what: 'data' });
    this.bus.emit({ type: 'inbox' });
  }
}
