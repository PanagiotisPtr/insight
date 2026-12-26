import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fetchMeilisearch } from '../../../scripts/fetch-meilisearch.ts';
import { Control } from '../../mock-client/src/control.ts';
import { cleanUp, kit, MOCK, mockEnv, RELAY, synced, tempDir, until, type Kit } from './helpers.ts';

let k: Kit, c: Control, binary = '';
const search = (text: string, ...chips: [string, string][]) => k.call('search', { text, chips: chips.map(([key, value]) => ({ key, value })) });
const hits = async (...a: Parameters<typeof search>) => { const r = await search(...a); if (r.kind !== 'pulls') throw new Error('values'); return r; };
const ids = async (...a: Parameters<typeof search>) => (await hits(...a)).hits.map((h) => h.row.id);
const indexed = () => until('indexing', () => k.engine.search.available && k.engine.store.nextWithoutFiles(new Set()) === null && k.engine.store.indexBatch(1).length === 0);

beforeAll(async () => {
  binary = await fetchMeilisearch();
  const dir = tempDir();
  k = kit({ dir, search: { binary, dir: join(dir, 'search') } });
  const env = mockEnv(dir, { MOCK_SCALE: '60' });
  k.engine.host.launch({ file: process.execPath, args: [MOCK] }, env);
  await synced(k);
  c = new Control(env.MOCK_CONTROL!);
  await until('control', () => c.connected);
  await indexed();
}, 60_000);
afterAll(async () => { c.close(); await cleanUp(); });

test('finds titles, people, comments, code and parts of code names', async () => {
  expect((await ids('backoff'))[0]).toBe(RELAY);
  expect(await ids('priya')).toContain('acme/gateway#1207');
  expect(await ids('runbook')).toEqual([RELAY]);
  const code = await hits('attempts_exhausted');
  expect(code.hits[0]).toMatchObject({ row: { id: RELAY }, found: { kind: 'code', label: 'retry.ts:15', path: 'src/delivery/retry.ts', line: 15, side: 'new' } });
  expect(await ids('Delay')).toContain(RELAY); // nextDelay
  expect((await hits('lands in the dead letter')).hits[0]!.found).toMatchObject({ kind: 'comment', label: 'Tomás Rey', line: 15 });
  expect(await ids('webhok')).toContain(RELAY); // A typo.
  expect(await ids('zzzzqqq')).toEqual([]);
});

test('filters alone, and together with text', async () => {
  expect(await ids('', ['package', '@acme/delivery'], ['author', 'Mina Okafor'])).toEqual(expect.arrayContaining([RELAY, 'acme/relay#471']));
  const both = await hits('retry', ['repo', 'acme/docs']);
  expect(both.hits.every((h) => h.row.repo === 'acme/docs')).toBe(true);
  expect(both.hits.map((h) => h.row.id)).toContain('acme/docs#310');
});

test('values are counted among what already matches', async () => {
  const r = await k.call('search', { text: 'retry', chips: [{ key: 'repo', value: 'acme/relay' }], pick: { key: 'author', want: 'min' } });
  expect(r).toMatchObject({ kind: 'values', values: [{ value: 'Mina Okafor', count: 1, avatar: { id: 'mina' } }] });
  const statuses = await k.call('search', { text: '', chips: [], pick: { key: 'status', want: '' } });
  expect(statuses.kind === 'values' && statuses.values.map((v) => v.value)).toContain('Needs your review');
});

test('a status change is correct at once', async () => {
  expect(await ids('', ['status', 'Needs your review'])).toContain('acme/docs#310');
  await k.call('setReview', { id: 'acme/docs#310', approving: true });
  expect((await k.call('submit', { id: 'acme/docs#310' }))!.state).toBe('accepted');
  expect(await ids('', ['status', 'Waiting for author'])).toContain('acme/docs#310');
});

test('saved views with text are counted and filter the inbox', async () => {
  const filter = { chips: [{ key: 'repo', value: 'acme/relay' }], text: 'backoff' };
  const { id } = await k.call('addView', { name: 'Backoff', filter });
  const view = (await k.call('boot')).saved.find((v) => v.id === id)!;
  const page = await k.call('inbox', { filter, limit: 50 });
  expect(page.rows.map((r) => r.id)).toContain(RELAY);
  expect([view.count, view.unread]).toEqual([page.total, page.unread]);
  await k.call('removeView', { id });
});

test('something new is findable by text within two seconds', async () => {
  const start = Date.now();
  await c.do('create');
  await until('the new one', async () => (await ids('skipped')).some((i) => i.startsWith('acme/relay#5')), 2000);
  expect(Date.now() - start).toBeLessThan(2000);
});

test('while the index is behind, titles are found and the answer says that it is not complete', async () => {
  await indexed();
  k.engine.search['meili']!.call = () => Promise.resolve({ hits: [], estimatedTotalHits: 0 }) as never;
  k.engine.store.queueEverything();
  expect(await hits('webhook backoff')).toMatchObject({ hits: [{ row: { id: RELAY } }], total: 1, textUnavailable: true });
  expect(await hits('runbook')).toMatchObject({ hits: [], textUnavailable: true });
  delete (k.engine.search['meili'] as { call?: unknown }).call;
  k.engine.search.wake();
  await indexed();
  expect((await hits('runbook')).textUnavailable).toBeUndefined();
});

test('the index can be thrown away and comes back the same', async () => {
  await indexed();
  const words = ['retry', 'backoff', 'Delay', 'priya', 'limit', 'token'];
  const before = await Promise.all(words.map(async (w) => (await ids(w)).sort()));
  await k.engine.search.rebuild();
  k.engine.search.wake();
  await indexed();
  expect(await Promise.all(words.map(async (w) => (await ids(w)).sort()))).toEqual(before);
});

const pidsOf = (what: string) => { try { return execFileSync('pgrep', ['-f', what], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number); } catch { return []; } };

test('when Meilisearch dies, titles still work and it comes back', async () => {
  const dir = join(k.dir, 'search');
  for (const pid of pidsOf(`${dir}/data`)) try { process.kill(pid, 'SIGKILL'); } catch { /* Its shell went with it. */ }
  await until('it is down', () => !k.engine.search.available);
  expect(await hits('backoff')).toMatchObject({ textUnavailable: true, hits: [{ row: { id: RELAY } }] });
  await until('it is back', () => k.engine.search.available);
  await until('text works', async () => !(await hits('runbook')).textUnavailable && (await ids('runbook')).length === 1);
});

test('Meilisearch stops when Insight is killed', async () => {
  const dir = tempDir();
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Meili } from ${JSON.stringify(fileURLToPath(new URL('../src/meili.ts', import.meta.url)))};
    const m = new Meili(${JSON.stringify(binary)}, ${JSON.stringify(dir)}, () => {});
    m.onReady = () => console.log('ready');
    m.start(); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => child.stdout.once('data', r));
  expect(pidsOf(`${dir}/data`).length).toBeGreaterThan(0);
  child.kill('SIGKILL');
  await until('nothing is left', () => pidsOf(`${dir}/data`).length === 0, 5000);
});
