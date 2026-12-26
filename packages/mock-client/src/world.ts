import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { applyPatch, structuredPatch } from 'diff';
import type { Annotation, ChangeInput, FileChange, Person, PullRequest, Revision, SubmitResult, Thread } from '@insight/client-sdk';
import * as content from './content.ts';
import type { FileText } from './content.ts';
import { huge, made, roll, toChange } from './generate.ts';
import { aiko, everyone, jonas, mina, others, priya, sam, tomas } from './people.ts';

/** One step in the history of the made-up world. A restart replays these. */
type Entry = {
  changes: ChangeInput[];
  code?: { pull: string; revision: string; files: FileText[] | 'huge' };
  submission?: { id: string; result: SubmitResult };
};
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export const RETRY = 'src/delivery/retry.ts', WORKER = 'src/delivery/worker.ts', LIMITS = 'src/config/limits.ts', TEST = 'test/retry.test.ts';
export const WALKTHROUGH = `# Retry webhook deliveries with backoff

Failed webhooks used to retry every 30 seconds, three times, and then disappear. This change spaces the retries out and keeps the deliveries that never succeed.

## Limits

A delivery now gets five attempts, and no wait should be longer than a minute. Both limits apply to every endpoint.

[limits.ts:2-3](src/config/limits.ts#L2-L3)

## Working out the wait

The wait starts at one second and doubles after each failure: 1, 2, 4, 8, then 16 seconds. A little randomness is added on top so that thousands of failed deliveries do not come back at the same moment.

[retry.ts:21-24](src/delivery/retry.ts#L21-L24) [retry.test.ts:39-44](test/retry.test.ts#L39-L44)

## When to stop

- After the last attempt, a delivery moves to the dead letter queue instead of being dropped.
- If the endpoint rejects the request outright, it goes there straight away.

[retry.ts:14-16](src/delivery/retry.ts#L14-L16) [worker.ts:33](src/delivery/worker.ts#L33)

## Please check

Do you agree with what counts as a permanent error? The status codes are listed in \`isPermanent\`.`;

export const aiNote: Annotation = {
  id: 'jitter-after-limit', path: RETRY, side: 'new', startLine: 23, endLine: 23, startColumn: 10, endColumn: 38, tone: 'warn', title: 'Possible bug',
  body: 'Jitter is added after the limit, so a wait can go up to 250 ms past `MAX_DELAY`.',
  suggestion: { startLine: 23, endLine: 23, text: '  return Math.min(base + jitter(250), MAX_DELAY);' },
};
export const ciNote: Annotation = {
  id: 'never-waits-longer', path: RETRY, side: 'new', startLine: 23, endLine: 23, tone: 'bad', title: 'Test failed just now',
  body: '“never waits longer than the limit” expected at most 60000 and got 60118.',
};

type Seed = {
  number: number; repo: string; title: string; author: Person; ago: number; branch: string; summary: string; packages: string[]; team: string;
  files: FileText[]; needs: number; revision?: string; earlier?: { title: string; ago: number; files: FileText[] }[]; checks: [number, number];
  details: PullRequest['details']; requests?: PullRequest['reviewRequests']; reviews?: PullRequest['reviews'];
  description?: string; merged?: Person; walkthroughs?: boolean; createdAgo?: number;
};

/** The current revision is always r1 on day one. The first one is r0, and any between them follow it. */
const earlierId = (_: Seed, i: number) => (i === 0 ? 'r0' : `r0-${i}`);

/** A new file that shares most lines with one that went is the same file under another name, as Git sees it. */
function alike(a: string | null, b: string | null) {
  if (a === null || b === null) return false;
  const x = a.split('\n').filter(Boolean), y = b.split('\n').filter(Boolean), lines = new Set(x);
  return y.filter((l) => lines.has(l)).length * 2 >= Math.max(x.length, y.length);
}

