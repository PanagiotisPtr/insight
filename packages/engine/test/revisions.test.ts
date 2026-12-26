import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { ChangeInput, FileChange } from '@insight/client-sdk';
import { Control } from '../../mock-client/src/control.ts';
import { MIGRATIONS, openDb } from '../src/db.ts';
import { at, cleanUp, fakeClient, kit, MOCK, mockEnv, mina, pull, pipe, RELAY, sam, synced, tempDir, thread, until, type Kit } from './helpers.ts';

afterEach(cleanUp);
const jonas = { id: 'jonas', name: 'Jonas Lind' };
const review = (person: typeof sam, decision: 'approve' | 'requestChanges' | 'comment', revision: string, minute: number) => ({ person, decision, revision, at: at(minute) });
const revisions = (...ids: string[]) => ids.map((id, i) => ({ id, number: i + 1, createdAt: at(i), title: `Step ${id}` }));
const file = (path: string, patch = '@@ -1,1 +1,1 @@\n-a\n+b\n'): FileChange => ({ path, status: 'modified', additions: 1, deletions: 1, patch });
const say = (k: Kit) => k.notices.map((n) => n.title);
async function start(k: Kit, changes: ChangeInput[], handlers: Parameters<typeof fakeClient>[1] = {}) {
  const c = fakeClient(k, handlers);
  const s = await c.ready;
  await s.push({ cursor: 'a', snapshotComplete: true, changes });
  return { ...c, push: (...changes: ChangeInput[]) => s.push({ cursor: randomUUID(), changes }), write: s.write };
}
async function demo() {
  const k = kit();
  const env = mockEnv(k.dir);
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(k);
  const c = new Control(env.MOCK_CONTROL!);
  await until('control', () => c.connected);
  return { k, c };
}

// ---- Approvals ----

test('approvals: one per person, newest decision wins, and only on the newest revision', async () => {
  const k = kit();
  const c = await start(k, [pull('p', { approvals: { needed: 2 }, reviews: [review(mina, 'approve', 'r1', 1), review(jonas, 'approve', 'r1', 2), review(jonas, 'approve', 'r1', 3), review(mina, 'comment', 'r1', 4)] })]);
  const see = async () => { const { approvals: a } = await k.call('pull', { id: 'p' }); return [a.given.map((p) => p.id), a.outdated.map((p) => p.id)]; };
  const inbox = async (value: string) => (await k.call('inbox', { filter: { chips: [{ key: 'approval', value }], text: '' }, limit: 10 })).rows.map((r) => [r.id, r.approvals]);
  expect(await see()).toEqual([['mina', 'jonas'], []]);
  expect(await inbox('Approved')).toEqual([['p', { given: 2, needed: 2 }]]);
  const { id: view } = await k.call('addView', { name: 'Approved', filter: { chips: [{ key: 'approval', value: 'Approved' }], text: '' } });
  // Asking for changes takes an approval back.
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', reviews: [review(mina, 'approve', 'r1', 1), review(jonas, 'approve', 'r1', 2), review(jonas, 'requestChanges', 'r1', 5)] } });
  expect(await see()).toEqual([['mina'], []]);
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', reviews: [review(mina, 'approve', 'r1', 1), review(jonas, 'approve', 'r1', 6)] } });
  expect((await k.call('boot')).saved.find((v) => v.id === view)!.count).toBe(1);
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', revision: 'r2' } });
  expect(await see()).toEqual([[], ['mina', 'jonas']]);
  expect(await inbox('Approved')).toEqual([]);
  expect(await inbox('Pending')).toEqual([['p', { given: 0, needed: 2 }]]);
  expect((await k.call('boot')).saved.find((v) => v.id === view)!.count).toBe(0);
  expect((await k.call('preview', { id: 'p' })).approvals.outdated).toHaveLength(2);
});

