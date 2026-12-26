import type { ChangeInput, HostParams, Person, PullRequest, SubmitResult, Thread } from '@insight/client-sdk';
import { backoff } from './content.ts';
import { roll, toChange } from './generate.ts';
import { aiko, jonas, others, priya, sam, tomas } from './people.ts';
import { ciNote, RETRY, TEST, WORKER, type World } from './world.ts';

export type FailMode = 'reject' | 'partial' | 'lose';
const RELAY = 'acme/relay#482';
/** A code host does not keep every force push either. Every change carries this list, so it may not grow for ever. */
const REVISIONS = 30;
const REWORDED = /\/\/ Reworded in .*\n/;
const now = () => new Date().toISOString();

/** Everything that can happen outside Insight. Each method is one button in Demo Controls. */
export class Director {
  /** What the next submitted review should run into. */
  failNext: FailMode | null = null;
  /** The last review that arrived, exactly as Insight sent it. */
  received: HostParams<'review/submit'> | null = null;
  private world: World;
  constructor(world: World) { this.world = world; }

  private count(what: string) { return `${what}-${this.world.seq + 1}`; }
  private pull(id: string) {
    const p = this.world.pulls.get(id);
    if (!p) throw new Error('That pull request is gone.');
    return p;
  }
  private set(p: PullRequest, patch: Partial<PullRequest>): ChangeInput {
    return { type: 'pullRequest.update', pullRequest: { id: p.id, ...patch, updatedAt: now() } };
  }
  private note(pull: string, title: string, text: string, actor?: Person, at?: { path: string; line?: number }): ChangeInput {
    return { type: 'activity.add', activity: { id: this.count('activity') + title, pullRequest: pull, title, text, at: now(), ...(actor ? { actor } : {}), ...at } };
  }
  private open(id: string) {
    const p = this.pull(id);
    if (p.state !== 'open') throw new Error(`That pull request is already ${p.state}. Reset the demo to start again.`);
    return p;
  }

  /** CI reports the failing test on the line that causes it. */
  annotate() {
    const p = this.open(RELAY);
    if (p.revision !== 'r1') throw new Error('Mina already fixed that line. Reset the demo to see this again.');
    this.world.commit({ changes: [
      { type: 'annotations.set', pullRequest: RELAY, revision: p.revision, source: 'ci', items: [{ ...ciNote, id: this.count('never-waits-longer') }] },
      this.note(RELAY, 'CI', '“never waits longer than the limit” failed.', undefined, { path: TEST, line: 43 }),
    ] });
  }

  /** Mina answers the open questions with a new commit. Lines above the change stay, so drafts must follow. */
  push() {
    const p = this.open(RELAY);
    if (p.revision !== 'r1') {
      const revision = this.count('r');
      const files = this.world.files(RELAY, p.revision);
      if (!files || files === 'huge') return;
      // One comment is reworded again and again, so the file stays the same length however long the demo runs.
      const again = files.some((f) => f.path === RETRY && REWORDED.test(f.new!));
      const next = files.map((f) => f.path === RETRY ? { ...f, new: f.new!.replace(REWORDED, '').replace('// Decides what happens', `// Reworded in ${revision}.\n// Decides what happens`) } : f);
      this.pushed(p, revision, next, 'Reworded a comment.', again ? 0 : 1);
      return;
    }
    this.pushed(p, 'r2', backoff('Math.min(base + jitter(250), MAX_DELAY)', false).map((f) =>
      f.path === RETRY ? { ...f, new: f.new!.replace('// Decides what happens', '// See guides/retries.mdx for the table of waits.\n// Decides what happens') } : f),
    'Moved jitter inside the limit and took 429 out of the permanent errors.');
  }