/** The state behind the client: what a code host, a CI service and an AI service would know. */
export class World {
  epoch = '';
  seq = 0;
  readonly pulls = new Map<string, PullRequest>();
  readonly threads = new Map<string, Thread>();
  readonly annotations = new Map<string, Extract<ChangeInput, { type: 'annotations.set' }>>();
  readonly walkthroughs = new Map<string, Extract<ChangeInput, { type: 'walkthrough.set' }>>();
  readonly activity: Extract<ChangeInput, { type: 'activity.add' }>[] = [];
  readonly submissions = new Map<string, SubmitResult>();
  onCommit: (changes: ChangeInput[], cursor: string) => void = () => {};
  private code = new Map<string, FileText[] | 'huge'>();
  private log: Entry[] = [];
  private file: string | null;

  constructor(file: string | null, extra: number) {
    this.file = file;
    let entries: Entry[] = [];
    let base = Date.now();
    if (file && existsSync(file)) {
      const [head, ...rest] = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const h = JSON.parse(head!) as { base: number; extra: number };
      if (h.extra === extra) {
        base = h.base;
        // The last line can be cut short by a crash.
        entries = rest.flatMap((l) => { try { return [JSON.parse(l) as Entry]; } catch { return []; } });
      }
    }
    this.epoch = base.toString(36);
    this.seed(base, extra);
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      // Written beside it and moved, because being killed halfway must not lose what happened.
      writeFileSync(`${file}.new`, [{ base, extra }, ...entries].map((e) => JSON.stringify(e)).join('\n') + '\n');
      renameSync(`${file}.new`, file);
    }
    for (const e of entries) this.apply(e);
  }

  get cursor() { return `${this.epoch}:${this.seq}`; }

  /** Everything after a cursor, or null when that cursor is not from this world. */
  since(cursor: string | null): { changes: ChangeInput[]; cursor: string }[] | null {
    const [epoch, seq] = cursor?.split(':') ?? [];
    const from = Number(seq);
    if (epoch !== this.epoch || !Number.isInteger(from) || from > this.seq) return null;
    return this.log.slice(from).map((e, i) => ({ changes: e.changes, cursor: `${this.epoch}:${from + i + 1}` }));
  }

  snapshot(): ChangeInput[] {
    return [
      ...[...this.pulls.values()].map((pullRequest): ChangeInput => ({ type: 'pullRequest.set', pullRequest })),
      ...[...this.threads.values()].map((thread): ChangeInput => ({ type: 'thread.set', thread })),
      ...this.annotations.values(), ...this.walkthroughs.values(), ...this.activity,
    ];
  }

  commit(entry: Entry) {
    if (this.file) appendFileSync(this.file, JSON.stringify(entry) + '\n');
    this.apply(entry);
    this.onCommit(entry.changes, this.cursor);
  }

  private apply(e: Entry) {
    this.log.push(e);
    this.seq++;
    this.take(e);
  }

  private take(e: Entry) {
    if (e.code) this.code.set(`${e.code.pull}@${e.code.revision}`, e.code.files);
    if (e.submission) this.submissions.set(e.submission.id, e.submission.result);
    for (const c of e.changes) {
      if (c.type === 'pullRequest.set') {
        // Data from before revisions existed does not list them, so the ones known here stay.
        const p = c.pullRequest as PullRequest, known = p.revisions ?? this.pulls.get(p.id)?.revisions ?? [];
        this.pulls.set(p.id, { ...p, revisions: known.at(-1)?.id === p.revision ? known : [...known, { id: p.revision, number: (known.at(-1)?.number ?? 0) + 1, createdAt: p.updatedAt, title: '' }] });
      } else if (c.type === 'pullRequest.update') this.pulls.set(c.pullRequest.id, { ...this.pulls.get(c.pullRequest.id)!, ...c.pullRequest } as PullRequest);
      else if (c.type === 'pullRequest.remove') this.pulls.delete(c.id);
      else if (c.type === 'thread.set') this.threads.set(c.thread.id, c.thread as Thread);
      else if (c.type === 'thread.remove') this.threads.delete(c.id);
      else if (c.type === 'annotations.set') this.annotations.set(`${c.pullRequest} ${c.source}`, c);
      else if (c.type === 'walkthrough.set') this.walkthroughs.set(c.pullRequest, c);
      else this.activity.push(c);
    }
  }

  files(pull: string, revision: string): FileText[] | 'huge' | null {
    const known = this.code.get(`${pull}@${revision}`);
    if (known) return known;
    // The extra pull requests are worked out when someone asks, so thousands of them cost nothing.
    const i = /#(\d+)$/.exec(pull)?.[1];
    return i && this.pulls.get(pull)?.revision === revision ? made(Number(i)).files : null;
  }

  /** What the author changed between two revisions. What only came from the target branch is left out. */
  compare(pull: string, base: string, revision: string): FileText[] | 'huge' | null {
    const a = this.files(pull, base), b = this.files(pull, revision);
    if (!a || !b) return null;
    if (a === 'huge' || b === 'huge') return a === b ? [] : 'huge';
    const key = (f: FileText) => f.previousPath ?? f.path;
    const after = new Map(b.map((f) => [key(f), f]));
    const out: FileText[] = [], gone: FileText[] = [];
    for (const f of a) {
      const g = after.get(key(f));
      after.delete(key(f));
      if (!g) { gone.push(f); continue; }
      // The author's old version, on top of what the target branch looks like now.
      const moved = f.new !== null && f.old !== null && g.old !== null && f.old !== g.old ? applyPatch(f.new, structuredPatch('a', 'a', f.old, g.old, undefined, undefined, { context: 1 })) : f.new;
      out.push({ path: g.path, ...(f.path === g.path ? {} : { previousPath: f.path }), old: moved === false ? f.new : moved, new: g.new });
    }
    for (const g of after.values()) {
      const i = g.old === null ? gone.findIndex((f) => f.old === null && alike(f.new, g.new)) : -1;
      const from = i >= 0 ? gone.splice(i, 1)[0]! : null;
      if (from) out.push({ path: g.path, previousPath: from.path, old: from.new, new: g.new });
      else out.push(g);
    }
    // Files that are not part of the change any more look like the target branch again.
    for (const f of gone) out.push({ path: f.path, old: f.new, new: f.old });
    return out.filter((f) => f.previousPath || f.old !== f.new);
  }

  /** Forgets the code of revisions that a force push removed. */
  forget(pull: string, revisions: string[]) { for (const r of revisions) this.code.delete(`${pull}@${r}`); }

  changes(pull: string, revision: string, base?: string): FileChange[] | null {
    if (base !== undefined) {
      const c = this.compare(pull, base, revision);
      return c === 'huge' ? huge().map((x) => x.change) : c && c.map(toChange);
    }
    const f = this.files(pull, revision);
    return f === 'huge' ? huge().map((x) => x.change) : f && f.map(toChange);
  }

  // ---- The world on day one ----

  private seed(now: number, extra: number) {
    const at = (ago: number) => new Date(now - ago).toISOString();
    const seeds: Seed[] = [
      {
        number: 482, repo: 'acme/relay', title: 'Retry webhook deliveries with backoff', author: mina, ago: 8 * MIN, createdAgo: 2 * HOUR, branch: 'mina/backoff', packages: ['@acme/delivery', '@acme/config'], team: 'Delivery',
        summary: 'Failed webhooks now wait longer between each attempt, up to five tries. After the fifth, the delivery moves to a dead letter queue instead of being dropped.',
        description: 'Failed webhooks used to retry every 30 seconds, three times, and then disappear.\n\n- Waits start at one second and double each time, up to one minute\n- After five attempts a delivery moves to the **dead letter queue**\n- `replay` sends one of them again by hand',
        files: content.backoff(), needs: 2, revision: 'Allow five attempts, and replay by hand', earlier: [{ title: 'Double the wait after each failure', ago: 2 * HOUR, files: content.backoffFirst() }, { title: 'Keep failed deliveries and test the waits', ago: 40 * MIN, files: content.backoffSecond() }], checks: [41, 42],
        details: [{ label: 'CI', value: '41 of 42 checks passed', tone: 'bad' }, { label: 'Coverage', value: '92% of new lines', tone: 'good' }, { label: 'Code owners', value: 'Delivery team', tone: 'neutral' }],
        requests: [{ person: sam.id, label: 'Review requested', reason: 'Replaces the fixed 30 s retry with exponential backoff' }],
      },
      {
        number: 479, repo: 'acme/relay', title: 'Stop duplicate sends when two workers wake together', author: tomas, ago: 25 * MIN, createdAgo: 6 * HOUR, branch: 'tomas/claim-lock', packages: ['@acme/queue', '@acme/delivery'], team: 'Delivery',
        summary: 'Two workers could pick up the same delivery at once. Each delivery is now locked inside the transaction that reads it.',
        files: content.claim, needs: 2, revision: 'Move the lock inside the transaction', earlier: [{ title: 'Lock a delivery before sending it', ago: 6 * HOUR, files: content.claimFirst }], checks: [42, 42],
        details: [{ label: 'CI', value: 'All 42 checks passed', tone: 'good' }, { label: 'Coverage', value: '100% of new lines', tone: 'good' }, { label: 'Threads', value: '1 waiting for you', tone: 'neutral' }],
        requests: [{ person: sam.id, label: 'Review requested' }],
        reviews: [{ person: jonas, decision: 'approve', revision: 'r0', summary: '', at: at(3 * HOUR) }],
      },
      {
        number: 1207, repo: 'acme/gateway', title: 'Rotate signing keys without a restart', author: priya, ago: HOUR, createdAgo: 9 * HOUR, branch: 'priya/key-ring', packages: ['@acme/auth'], team: 'Security',
        summary: 'The gateway reloads its signing keys when they change. Old keys stay valid for ten minutes so requests in flight still verify.',
        files: content.keys, needs: 2, revision: 'Ignore a key that is already in use', earlier: [{ title: 'Reload signing keys when they change', ago: 9 * HOUR, files: content.keysFirst }, { title: 'Keep old keys for ten minutes', ago: 5 * HOUR, files: content.keysSecond }], checks: [118, 118],
        details: [{ label: 'CI', value: 'All 118 checks passed', tone: 'good' }, { label: 'Secret scan', value: 'Nothing found', tone: 'good' }, { label: 'Code owners', value: 'Security team', tone: 'neutral' }],
        requests: [{ team: 'Security', label: 'Security owner', reason: 'Touches src/auth, which needs an owner to approve' }],
        reviews: [{ person: jonas, decision: 'requestChanges', revision: 'r0-1', summary: 'One case is missing.', at: at(4 * HOUR) }, { person: jonas, decision: 'approve', revision: 'r1', summary: '', at: at(50 * MIN) }],
      },
      {
        number: 865, repo: 'acme/console', title: 'Show delivery history on the endpoint page', author: jonas, ago: 3 * HOUR, createdAgo: 2 * DAY, branch: 'jonas/history', packages: ['@acme/console', '@acme/delivery'], team: 'Console',
        summary: 'Adds a table of recent deliveries to each endpoint, with the response code and a button to send again.',
        files: content.history(true), needs: 2, revision: 'Load older deliveries in pages', earlier: [{ title: 'Show the latest deliveries', ago: 2 * DAY, files: content.historyFirst() }, { title: 'Merge main', ago: 4 * HOUR, files: content.history(false) }], checks: [63, 63],
        details: [{ label: 'CI', value: 'All 63 checks passed', tone: 'good' }, { label: 'Preview deploy', value: 'Ready', tone: 'good' }, { label: 'Visual diff', value: '3 screens changed', tone: 'neutral' }],
        reviews: [{ person: sam, decision: 'approve', revision: 'r0', summary: 'Looks great.', at: at(DAY) }],
      },
      {
        number: 310, repo: 'acme/docs', title: 'Document retry limits and the dead letter queue', author: aiko, ago: 5 * HOUR, createdAgo: 7 * HOUR, branch: 'aiko/retry-docs', packages: ['@acme/docs'], team: 'Docs',
        summary: 'Explains when a delivery is retried, how long each wait is and how to replay deliveries that failed for good.',
        files: content.docs, needs: 1, revision: 'Add a table of the waits', earlier: [{ title: 'Explain when a delivery is retried', ago: 7 * HOUR, files: content.docsFirst }], checks: [6, 6], walkthroughs: false,
        details: [{ label: 'CI', value: 'All 6 checks passed', tone: 'good' }, { label: 'Preview deploy', value: 'Ready', tone: 'good' }],
        requests: [{ person: sam.id, label: 'Review requested' }],
        reviews: [{ person: mina, decision: 'approve', revision: 'r1', summary: '', at: at(5 * HOUR) }],
      },
      {
        number: 471, repo: 'acme/relay', title: 'Reject payloads over 256 KB before queueing', author: mina, ago: DAY, createdAgo: 2 * DAY, branch: 'mina/payload-limit', packages: ['@acme/intake', '@acme/delivery'], team: 'Delivery',
        summary: 'Large payloads are refused at the edge with a clear error, so they never reach the queue.',
        files: content.payloads, needs: 2, revision: 'Count while reading, and rename the file', earlier: [{ title: 'Refuse large payloads', ago: 2 * DAY, files: content.payloadsFirst }], checks: [42, 42],
        details: [{ label: 'CI', value: 'All 42 checks passed', tone: 'good' }, { label: 'Coverage', value: '81% of new lines', tone: 'neutral' }, { label: 'Threads', value: '1 waiting for the author', tone: 'neutral' }],
        reviews: [{ person: sam, decision: 'comment', revision: 'r1', summary: 'You asked for a test on empty payloads', at: at(DAY) }],
      },
      {
        number: 1198, repo: 'acme/gateway', title: 'Shorten session tokens to one hour', author: priya, ago: DAY + HOUR, createdAgo: 3 * DAY, branch: 'priya/session-length', packages: ['@acme/auth'], team: 'Security',
        summary: 'Sessions end after an hour without activity. Active people stay signed in because each request extends the session.',
        files: content.session, needs: 2, revision: 'Extend the session of active people', earlier: [{ title: 'Shorten the session length', ago: 3 * DAY, files: content.sessionFirst }], checks: [118, 118],
        details: [{ label: 'CI', value: 'All 118 checks passed', tone: 'good' }, { label: 'Secret scan', value: 'Nothing found', tone: 'good' }, { label: 'Threads', value: '2 waiting for the author', tone: 'neutral' }],
        reviews: [{ person: sam, decision: 'requestChanges', revision: 'r1', summary: 'You requested changes to the token expiry', at: at(DAY + HOUR) }],
      },
      {
        number: 858, repo: 'acme/console', title: 'Fix time zones in the usage chart', author: jonas, ago: 3 * DAY, createdAgo: 4 * DAY, branch: 'jonas/chart-zones', packages: ['@acme/console'], team: 'Console',
        summary: 'Usage is grouped by the day in the viewer’s own time zone.',
        files: content.chart, needs: 2, revision: 'Sort the days again', earlier: [{ title: 'Group by local day', ago: 4 * DAY, files: content.chartFirst }], checks: [63, 63], merged: jonas,
        details: [{ label: 'CI', value: 'All 63 checks passed', tone: 'good' }, { label: 'Visual diff', value: '1 screen changed', tone: 'neutral' }],
        reviews: [{ person: sam, decision: 'approve', revision: 'r1', summary: '', at: at(3 * DAY) }, { person: aiko, decision: 'approve', revision: 'r1', summary: '', at: at(3 * DAY) }],
      },
    ];
    for (const s of seeds) (s.earlier ?? []).forEach((e, i) => this.take({ code: { pull: `${s.repo}#${s.number}`, revision: earlierId(s, i), files: e.files }, changes: [] }));
    for (const s of seeds) this.take({ code: { pull: `${s.repo}#${s.number}`, revision: 'r1', files: s.files }, changes: [{ type: 'pullRequest.set', pullRequest: this.build(s, at) }] });
    for (let i = 1; i <= extra; i++) this.take({ changes: [{ type: 'pullRequest.set', pullRequest: this.extra(i, extra, at) }] });

    const thread = (id: string, pull: string, path: string | null, line: number | null, comments: [Person, number, string, number?][], /** How long ago it was resolved, and the line it was written on when that was another one. */ { resolved, wrote = line }: { resolved?: number; wrote?: number | null } = {}) => {
      const { revision, revisions } = this.pulls.get(pull)!;
      const on = revisions.findLast((r) => r.createdAt <= at(comments[0]![1]))!.id;
      this.take({ changes: [{ type: 'thread.set', thread: {
        id, pullRequest: pull, path, side: 'new', line, resolved: resolved !== undefined, ...(resolved === undefined ? {} : { resolvedAt: at(resolved) }), ...(on === revision ? {} : { places: [{ revision: on, side: 'new', line: wrote }] }),
        comments: comments.map(([author, ago, body, parent], i) => ({ id: `${id}.${i}`, author, body, createdAt: at(ago), ...(parent === undefined ? {} : { parentId: `${id}.${parent}` }) })),
      } }] });
    };
    const relay = 'acme/relay#482';
    thread('t-attempts', relay, RETRY, 13, [[tomas, HOUR, 'Does attempts start at 0 for a new delivery?'], [mina, 48 * MIN, 'Yes, so the first retry is attempt 1.', 0]], { resolved: 45 * MIN, wrote: 12 });
    thread('t-dead', relay, RETRY, 15, [[tomas, 20 * MIN, 'Who finds out when something lands in the dead letter queue?'], [mina, 12 * MIN, 'On-call gets an alert once it holds 100 items. I’ll link the runbook in the description.', 0]], { wrote: 14 });
    thread('t-429', relay, WORKER, 33, [[priya, 35 * MIN, 'Should a 429 count as permanent? The endpoint is asking us to slow down, not to stop.'], [mina, 15 * MIN, 'Good point. I’ll take 429 out of the list.', 0], [priya, 14 * MIN, 'Thanks, that works for me.', 1]]);
    thread('t-random', relay, TEST, 43, [[jonas, 22 * MIN, 'This can fail at random because of the jitter. Can we fix the random seed here?']]);
    thread('t-same', 'acme/gateway#1207', 'src/auth/keys.go', 33, [[jonas, 4 * HOUR, 'What if the same key is set twice? This retires the key that is still in use.'], [priya, HOUR, 'It did. Now it does nothing, and there is a test.', 0]], { resolved: 50 * MIN });
    thread('t-pages', 'acme/console#865', 'app/endpoints/History.tsx', 8, [[aiko, 30 * HOUR, 'Busy endpoints have thousands of these. Can we load them in pages?'], [jonas, 3 * HOUR, 'Yes, it loads 50 at a time now.', 0]], { resolved: 3 * HOUR });
    thread('t-lock', 'acme/relay#479', 'src/queue/claim.ts', 8, [[sam, 2 * HOUR, 'Could the other worker still read the row between the check and the update?'], [tomas, 25 * MIN, 'Good catch, I moved the lock inside the transaction.', 0]]);
    thread('t-table', 'acme/docs#310', 'guides/retries.mdx', 5, [[aiko, 5 * HOUR, 'Is the retry table still right after #482? @sam']]);
    thread('t-empty', 'acme/relay#471', 'src/intake/limit.ts', 7, [[sam, DAY, 'What happens when the payload is empty? A test for that would help.']]);
    thread('t-hour', 'acme/gateway#1198', 'src/auth/session.go', 6, [[sam, DAY + HOUR, 'One hour is short for people on the console. Can we extend it while they are active?']]);
    thread('t-test-name', 'acme/gateway#1198', 'src/auth/session_test.go', 5, [[sam, DAY + HOUR, 'This only checks the upper end. Please test the lower end too.']]);

    const act = (id: string, pull: string, title: string, ago: number, text: string, actor?: Person, path?: string, line?: number) =>
      this.take({ changes: [{ type: 'activity.add', activity: { id, pullRequest: pull, title, text, at: at(ago), ...(actor ? { actor } : {}), ...(path ? { path } : {}), ...(line ? { line } : {}) } }] });
    act('a1', relay, 'Mina Okafor', 18 * MIN, 'Asked for your review.', mina, RETRY);
    act('a2', relay, 'AI review', 7 * MIN, 'Added 1 annotation to retry.ts.', undefined, RETRY, 23);
    act('a3', relay, 'Mina Okafor', 12 * MIN, 'Replied on retry.ts, line 15.', mina, RETRY, 15);
    act('a4', relay, 'CI', 8 * MIN, '“never waits longer than the limit” failed.', undefined, TEST, 43);
    for (const s of seeds.slice(1)) act(`open-${s.number}`, `${s.repo}#${s.number}`, s.author.name, s.createdAgo ?? s.ago, 'Opened this pull request.', s.author);
    act('push-865', 'acme/console#865', 'Jonas Lind', 3 * HOUR, 'Pushed 2 commits.', jonas);
    act('merge-858', 'acme/console#858', 'Jonas Lind', 3 * DAY, 'Merged this pull request.', jonas);

    const notes = (pull: string, source: string, items: Annotation[]) => this.take({ changes: [{ type: 'annotations.set', pullRequest: pull, revision: 'r1', source, items }] });
    notes(relay, 'ai', [aiNote]);
    notes(relay, 'coverage', [{ id: 'cov-replay', path: RETRY, side: 'new', startLine: 45, endLine: 45, tone: 'neutral', title: 'Not covered', body: 'No test replays a delivery that does not exist.' }]);
    notes('acme/gateway#1207', 'ai', [{ id: 'expiry', path: 'src/auth/keys.go', side: 'new', startLine: 40, endLine: 41, tone: 'info', title: 'Worth a look', body: 'Old keys are only dropped when a new one arrives. They stop working on time either way, because `Find` checks the time too.' }]);
    notes('acme/console#865', 'ai', [{ id: 'fail', path: 'app/endpoints/History.tsx', side: 'new', startLine: 13, endLine: 14, tone: 'warn', title: 'Possible bug', body: 'If the request fails, `sending` is never cleared and the button stays disabled.' }]);

    const walk = (pull: string, markdown: string) => this.take({ changes: [{ type: 'walkthrough.set', pullRequest: pull, revision: 'r1', markdown }] });
    walk(relay, WALKTHROUGH);
    walk('acme/gateway#1207', '# Rotate signing keys without a restart\n\nThe gateway used to read its signing key once, at startup. It now keeps a ring of keys and can switch to a new one while it runs.\n\n## The ring\n\nOne key signs. The keys it replaced still verify for ten minutes, so requests in flight are not refused.\n\n[keys.go:22-28](src/auth/keys.go#L22-L28) [keys.go:30-42](src/auth/keys.go#L30-L42)\n\n## Finding the right key\n\nEach request names the key it was signed with, and `Verify` looks that key up first.\n\n[verify.go:7-16](src/auth/verify.go#L7-L16)\n\n## Please check\n\nIs ten minutes long enough for the slowest clients?\n\n[keys.go:11](src/auth/keys.go#L11)');
    walk('acme/console#865', '# Show delivery history on the endpoint page\n\nPeople can now see what was sent to an endpoint, and send any of it again.\n\n## The table\n\nThe page loads the newest 50 deliveries and hands them to the table.\n\n[page.tsx](app/endpoints/page.tsx) [History.tsx:7-9](app/endpoints/History.tsx#L7-L9)\n\n## Sending again\n\nThe new delivery appears at the top as soon as the server answers. The server checks that the delivery belongs to the same account.\n\n[History.tsx:11-17](app/endpoints/History.tsx#L11-L17) [history.ts:15-22](app/api/history.ts#L15-L22)');
    walk('acme/console#858', '# Fix time zones in the usage chart\n\nDays were counted in UTC, so usage late in the evening could land on the next day.\n\n[chart.tsx](app/usage/chart.tsx)');
  }

  private build(s: Seed, at: (ago: number) => string): PullRequest {
    const changes = s.files.map(toChange);
    const earlier = s.earlier ?? [];
    const author = { id: s.author.id, name: s.author.name };
    const revisions: Revision[] = [...earlier.map((e, i) => ({ id: earlierId(s, i), number: i + 1, createdAt: at(e.ago), author, title: e.title })), { id: 'r1', number: earlier.length + 1, createdAt: at(s.ago), author, title: s.revision ?? '' }];
    return {
      id: `${s.repo}#${s.number}`, repo: s.repo, number: s.number, title: s.title, url: `https://git.acme.example/${s.repo}/pull/${s.number}`,
      description: s.description ?? s.summary, summary: s.summary, author: s.author, state: s.merged ? 'merged' : 'open', ...(s.merged ? { closedBy: s.merged } : {}),
      sourceBranch: s.branch, targetBranch: 'main', revision: 'r1', revisions, createdAt: at(s.createdAgo ?? s.ago), updatedAt: at(s.ago),
      additions: changes.reduce((n, c) => n + c.additions, 0), deletions: changes.reduce((n, c) => n + c.deletions, 0),
      reviewRequests: s.requests ?? [], reviews: s.reviews ?? [], approvals: { needed: s.needs },
      checks: { passed: s.checks[0], failed: s.checks[1] - s.checks[0], total: s.checks[1] },
      packages: s.packages, fields: { team: [s.team] }, details: s.details, walkthroughs: s.walkthroughs ?? true,
    };
  }

  private extra(n: number, total: number, at: (ago: number) => string): PullRequest {
    // The main pull requests use lower numbers.
    const i = 2000 + n;
    const m = made(i);
    const author = everyone[Math.floor(roll(i, 7) * everyone.length)] ?? others[0]!;
    const state = roll(i, 8) < 0.45 ? 'merged' : 'open';
    const ago = DAY + roll(i, 9) * 60 * DAY;
    const checks = 6 + Math.floor(roll(i, 11) * 60), failed = state === 'open' && roll(i, 12) < 0.2 ? 1 : 0;
    const changes = m.files.map(toChange);
    // Only a big world fills the inbox. The normal demo shows just the eight main pull requests there.
    const asked = total > 100 && state === 'open' && i % 5 === 0;
    return {
      id: `${m.area.repo}#${i}`, repo: m.area.repo, number: i, title: m.title, description: '', summary: `${m.title}. This keeps ${m.noun} predictable as traffic grows.`,
      author, state, ...(state === 'merged' ? { closedBy: author } : {}), sourceBranch: `${author.id}/change-${i}`, targetBranch: 'main', revision: 'r1', revisions: [{ id: 'r1', number: 1, createdAt: at(ago), title: m.title }],
      createdAt: at(ago + 3 * HOUR), updatedAt: at(ago), additions: changes.reduce((n, c) => n + c.additions, 0), deletions: changes.reduce((n, c) => n + c.deletions, 0),
      reviewRequests: asked ? [{ team: 'Delivery', label: 'Review requested' }] : [], reviews: state === 'merged' ? [mina, jonas].map(({ id, name }) => ({ person: { id, name }, decision: 'approve' as const, revision: 'r1', summary: '', at: at(ago) })) : [], approvals: { needed: 2 }, checks: { passed: checks - failed, failed, total: checks },
      packages: [m.area.package], fields: { team: [m.area.team] }, details: [{ label: 'CI', value: failed ? `${checks - 1} of ${checks} checks passed` : `All ${checks} checks passed`, tone: failed ? 'bad' : 'good' }], walkthroughs: true,
    };
  }
}