test('what I approved comes back when a revision arrives, also one that arrived while Insight was closed', async () => {
  const mine = { revisions: revisions('r1'), reviews: [review(sam, 'approve', 'r1', 1)] };
  const k = kit();
  const c = await start(k, [pull('p', mine)]);
  expect((await k.call('inbox', { view: 'waiting', limit: 5 })).rows).toHaveLength(1);
  c.drop();
  await k.close();
  const again = kit({ dir: k.dir });
  const s = await fakeClient(again, { 'sync/start': () => ({ mode: 'resume' }) }).ready;
  await s.push({ cursor: 'b', changes: [pull('p', { ...mine, revision: 'r2', revisions: revisions('r1', 'r2') })] });
  expect((await again.call('inbox', { view: 'review', limit: 5 })).rows).toMatchObject([{ reason: 'New revision', approvals: { given: 0, needed: 1 } }]);
});

test('an approval that was chosen but not sent is taken back, and drafts stay', async () => {
  const k = kit();
  const c = await start(k, [pull('p', { reviewRequests: [{ person: 'sam' }] })]);
  await new Promise((r) => setTimeout(r, 1600)); // News right after connecting is summed up.
  await k.call('addDraft', { id: 'p', draft: { type: 'comment', path: 'a.ts', side: 'new', line: null, body: 'x' } });
  await k.call('setReview', { id: 'p', approving: true, summary: 'Nice', revision: 'r1' });
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', title: 'Same code' } });
  expect((await k.call('pull', { id: 'p' })).review.approving).toBe(true);
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', revision: 'r2' } });
  const d = await k.call('pull', { id: 'p' });
  expect([d.review, d.drafts.length]).toEqual([{ approving: false, decision: 'comment', summary: 'Nice', cleared: true }, 1]);
  await until('the notice', () => say(k).includes('Your approval was taken back'));
  // The click on Submit was meant for the approval, so nothing is sent without it.
  await expect(k.call('submit', { id: 'p', approving: true })).rejects.toThrow(/took your approval back/);
  // Nobody can approve what they have not been shown.
  await expect(k.call('setReview', { id: 'p', approving: true, revision: 'r1' })).rejects.toThrow(/Show them before you approve/);
  await k.call('setReview', { id: 'p', approving: true, revision: 'r2' });
  expect((await k.call('pull', { id: 'p' })).review).toMatchObject({ approving: true, cleared: false });
});

test('a revision that arrives while the approval is being sent leaves the pull request pending, and says so', async () => {
  const k = kit();
  let answer!: () => void;
  const c = await start(k, [pull('p')], {
    'review/submit': (r) => new Promise((done) => { answer = () => done({ status: 'accepted', changes: [{ type: 'pullRequest.update', pullRequest: { id: 'p', reviews: [{ person: sam, decision: 'approve', revision: r.revision, at: at(9) }] } }] }); }),
  });
  await k.call('setReview', { id: 'p', approving: true });
  const sending = k.call('submit', { id: 'p', approving: true });
  await until('the review', () => answer);
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', revision: 'r2' } });
  answer();
  expect((await sending)!.state).toBe('accepted');
  const d = await k.call('pull', { id: 'p' });
  expect([d.approvals.given, d.approvals.outdated.map((p) => p.id), d.row.status]).toEqual([[], ['sam'], 'review']);
  await until('the notice', () => say(k).includes('Approve again'));
  expect(say(k)).not.toContain('Approved');
});

test('a posted review counts as posted, also when the changes that came with it are wrong', async () => {
  const k = kit();
  await start(k, [pull('p')], { 'review/submit': () => ({ status: 'accepted', changes: [{ type: 'pullRequest.update', pullRequest: { id: 'elsewhere', title: 'x' } }] }) });
  await k.call('setReview', { id: 'p', approving: true });
  expect((await k.call('submit', { id: 'p' }))!.state).toBe('accepted');
});

// ---- Partial updates and refreshing ----

