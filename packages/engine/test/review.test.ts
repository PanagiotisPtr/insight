import { afterEach, expect, test } from 'vitest';
import { Control } from '../../mock-client/src/control.ts';
import { at, cleanUp, fakeClient, kit, MOCK, mockEnv, mina, pull, RELAY, synced, thread, until, type Kit } from './helpers.ts';

afterEach(cleanUp);
const RETRY = 'src/delivery/retry.ts';

async function demo(dir?: string) {
  const k = kit(dir ? { dir } : {});
  const env = mockEnv(k.dir);
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(k);
  const c = new Control(env.MOCK_CONTROL!);
  await until('control', () => c.connected);
  await k.call('patches', { id: RELAY });
  return { k, c, env };
}
const comment = (body: string, line = 23) => ({ type: 'comment' as const, path: RETRY, side: 'new' as const, line, body, lineText: '  return Math.min(base, MAX_DELAY) + jitter(250);' });
const state = async (k: Kit) => k.call('pull', { id: RELAY });
/** How many comments with this text reached the code host. */
const posted = async (k: Kit, body: string) => (await state(k)).threads.flatMap((t) => t.comments).filter((c) => c.body === body).length;

test('a whole review arrives exactly as drafted', async () => {
  const { k, c } = await demo();
  await k.call('addDraft', { id: RELAY, draft: { ...comment('Please clamp this'), suggestion: { startLine: 23, endLine: 23, text: 'x' } } });
  await k.call('addDraft', { id: RELAY, draft: { type: 'reply', threadId: 't-429', parentId: 't-429.2', body: 'Agreed' } });
  await k.call('addDraft', { id: RELAY, draft: { type: 'resolve', threadId: 't-dead', resolved: true } });
  await k.call('setReview', { id: RELAY, approving: true, summary: ' Nice work ' });
  const s = await c.do('noop');
  expect(s.received).toBeNull(); // Nothing left Insight before Submit review.
  expect((await k.call('submit', { id: RELAY }))!.state).toBe('accepted');
  const got = (await c.do('noop')).received!;
  expect(got).toMatchObject({ decision: 'approve', summary: 'Nice work', pullRequest: RELAY, revision: 'r1' });
  expect(got.items.map((i) => i.type)).toEqual(['comment', 'reply', 'resolve']);
  const d = await state(k);
  expect(d.drafts).toEqual([]);
  expect(d.review).toEqual({ approving: false, decision: 'comment', summary: '', cleared: false });
  expect(d.approvals.given.map((p) => p.id)).toEqual(['sam']);
  expect(d.threads.find((t) => t.id === 't-dead')!.resolved).toBe(true);
  expect(d.row.status).toBe('waiting');
  c.close();
});

test('a posted review counts at once, also when the client sends nothing back', async () => {
  const k = kit();
  const s = await fakeClient(k, { 'review/submit': () => ({ status: 'accepted' }) }).ready;
  await s.push({ cursor: 'a', snapshotComplete: true, changes: [pull('p', { reviewRequests: [{ person: 'sam' }] })] });
  await k.call('setReview', { id: 'p', summary: 'Looks fine' });
  expect((await k.call('submit', { id: 'p' }))!.state).toBe('accepted');
  expect((await k.call('pull', { id: 'p' })).row).toMatchObject({ status: 'waiting', reason: 'You commented', snippet: 'Looks fine', unread: false });
});

test('rejected: everything is still a draft, and submitting again works', async () => {
  const { k, c } = await demo();
  await k.call('addDraft', { id: RELAY, draft: comment('one') });
  await k.call('setReview', { id: RELAY, summary: 'sum', decision: 'requestChanges' });
  await c.do('failNext', 'reject');
  expect(await k.call('submit', { id: RELAY })).toMatchObject({ state: 'rejected', message: expect.stringMatching(/no longer have access/) });
  expect(await state(k)).toMatchObject({ drafts: [{ body: 'one' }], review: { summary: 'sum', decision: 'requestChanges' } });
  expect((await k.call('submit', { id: RELAY }))!.state).toBe('accepted');
  expect(await posted(k, 'one')).toBe(1);
  c.close();
});

test('partly posted: only what failed stays, with its reason, and nothing is posted twice', async () => {
  const { k, c } = await demo();
  await k.call('addDraft', { id: RELAY, draft: comment('one') });
  await k.call('addDraft', { id: RELAY, draft: comment('two', 22) });
  await k.call('setReview', { id: RELAY, approving: true });
  await c.do('failNext', 'partial');
  expect((await k.call('submit', { id: RELAY }))!.state).toBe('partial');
  const d = await state(k);
  expect(d.drafts).toMatchObject([{ body: 'two', error: expect.stringMatching(/did not accept/) }]);
  expect(d.review.approving).toBe(false); // The approval went through.
  expect((await k.call('submit', { id: RELAY }))!.state).toBe('accepted');
  expect([await posted(k, 'one'), await posted(k, 'two')]).toEqual([1, 1]);
  c.close();
});

test('lost answer: Insight finds out what happened instead of posting twice', async () => {
  const { k, c } = await demo();
  await k.call('addDraft', { id: RELAY, draft: comment('one') });
  await c.do('failNext', 'lose');
  await k.call('submit', { id: RELAY });
  await until('the outcome', async () => (await state(k)).submission!.state === 'accepted');
  expect((await state(k)).drafts).toEqual([]);
  expect(await posted(k, 'one')).toBe(1);
  c.close();
});