  /** Main moves on and Mina merges it. Nothing in her own change is different. */
  mergeMain() {
    const p = this.open(RELAY), files = this.world.files(RELAY, p.revision);
    if (!files || files === 'huge') return;
    const main = `// Main: ${this.count('note')}.\n`;
    const add = (t: string | null) => t && t.replace(/(\/\/ Main: .*\n)?$/, main);
    this.pushed(p, this.count('r'), files.map((f) => (f.path === WORKER ? { ...f, old: add(f.old), new: add(f.new) } : f)), 'Merged main.', 0, true);
  }

  private pushed(p: PullRequest, revision: string, files: ReturnType<typeof backoff>, text: string, down = 1, quiet = false) {
    const c = files.map(toChange);
    const last = p.revisions.at(-1)!;
    const revisions = [...p.revisions, { id: revision, number: last.number + 1, createdAt: now(), author: { id: p.author.id, name: p.author.name }, title: text.replace(/\.$/, '') }];
    const dropped = revisions.splice(0, Math.max(0, revisions.length - REVISIONS));
    this.world.commit({
      code: { pull: p.id, revision, files },
      changes: [
        this.set(p, {
          revision, revisions, additions: c.reduce((n, x) => n + x.additions, 0), deletions: c.reduce((n, x) => n + x.deletions, 0),
          checks: { passed: 42, failed: 0, total: 42 }, details: p.details.map((d) => d.label === 'CI' ? { label: 'CI', value: 'All 42 checks passed', tone: 'good' } : d),
        }),
        // The lines below a new comment move down by one.
        ...(down ? [...this.world.threads.values()] : []).filter((t) => t.pullRequest === p.id && t.path === RETRY && t.line !== null).map((t): ChangeInput => ({ type: 'thread.set', thread: {
          ...t, line: t.line! + down, places: [...(t.places ?? []).filter((x) => revisions.some((r) => r.id === x.revision)), { revision: p.revision, side: t.side, line: t.line }],
        } })),
        ...(quiet ? [] : ['ai', 'ci']).map((source): ChangeInput => ({ type: 'annotations.set', pullRequest: p.id, revision, source, items: [] })),
        this.note(p.id, p.author.name, text, p.author, { path: RETRY }),
      ],
    });
    this.world.forget(p.id, dropped.map((r) => r.id));
  }

  checks(fail: boolean) {
    const p = this.open('acme/gateway#1207');
    const total = p.checks.total;
    this.world.commit({ changes: [
      this.set(p, { checks: { passed: fail ? total - 2 : total, failed: fail ? 2 : 0, total }, details: p.details.map((d) => d.label === 'CI' ? { label: 'CI', value: fail ? `${total - 2} of ${total} checks passed` : `All ${total} checks passed`, tone: fail ? 'bad' : 'good' } : d) }),
      this.note(p.id, 'CI', fail ? '2 checks failed.' : 'All checks passed.'),
    ] });
  }

  reply() {
    const mine = [...this.world.threads.values()].filter((t) => t.comments.some((c) => c.author.id === sam.id) && this.world.pulls.get(t.pullRequest)?.state === 'open');
    const t = mine.at(-1);
    if (!t) throw new Error('You have no comments to reply to yet.');
    const parent = t.comments.filter((c) => c.author.id === sam.id).at(-1)!;
    // Every change carries the whole thread, so only the newest replies stay. Otherwise a long demo writes gigabytes.
    const asked = t.comments.indexOf(parent) + 1;
    const kept = [...t.comments.slice(0, asked), ...t.comments.slice(asked).slice(-19)];
    const p = this.pull(t.pullRequest);
    const body = ['Makes sense, I’ll change that.', 'Good point. Is a follow-up pull request fine for you?', 'Done in the next push.', 'I tried that first, but it made the tests much slower.'][this.world.seq % 4]!;
    this.world.commit({ changes: [this.set(p, {}), { type: 'thread.set', thread: { ...t, comments: [...kept, { id: this.count('c'), author: p.author, body, createdAt: now(), parentId: parent.id }] } },
      this.note(p.id, p.author.name, 'Replied to you.', p.author, t.path ? { path: t.path, ...(t.line ? { line: t.line } : {}) } : undefined)] });
  }