const full = pull('p', {
  url: 'https://git.example/1', description: 'Long', summary: 'Short', revisions: revisions('r1'), reviewRequests: [{ person: 'sam' }], reviews: [review(jonas, 'approve', 'r1', 1)],
  packages: ['@acme/a'], fields: { team: ['Delivery'] }, details: [{ label: 'CI', value: 'ok' }], walkthroughs: false, state: 'merged', closedBy: jonas, approvals: { needed: 3 },
});

test('an update changes only the fields it has, whichever that is', async () => {
  const k = kit();
  const c = await start(k, [full]);
  const now = () => k.engine.store.pull('p')! as unknown as Record<string, unknown>;
  const before = now();
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p' } });
  expect(now()).toEqual(before);
  for (const [field, value] of Object.entries({ title: 'New', checks: { passed: 0, failed: 1, total: 1 }, additions: 7, packages: [], reviewRequests: [], fields: {}, details: [], description: '', walkthroughs: true })) {
    const was = now();
    await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', [field]: value } });
    expect(now()).toEqual({ ...was, [field]: value });
  }
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', state: 'open', closedBy: null, url: null } });
  expect(now()).not.toHaveProperty('closedBy');
  expect(now()).not.toHaveProperty('url');
  // Filters follow.
  expect((await k.call('inbox', { filter: { chips: [{ key: 'checks', value: 'Failing' }], text: '' }, limit: 5 })).total).toBe(1);
  expect((await k.call('inbox', { filter: { chips: [{ key: 'package', value: '@acme/a' }], text: '' }, limit: 5 })).total).toBe(0);
});