test('Insight closes in the middle of submitting and still finds out', async () => {
  const { k, c, env } = await demo();
  await k.call('addDraft', { id: RELAY, draft: comment('one') });
  const { store } = k.engine;
  // What a crash leaves behind: the client posted it, and Insight never saw the answer.
  const d = store.drafts(RELAY)[0]!;
  const payload = { submissionId: 'sub-1', pullRequest: RELAY, revision: 'r1', decision: 'comment' as const, summary: '', items: [{ type: 'comment' as const, id: d.id, path: RETRY, side: 'new' as const, line: 23, body: 'one' }] };
  store.createSubmission('sub-1', RELAY, payload);
  await k.engine.host.request('review/submit', payload);
  c.close();
  await k.close();
  const again = kit({ dir: k.dir });
  expect((await again.call('pull', { id: RELAY })).submission!.state).toBe('unknown');
  await expect(again.call('submit', { id: RELAY })).rejects.toThrow(/still being checked/);
  again.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await until('the outcome', async () => (await state(again)).submission!.state === 'accepted');
  expect((await state(again)).drafts).toEqual([]);
  expect(await posted(again, 'one')).toBe(1);
});

test('a submission that never arrived can be sent again', async () => {
  const k = kit();
  const first = fakeClient(k, { 'review/submit': () => new Promise<never>(() => {}) });
  await (await first.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  await k.call('addDraft', { id: 'p', draft: { type: 'comment', path: 'a.ts', side: 'new', line: null, body: 'x' } });
  const sending = k.call('submit', { id: 'p' });
  await new Promise((r) => setTimeout(r, 20));
  await expect(k.call('submit', { id: 'p' })).rejects.toThrow(/still being checked/);
  first.drop();
  expect((await sending)!.state).toBe('unknown');
  let count = 0;
  const second = fakeClient(k, { 'sync/start': () => ({ mode: 'resume' }), 'review/submit': () => { count++; return { status: 'accepted' }; } });
  await second.ready;
  await until('the check', async () => (await k.call('pull', { id: 'p' })).submission!.state === 'rejected');
  expect((await k.call('pull', { id: 'p' })).drafts).toHaveLength(1);
  expect((await k.call('submit', { id: 'p' }))!.state).toBe('accepted');
  expect(count).toBe(1);
});

test('offline: submitting is refused with the reason, drafts stay', async () => {
  const k = kit();
  const c = fakeClient(k);
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  await k.call('addDraft', { id: 'p', draft: { type: 'comment', path: 'a.ts', side: 'new', line: 1, body: 'x' } });
  c.drop();
  await expect(k.call('submit', { id: 'p' })).rejects.toThrow('Insight is offline. Your drafts are saved.');
  await k.close();
  expect((await kit({ dir: k.dir }).call('pull', { id: 'p' })).drafts).toHaveLength(1);
});

test('a new push moves drafts with their line, and marks the ones whose line is gone', async () => {
  const { k, c } = await demo();
  await k.call('addDraft', { id: RELAY, draft: comment('gone') });
  await k.call('addDraft', { id: RELAY, draft: { ...comment('moved', 21), lineText: 'export function nextDelay(attempt: number): number {', suggestion: { startLine: 21, endLine: 21, text: 'y' } } });
  await k.call('setViewed', { id: RELAY, path: RETRY, viewed: true });
  await k.call('setViewed', { id: RELAY, path: 'src/config/limits.ts', viewed: true });
  await c.do('push');
  await until('the new files', async () => { const d = await state(k); return d.pull.revision === 'r2' && d.files; });
  const d = await state(k);
  expect(d.drafts).toMatchObject([{ body: 'gone', outdated: true }, { body: 'moved', line: 22, outdated: false, suggestion: { startLine: 22, endLine: 22 } }]);
  // Viewed only resets for files that changed.
  expect(Object.fromEntries(d.files!.map((f) => [f.path, f.viewed]))).toMatchObject({ [RETRY]: false, 'src/config/limits.ts': true });
  await k.call('submit', { id: RELAY });
  expect((await c.do('noop')).received!.items).toMatchObject([{ body: 'gone', line: null }, { body: 'moved', line: 22 }]);
  c.close();
});

test('resolving twice cancels out', async () => {
  const k = kit();
  const c = fakeClient(k);
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p'), thread('t', 'p', [[mina, 1, 'x']])] });
  const set = (resolved: boolean) => k.call('addDraft', { id: 'p', draft: { type: 'resolve', threadId: 't', resolved } });
  await set(true);
  await set(true);
  expect((await k.call('pull', { id: 'p' })).drafts).toHaveLength(1);
  await set(false);
  expect((await k.call('pull', { id: 'p' })).drafts).toHaveLength(0);
});

test('an empty review is refused, and so is one on a merged pull request', async () => {
  const k = kit();
  const c = fakeClient(k);
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p'), pull('m', { state: 'merged', updatedAt: at(1) })] });
  await expect(k.call('submit', { id: 'p' })).rejects.toThrow(/Add a comment/);
  await k.call('setReview', { id: 'm', approving: true });
  await expect(k.call('submit', { id: 'm' })).rejects.toThrow(/already merged/);
});

test('dismissing an annotation hides it, and it can come back', async () => {
  const { k, c } = await demo();
  const id = 'jitter-after-limit';
  await k.call('dismiss', { id: RELAY, source: 'ai', annotationId: id, dismissed: true });
  expect((await state(k)).annotations.some((a) => a.id === id)).toBe(false);
  await k.call('dismiss', { id: RELAY, source: 'ai', annotationId: id, dismissed: false });
  expect((await state(k)).annotations.some((a) => a.id === id)).toBe(true);
  c.close();
});
