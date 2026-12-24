import { afterEach, expect, test } from 'vitest';
import { Control } from '../../mock-client/src/control.ts';
import { at, cleanUp, fakeClient, kit, mina, sam, mockEnv, MOCK, pull, pipe, RELAY, synced, thread, until } from './helpers.ts';

afterEach(cleanUp);

test('the demo client syncs, loads files and restarts by itself after a crash', async () => {
  const k = kit();
  const env = mockEnv(k.dir);
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(k);
  expect((await k.call('boot')).views.map((v) => [v.id, v.count, v.unread])).toEqual([['review', 5, 5], ['mentions', 2, 2], ['waiting', 2, 0], ['done', 1, 0]]);
  await until('every file', () => k.engine.store.nextWithoutFiles(new Set()) === null);
  const d = await k.call('pull', { id: RELAY });
  expect(d.files!.map((f) => f.path).sort()).toEqual(['src/config/limits.ts', 'src/delivery/retry.ts', 'src/delivery/worker.ts', 'test/retry.test.ts']);
  expect(k.notices).toEqual([]); // The first import is not news.

  const control = new Control(env.MOCK_CONTROL!);
  await until('the control socket', () => control.connected);
  await control.do('crash');
  await until('offline', () => k.engine.host.connection.state === 'offline');
  await until('back', () => k.engine.host.connection.state === 'ok');
  await until('the control socket', () => control.connected);
  await control.do('mention');
  await until('the mention', () => k.engine.store.pull('acme/gateway#1207')!.updatedAt > d.pull.updatedAt);
  control.close();
});

test('a snapshot removes what it no longer contains and keeps my work', async () => {
  const k = kit();
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const one = fakeClient(k);
  await (await one.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('stay', asked), pull('go', asked), thread('t1', 'stay', [[mina, 1, 'x']]), thread('t2', 'stay', [[mina, 1, 'y']])] });
  await k.call('addDraft', { id: 'stay', draft: { type: 'comment', path: 'a.ts', side: 'new', line: 3, body: 'keep me' } });
  await k.call('setDone', { id: 'stay', done: true });
  one.drop();
  const two = fakeClient(k);
  const s = await two.ready;
  await s.push({ cursor: 'b', changes: [pull('stay', asked)] });
  expect(k.engine.store.cursor()).toBeNull(); // Half a snapshot is not a place to resume from.
  expect(k.engine.store.pull('go')).not.toBeNull(); // Nothing disappears until the snapshot is complete.
  await s.push({ cursor: 'b', snapshotComplete: true, changes: [thread('t2', 'stay', [[mina, 1, 'y']])] });
  expect(k.engine.store.cursor()).toBe('b');
  expect(k.engine.store.pull('go')).toBeNull();
  const d = await k.call('pull', { id: 'stay' });
  expect(d.threads.map((t) => t.id)).toEqual(['t2']);
  expect(d.drafts).toHaveLength(1);
  expect(d.done).toBe(true);
});

test('a bad push is refused whole and named, and the next one still works', async () => {
  const k = kit();
  const [mine, theirs] = pipe();
  const { Peer } = await import('@insight/protocol');
  const peer = new Peer(theirs);
  peer.onRequest.set('initialize', () => ({ protocolVersion: '1.7', client: { name: 'T', version: '1' }, reviewer: { id: 'sam', name: 'Sam' }, somethingNew: true }));
  peer.onRequest.set('sync/start', () => ({ mode: 'snapshot' }));
  await k.engine.host.attach(mine);
  await expect(peer.request('sync/push', { cursor: 'a', changes: [pull('p'), { type: 'pullRequest.set', pullRequest: { id: 'bad' } }] })).rejects.toThrow(/title/);
  expect(k.engine.store.pull('p')).toBeNull();
  await peer.request('sync/push', { cursor: 'a', changes: [pull('p')], snapshotComplete: true, extra: 1 });
  expect(k.engine.store.pull('p')).not.toBeNull();
});

test('a client that speaks another version gets one clear message', async () => {
  const k = kit();
  await fakeClient(k, { initialize: () => ({ protocolVersion: '2.0', client: { name: 'Future client', version: '9' }, reviewer: { id: 'sam', name: 'Sam' } }) }).attached;
  expect(k.engine.host.connection).toMatchObject({ state: 'offline', message: 'Future client speaks version 2.0 of the contract, and Insight needs 1.0.' });
});