  mention() {
    const p = this.open('acme/gateway#1207');
    const thread: Thread = { id: this.count('t'), pullRequest: p.id, path: 'src/auth/keys.go', side: 'new', line: 11, resolved: false, comments: [{ id: this.count('c'), author: priya, body: '@sam is ten minutes long enough for the batch jobs?', createdAt: now() }] };
    this.world.commit({ changes: [this.set(p, {}), { type: 'thread.set', thread }, this.note(p.id, priya.name, 'Mentioned you on keys.go, line 11.', priya, { path: 'src/auth/keys.go', line: 11 })] });
  }

  merge() {
    const p = [...this.world.pulls.values()].find((x) => x.state === 'open' && ['acme/docs#310', 'acme/console#865', 'acme/relay#479'].includes(x.id));
    if (!p) throw new Error('Everything that could merge has merged. Reset the demo to start again.');
    this.world.commit({ changes: [this.set(p, { state: 'merged', closedBy: p.author }), this.note(p.id, p.author.name, 'Merged this pull request.', p.author)] });
  }

  create() {
    const n = 500 + this.world.seq;
    const author = [jonas, aiko, tomas, ...others][Math.floor(roll(this.world.seq, 1) * 9)]!;
    const what = [['Limit how often an endpoint can be paused', 'pause'], ['Show the last error on each endpoint', 'last-error'], ['Keep request ids in every log line', 'request-ids'], ['Warm the key cache at startup', 'warm-cache']][this.world.seq % 4]!;
    const id = `acme/relay#${n}`;
    const files = [{
      path: `src/lib/${what[1]}.ts`, old: null,
      new: [`import { log } from './log.ts';`, '', `// ${what[0]}.`, 'const seen = new Map<string, number>();', '', 'export function allow(key: string, every = 1_000) {', '  const last = seen.get(key) ?? 0;', '  if (Date.now() - last < every) {', "    log.debug('skipped', { key });", '    return false;', '  }', '  seen.set(key, Date.now());', '  return true;', '}', ''].join('\n'),
    }];
    const c = files.map(toChange);
    this.world.commit({
      code: { pull: id, revision: 'r1', files },
      changes: [{ type: 'pullRequest.set', pullRequest: {
        id, repo: 'acme/relay', number: n, title: what[0]!, author, state: 'open', summary: `${what[0]}, so the logs stay readable when many deliveries fail at once.`, description: '', sourceBranch: `${author.id}/${what[1]}`, targetBranch: 'main', revision: 'r1', revisions: [{ id: 'r1', number: 1, createdAt: now(), author, title: what[0]! }],
        createdAt: now(), updatedAt: now(), additions: c[0]!.additions, deletions: 0, reviewRequests: [{ person: sam.id, label: 'Review requested' }], approvals: { needed: 2 }, checks: { passed: 12, failed: 0, total: 42 },
        packages: ['@acme/delivery'], fields: { team: ['Delivery'] }, details: [{ label: 'CI', value: '12 of 42 checks done', tone: 'neutral' }],
      } }, this.note(id, author.name, 'Asked for your review.', author)],
    });
  }

  huge() {
    const id = 'acme/relay#9000';
    if (this.world.pulls.has(id)) throw new Error('The large pull request is already in your inbox.');
    this.world.commit({ code: { pull: id, revision: 'r0', files: [] }, changes: [] });
    this.world.commit({ code: { pull: id, revision: 'r1', files: 'huge' }, changes: [{ type: 'pullRequest.set', pullRequest: {
      id, repo: 'acme/relay', number: 9000, title: 'Add a region to every row of the lookup tables', author: jonas, state: 'open', summary: 'Generated code. 100,000 changed lines in 3,000 files.', sourceBranch: 'jonas/regions', targetBranch: 'main', revision: 'r1', revisions: [{ id: 'r0', number: 1, createdAt: now(), author: jonas, title: 'Add the generator' }, { id: 'r1', number: 2, createdAt: now(), author: jonas, title: 'Generate the tables' }],
      createdAt: now(), updatedAt: now(), additions: 50_000, deletions: 50_000, reviewRequests: [{ person: sam.id, label: 'Review requested' }], approvals: { needed: 1 }, checks: { passed: 42, failed: 0, total: 42 },
      packages: ['@acme/delivery'], fields: { team: ['Delivery'] }, details: [{ label: 'CI', value: 'All 42 checks passed', tone: 'good' }],
    } }] });
  }