test('an update for something unknown is refused whole, with the reason', async () => {
  const k = kit();
  const c = await start(k, [pull('p')]);
  await expect(c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', title: 'Half' } }, { type: 'pullRequest.update', pullRequest: { id: 'q', title: 'x' } })).rejects.toThrow(/"q", which Insight does not have/);
  expect(k.engine.store.pull('p')!.title).toBe('Title of p');
  await expect(c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', title: null as never } })).rejects.toThrow(/title/);
});

test('opening refreshes: only what came changes, once at a time, and not again right away', async () => {
  const k = kit();
  let asked = 0;
  let answer!: () => void;
  await start(k, [full, thread('t', 'p', [[jonas, 1, 'Keep me']]), { type: 'walkthrough.set', pullRequest: 'p', revision: 'r1', markdown: 'Keep' }], {
    'pullRequest/refresh': () => { asked++; return new Promise((r) => { answer = () => r({ changes: [{ type: 'pullRequest.update', pullRequest: { id: 'p', title: 'Fresh' } }] }); }); },
  });
  const before = await k.call('pull', { id: 'p' });
  await k.call('refresh', { id: 'p' });
  await k.call('refresh', { id: 'p', again: true });
  await until('the question', () => answer);
  expect((await k.call('pull', { id: 'p' })).fresh.state).toBe('checking');
  answer();
  await until('the answer', async () => (await k.call('pull', { id: 'p' })).fresh.state === 'ok');
  const after = await k.call('pull', { id: 'p' });
  expect(after.pull).toEqual({ ...before.pull, title: 'Fresh' });
  expect([after.threads, after.walkthrough]).toEqual([before.threads, before.walkthrough]);
  await k.call('refresh', { id: 'p' });
  expect(asked).toBe(1);
  await k.call('refresh', { id: 'p', again: true });
  await until('the second question', () => asked === 2);
});

test('a refresh answer never overwrites a push that arrived after it, and the other way round', async () => {
  const k = kit();
  const [mine, theirs] = pipe();
  const raw: string[] = [];
  const send = (m: unknown) => theirs.send(JSON.stringify({ jsonrpc: '2.0', ...(m as object) }));
  const results: Record<string, unknown> = {
    'initialize': { protocolVersion: '1.0', client: { name: 'T', version: '1' }, reviewer: { id: 'sam', name: 'Sam' }, capabilities: { refresh: true } }, 'sync/start': { mode: 'snapshot' },
  };
  let refresh: number | null = null;
  theirs.onMessage = (text) => {
    raw.push(text);
    const m = JSON.parse(text) as { id: number; method?: string };
    if (m.method === 'pullRequest/refresh') refresh = m.id; else if (m.method && results[m.method]) send({ id: m.id, result: results[m.method] });
  };
  await k.engine.host.attach(mine);
  const push = (id: number, ...changes: ChangeInput[]) => send({ id, method: 'sync/push', params: { cursor: `c${id}`, changes, snapshotComplete: true } });
  const title = (t: string): ChangeInput => ({ type: 'pullRequest.update', pullRequest: { id: 'p', title: t } });
  push(100, pull('p'));
  await until('the pull request', () => k.engine.store.pull('p'));
  for (const [order, want] of [[['answer', 'push'], 'push'], [['push', 'answer'], 'answer']] as const) {
    refresh = null;
    await k.call('refresh', { id: 'p', again: true });
    const id = await until('the question', () => refresh);
    for (const what of order) if (what === 'push') push(200 + id, title('push')); else send({ id, result: { changes: [title('answer')] } });
    await until('both', () => raw.some((t) => t.includes(`"id":${200 + id},"result"`)) && k.engine.store.pull('p')!.title === want);
    await until('the end', async () => (await k.call('pull', { id: 'p' })).fresh.state === 'ok');
    expect(k.engine.store.pull('p')!.title).toBe(want);
  }
});

test('a refresh that fails keeps everything, and says why and how old it is', async () => {
  const k = kit();
  const c = await start(k, [full], { 'pullRequest/refresh': () => { throw new Error('The code host is not answering.'); } });
  const before = await k.call('pull', { id: 'p' });
  await k.call('refresh', { id: 'p' });
  const d = await until('the failure', async () => { const d = await k.call('pull', { id: 'p' }); return d.fresh.state === 'failed' ? d : null; });
  expect(d.fresh).toEqual({ state: 'failed', at: before.fresh.at, message: 'The code host is not answering.' });
  expect(d.pull).toEqual(before.pull);
  c.drop();
  await k.call('refresh', { id: 'p', again: true });
  expect((await k.call('pull', { id: 'p' })).pull).toEqual(before.pull);
});

// ---- Comparing ----

test('what is new since my review is loaded ahead and can be read offline', async () => {
  const k = kit();
  const asked: string[] = [];
  const c = await start(k, [pull('p', { revision: 'r2', revisions: revisions('r1', 'r2'), reviews: [review(sam, 'comment', 'r1', 1)] }), pull('q')], {
    'revision/files': ({ pullRequest, base, revision, page }) => {
      if (base) asked.push(`${pullRequest} ${base} ${revision} ${page}`);
      return base ? { files: [file(page ? 'b.ts' : 'a.ts')], nextPage: page ? null : '2' } : { files: [file('a.ts')] };
    },
  });
  await until('the comparison', () => k.engine.store.comparison('p', 'r1', 'r2'));
  c.drop();
  const x = await k.call('comparison', { id: 'p', base: 'r1', revision: 'r2' });
  expect([x.files.map((f) => f.path), x.patches.length, asked]).toEqual([['a.ts', 'b.ts'], 2, ['p r1 r2 null', 'p r1 r2 2']]);
  await expect(k.call('comparison', { id: 'p', base: 'r2', revision: 'r1' })).rejects.toThrow(/not downloaded/);
  await expect(k.call('comparison', { id: 'p', base: 'r1', revision: 'r1' })).rejects.toThrow(/two different/);
});

test('a force push that removes a revision removes what was compared with it, and nothing offers it', async () => {
  const k = kit();
  const mine = [review(sam, 'approve', 'r1', 1)];
  const c = await start(k, [pull('p', { revision: 'r2', revisions: revisions('r1', 'r2'), reviews: mine })], { 'revision/files': () => ({ files: [file('a.ts')] }) });
  await until('the comparison', () => k.engine.store.comparison('p', 'r1', 'r2'));
  await c.push(pull('p', { revision: 'r3', revisions: [{ id: 'r3', number: 3, createdAt: at(3) }], reviews: mine }));
  expect(k.engine.store.comparison('p', 'r1', 'r2')).toBeNull();
  expect(k.engine.store.nextWithoutComparison(new Set())).toBeNull();
  await expect(k.call('comparison', { id: 'p', base: 'r1', revision: 'r3' })).rejects.toThrow(/not part of the pull request any more/);
  expect((await k.call('pull', { id: 'p' })).row).toMatchObject({ status: 'review', reason: 'New revision' });
});

test('a very large comparison is kept and read back whole', async () => {
  const k = kit();
  const big = Array.from({ length: 3000 }, (_, i) => file(`f${i}.ts`, `@@ -1,33 +1,33 @@\n${'-old line\n+new line\n'.repeat(33)}`));
  await start(k, [pull('p', { revision: 'r2', revisions: revisions('r1', 'r2') })], { 'revision/files': ({ page }) => { const n = Number(page ?? 0); return { files: big.slice(n, n + 500), nextPage: n + 500 < 3000 ? String(n + 500) : null }; } });
  const x = await k.call('comparison', { id: 'p', base: 'r1', revision: 'r2' });
  expect(x.patches).toHaveLength(3000);
  const t = performance.now();
  await k.call('comparison', { id: 'p', base: 'r1', revision: 'r2' });
  expect(performance.now() - t).toBeLessThan(250);
});

test('the demo: a merge of the target branch shows nothing, a rename is a rename, and a push can be compared', async () => {
  const { k, c } = await demo();
  const compare = (id: string, base: string, revision: string) => k.call('comparison', { id, base, revision }).then((x) => x.files.map((f) => [f.path, f.status, f.additions, f.deletions]));
  expect(await compare('acme/console#865', 'r0', 'r0-1')).toEqual([]);
  expect((await compare('acme/console#865', 'r0', 'r1')).map((f) => f[0])).toEqual(['app/endpoints/History.tsx', 'app/api/history.ts']);
  expect(await compare('acme/relay#471', 'r0', 'r1')).toContainEqual(['src/intake/limit.ts', 'renamed', expect.any(Number), 0]);
  await c.do('push');
  await until('the push', () => k.engine.store.pull(RELAY)!.revision === 'r2');
  expect((await compare(RELAY, 'r1', 'r2')).map((f) => f[0])).toEqual(['src/delivery/retry.ts', 'src/delivery/worker.ts']);
  await c.do('mergeMain');
  const newest = await until('the merge', () => { const p = k.engine.store.pull(RELAY)!; return p.revisions.length === 5 ? p.revision : null; });
  expect(await compare(RELAY, 'r2', newest)).toEqual([]);
  c.close();
});

// ---- As it was then ----

test('the demo: an earlier revision has the code, comments, approvals and activity of that time', async () => {
  const { k, c } = await demo();
  const then = async (id: string, revision: string) => {
    const s = await k.call('snapshot', { id, revision });
    return { files: s.files.map((f) => f.path), threads: Object.fromEntries(s.threads.map((t) => [t.id, [t.line, t.resolved, t.comments.length]])), given: s.approvals.given.map((p) => p.id), activity: s.activity.map((a) => a.id) };
  };
  expect(await then(RELAY, 'r0')).toEqual({ files: ['src/delivery/retry.ts', 'src/config/limits.ts'], threads: { 't-attempts': [12, true, 2] }, given: [], activity: [] });
  expect((await then(RELAY, 'r0-1')).threads).toEqual({ 't-attempts': [12, true, 2], 't-dead': [14, false, 2], 't-429': [33, false, 3], 't-random': [43, false, 1] });
  expect(await then('acme/relay#479', 'r0')).toMatchObject({ threads: { 't-lock': [8, false, 1] }, given: ['jonas'] });
  // Resolved today, but it was open while this revision was the newest.
  expect((await then('acme/gateway#1207', 'r0-1')).threads).toEqual({ 't-same': [33, false, 1] });
  expect((await then('acme/gateway#1207', 'r0')).threads).toEqual({});
  // The lines moved with the push, and the old revision still has them where they were.
  await c.do('push');
  await until('the push', () => k.engine.store.needsFiles(RELAY) === null && k.engine.store.pull(RELAY)!.revision === 'r2');
  expect(k.engine.store.threads(RELAY).find((t) => t.id === 't-dead')!.line).toBe(16);
  expect((await then(RELAY, 'r1')).threads).toMatchObject({ 't-dead': [15, false, 2] });
  c.close();
});

test('an earlier revision: threads without places are found by their text, and what was the newest stays readable offline', async () => {
  const k = kit();
  const code = (...lines: string[]) => file('a.ts', `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join('')}`);
  const versions: Record<string, FileChange[]> = { r1: [code('one', 'two')], r2: [code('zero', 'one', 'two')], r3: [code('zero', 'one', 'two', 'three')] };
  const asked: string[] = [];
  const on = (id: string, line: number | null, minute: number, more = {}): ChangeInput => ({ type: 'thread.set', thread: { id, pullRequest: 'p', path: 'a.ts', side: 'new', line, comments: [{ id: `${id}.0`, author: jonas, body: id, createdAt: at(minute) }], ...more } });
  const c = await start(k, [
    pull('p', { revision: 'r2', revisions: revisions('r1', 'r2') }), on('early', 3, 0), on('later', 1, 1), on('gone', null, 0, { places: [{ revision: 'r1', line: 1 }] }),
    // Written on the old revision after the new one came.
    on('late', null, 9, { places: [{ revision: 'r1', line: 2 }] }),
  ], { 'revision/files': ({ revision, base }) => { asked.push(`${base ?? ''}${revision}`); return { files: versions[revision]! }; } });
  const lines = async (revision: string) => Object.fromEntries((await k.call('snapshot', { id: 'p', revision })).threads.map((t) => [t.id, t.line]));
  await until('the files', () => k.engine.store.needsFiles('p') === null);
  expect(await lines('r1')).toEqual({ early: 2, gone: 1, late: 2 });
  await c.push({ type: 'pullRequest.update', pullRequest: { id: 'p', revision: 'r3', revisions: revisions('r1', 'r2', 'r3') } });
  await until('the new files', () => k.engine.store.needsFiles('p') === null);
  c.drop();
  // Nobody asked for the second revision again: it was already here.
  expect(Object.keys(await lines('r2'))).toEqual(['early', 'gone', 'later']);
  expect(asked.filter((a) => a === 'r2')).toHaveLength(1);
  await expect(k.call('snapshot', { id: 'p', revision: 'r9' })).rejects.toThrow(/not part of the pull request any more/);
});

// ---- Summaries ----

test('a summary streams, stops, starts again and survives a restart', async () => {
  const k = kit();
  let finish!: () => void;
  let token = '';
  const two = pull('p', { revision: 'r2', revisions: revisions('r1', 'r2') });
  const handlers: Parameters<typeof fakeClient>[1] = {
    'revision/files': () => ({ files: [file('a.ts')] }),
    'revisions/summarize': ({ progressToken }) => { token = progressToken; return new Promise((r) => { finish = () => r({ markdown: 'All of it, [a.ts:1](a.ts#L1)' }); }); },
  };
  const c = await start(k, [two], handlers);
  const q = { id: 'p', base: 'r1', revision: 'r2' };
  const now = async () => (await k.call('comparison', q)).summary;
  expect(await now()).toBeNull();
  await k.call('summarize', q);
  await until('the question', () => token);
  c.write(token, 'All '); c.write(token, 'of');
  await until('words', async () => (await now())!.markdown === 'All of');
  await k.call('stopSummary', q);
  await until('the stop', async () => (await now())!.state === 'stopped');
  expect((await now())!.markdown).toBe('All of');
  await k.call('summarize', q);
  await until('the start', async () => (await now())!.state === 'streaming' && (await now())!.markdown === '');
  finish(); finish();
  await until('the end', async () => (await now())!.state === 'done');
  await k.call('summarize', q);
  c.drop();
  await until('the failure', async () => (await now())!.state === 'failed');
  const second = await start(k, [two], handlers);
  await k.call('summarize', q);
  await until('the start', async () => (await now())!.state === 'streaming');
  await new Promise((r) => setTimeout(r, 20));
  finish();
  await until('the end', async () => (await now())!.state === 'done');
  second.drop();
  await k.close();
  expect((await kit({ dir: k.dir }).call('comparison', q)).summary).toEqual({ state: 'done', markdown: 'All of it, [a.ts:1](a.ts#L1)' });
});

test('a client without these abilities is never asked, and the reviewer hears why', async () => {
  const k = kit();
  const c = fakeClient(k, { initialize: () => ({ protocolVersion: '1.0', client: { name: 'Small', version: '1' }, reviewer: { id: 'sam', name: 'Sam' } }), 'pullRequest/refresh': () => { throw new Error('asked'); } });
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p', { revision: 'r2', revisions: revisions('r1', 'r2') })] });
  const q = { id: 'p', base: 'r1', revision: 'r2' };
  await k.call('summarize', q);
  await until('the notice', () => k.notices.length);
  expect(k.notices[0]).toMatchObject({ title: 'Not supported' });
  await expect(k.call('comparison', q)).rejects.toThrow(/cannot compare/);
  await k.call('refresh', { id: 'p' });
  expect((await k.call('pull', { id: 'p' })).fresh.state).toBe('ok');
});

// ---- Data from before ----

test('data from the first version opens: approvals are counted, work stays, and everything is asked for again', async () => {
  const dir = tempDir();
  const old = openDb(join(dir, 'insight.db'), MIGRATIONS.slice(0, 1));
  const p = { ...pull('p').pullRequest, description: '', summary: '', reviewRequests: [], packages: [], fields: {}, details: [], walkthroughs: true, revision: 'r2', approvals: { given: 2, needed: 2 }, reviews: [{ ...review(sam, 'approve', 'r1', 1), summary: '' }, { ...review(jonas, 'approve', 'r2', 2), summary: '' }] };
  old.run('INSERT INTO pulls VALUES (?, ?, ?, ?, ?, ?)', 'p', 'r2', 1, 1, 'r2', JSON.stringify(p));
  old.run(`INSERT INTO inbox (pull_id, view, reason) VALUES ('p', 'review', 'Changed since review')`);
  old.run(`INSERT INTO drafts VALUES ('d', 'p', 1, ?)`, JSON.stringify({ type: 'comment', path: 'a.ts', side: 'new', line: null, body: 'Keep me' }));
  old.run(`INSERT INTO reviews VALUES ('p', 1, 'comment', 'Sum')`);
  old.setMeta('client', JSON.stringify({ protocolVersion: '1.0', client: { name: 'T', version: '1' }, reviewer: { id: 'sam', name: 'Sam', teams: [] }, capabilities: {}, sources: [], fields: [] }));
  old.setMeta('cursor', 'old'); old.setMeta('epoch', '1');
  old.close();
  const k = kit({ dir });
  const d = await k.call('pull', { id: 'p' });
  expect(d.pull.revisions).toEqual([{ id: 'r2', number: 1, createdAt: p.updatedAt, title: '' }]);
  expect([d.approvals.given.map((x) => x.id), d.approvals.outdated.map((x) => x.id), d.row.reason]).toEqual([['jonas'], ['sam'], 'New revision']);
  expect([d.drafts.length, d.review]).toEqual([1, { approving: true, decision: 'comment', summary: 'Sum', cleared: false }]);
  expect((await k.call('inbox', { filter: { chips: [{ key: 'approval', value: 'Pending' }], text: '' }, limit: 5 })).total).toBe(1);
  expect(k.engine.store.cursor()).toBeNull();
});