test('a command that cannot start says why', async () => {
  const k = kit();
  k.engine.host.launch({ line: 'no-such-client --now' });
  await until('a reason', () => /no-such-client/.test(k.engine.host.connection.message ?? ''));
  expect(k.engine.host.connection.state).toBe('offline');
});

test('news is announced once, and catching up is one summary', async () => {
  const k = kit();
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const mine = [{ person: { id: 'sam', name: 'Sam Rivera' }, decision: 'approve' as const, revision: 'r1', at: at(1) }];
  const one = fakeClient(k);
  await (await one.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p', { reviews: mine }), pull('q', asked), pull('x')] });
  one.drop();
  const two = fakeClient(k, { 'sync/start': () => ({ mode: 'resume' }) });
  const s = await two.ready;
  await s.push({ cursor: 'b', changes: [pull('p', { revision: 'r2', reviews: mine }), pull('q', { ...asked, checks: { passed: 0, failed: 1, total: 1 } }), pull('n1', asked), pull('n2', asked)] });
  await until('the summary', () => k.notices.length);
  expect(k.notices).toMatchObject([{ title: 'You’re up to date again', text: '4 pull requests changed while you were away.' }]);
  await new Promise((r) => setTimeout(r, 200));
  const titles = async (...changes: Parameters<typeof s.push>[0]['changes']) => {
    k.notices.length = 0;
    await s.push({ cursor: 'c', changes });
    await new Promise((r) => setTimeout(r, 60));
    return k.notices.map((n) => n.title);
  };
  expect(await titles(pull('new', asked))).toEqual(['Review requested']);
  expect(await titles(pull('new', asked))).toEqual([]);
  expect(await titles(thread('t', 'new', [[mina, 5, '@sam look']]))).toEqual(['Mina Okafor mentioned you']);
  expect(await titles(thread('t2', 'new', [[sam, 6, 'Why?']]))).toEqual([]);
  expect(await titles(thread('t2', 'new', [[sam, 6, 'Why?'], [mina, 7, 'Because.', 0]]))).toEqual(['Mina Okafor replied to you']);
  expect(await titles(pull('new', { ...asked, checks: { passed: 0, failed: 1, total: 1 } }))).toEqual(['Checks failed']);
  expect(await titles(pull('p', { revision: 'r3', reviews: [{ person: { id: 'sam', name: 'Sam Rivera' }, decision: 'approve', revision: 'r1', at: at(1) }] }))).toEqual(['Changes pushed']);
  expect(await titles(pull('new', { ...asked, state: 'merged', closedBy: mina }))).toEqual(['Merged']);
  expect(await titles(pull('x', { state: 'merged', closedBy: mina }))).toEqual([]); // Not mine to care about.
});

test('signing out and in again pauses and resumes', async () => {
  const k = kit();
  const env = mockEnv(k.dir);
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(k);
  const c = new Control(env.MOCK_CONTROL!);
  await until('control', () => c.connected);
  await c.do('signOut');
  await until('signed out', () => k.engine.host.connection.state === 'signedOut');
  expect(k.engine.host.connection.message).toMatch(/signed out/);
  await c.do('create');
  await expect(k.call('submit', { id: RELAY })).rejects.toThrow(/offline/);
  const before = k.engine.store.matchingIds([]).length;
  await c.do('signIn');
  await until('the new one', () => k.engine.store.matchingIds([]).length === before + 1);
  c.close();
});

test('5,000 pull requests import and a restart resumes', { timeout: 60_000 }, async () => {
  const k = kit();
  const env = mockEnv(k.dir, { MOCK_SCALE: '4992' });
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  // The engine keeps answering while it imports.
  let worst = 0;
  while (k.engine.host.connection.syncing || k.engine.store.cursor() === null) {
    const t = performance.now();
    await k.call('inbox', { view: 'review', limit: 50 });
    await new Promise((r) => setTimeout(r, 1));
    worst = Math.max(worst, performance.now() - t);
  }
  expect(k.engine.store.matchingIds([])).toHaveLength(5000);
  expect(worst).toBeLessThan(250);
  const cursor = k.engine.store.cursor();
  await k.close();
  const again = kit({ dir: k.dir });
  let mode = '';
  const real = again.engine.store.beginSnapshot.bind(again.engine.store);
  again.engine.store.beginSnapshot = () => { mode = 'snapshot'; real(); };
  again.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(again);
  expect([mode, again.engine.store.cursor()]).toEqual(['', cursor]);
});