  /** One thing at random, for a busy day. */
  something() {
    const all = [() => this.reply(), () => this.mention(), () => this.create(), () => this.checks(true), () => this.checks(false), () => this.push(), () => this.annotate()];
    const from = Math.floor(roll(this.world.seq, 3) * all.length);
    for (let i = 0; i < all.length; i++) {
      try { all[(from + i) % all.length]!(); return; } catch { /* Not possible right now, so try the next one. */ }
    }
  }

  /** Posts a review to the made-up code host. The same submission id always gets the same answer. */
  submit(r: HostParams<'review/submit'>): SubmitResult {
    const known = this.world.submissions.get(r.submissionId);
    if (known) return known;
    this.received = r;
    const mode = this.failNext;
    this.failNext = null;
    const p = this.pull(r.pullRequest);
    const failed = mode === 'partial' && r.items.length ? [{ id: r.items.at(-1)!.id, reason: 'The code host did not accept this comment. Try it again.' }] : [];
    if (mode === 'reject' || r.revision !== p.revision || p.state !== 'open') {
      const message = mode === 'reject' ? 'The code host refused the review: you no longer have access to this repository.' : p.state !== 'open' ? 'This pull request was merged before your review arrived.' : 'New code was pushed before your review arrived. Look at the changes and submit again.';
      return { status: 'rejected', message, decisionPosted: false, failed: [], changes: [] };
    }
    const at = now();
    const threads = new Map<string, Thread>();
    for (const item of r.items) {
      if (failed.some((f) => f.id === item.id)) continue;
      if (item.type === 'comment') {
        threads.set(item.id, { id: item.id, pullRequest: p.id, path: item.path, side: item.side, line: item.line, resolved: false, comments: [{ id: `${item.id}.0`, author: sam, body: item.body, createdAt: at, ...(item.suggestion ? { suggestion: item.suggestion } : {}) }] });
        continue;
      }
      const t = threads.get(item.threadId) ?? this.world.threads.get(item.threadId);
      if (!t) continue;
      threads.set(t.id, item.type === 'resolve' ? { ...t, resolved: item.resolved, resolvedAt: item.resolved ? at : undefined } : { ...t, comments: [...t.comments, { id: item.id, author: sam, body: item.body, createdAt: at, parentId: item.parentId }] });
    }
    const changes = [
      this.set(p, {
        reviews: [...p.reviews, { person: sam, decision: r.decision, revision: r.revision, summary: r.summary, at }],
        reviewRequests: p.reviewRequests.filter((q) => q.person !== sam.id && !(q.team && ['Security', 'Delivery'].includes(q.team))),
      }),
      ...[...threads.values()].map((thread): ChangeInput => ({ type: 'thread.set', thread })),
      this.note(p.id, sam.name, { approve: 'Approved this pull request.', requestChanges: 'Asked for changes.', comment: 'Commented.' }[r.decision], sam),
    ];
    const result = { status: failed.length ? 'partial' : 'accepted', decisionPosted: true, failed, changes, ...(failed.length ? { message: 'One comment was not posted. It is still in your drafts.' } : {}) } as SubmitResult;
    this.world.commit({ submission: { id: r.submissionId, result }, changes });
    if (mode === 'lose') throw new Lost();
    return result;
  }
}

/** The review was posted, but the answer never makes it back. */
export class Lost extends Error {}
