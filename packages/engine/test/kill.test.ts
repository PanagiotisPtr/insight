import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import type { PullRequest, Thread } from '@insight/protocol';
import { Control } from '../../mock-client/src/control.ts';
import { World } from '../../mock-client/src/world.ts';
import { cleanUp, kit, MOCK, mockEnv, RELAY, spawnMock, synced, tempDir, until, type Kit } from './helpers.ts';

afterEach(cleanUp);
const SCALE = 1500;
const SHARDS = 4, EACH = 25;
const shards = (run: (shard: number) => Promise<void>) => Promise.all(Array.from({ length: SHARDS }, (_, i) => run(i)));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Insight must hold exactly what the client's world holds. */
function expectSame(k: Kit, world: World) {
  const { store } = k.engine;
  const pulls = [...world.pulls.values()];
  expect(store.matchingIds([]).sort()).toEqual(pulls.map((p) => p.id).sort());
  for (const p of pulls) {
    expect(store.pull(p.id)).toEqual(expect.objectContaining(JSON.parse(JSON.stringify(p)) as PullRequest));
    const threads = [...world.threads.values()].filter((t) => t.pullRequest === p.id).sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(store.threads(p.id)).toEqual(JSON.parse(JSON.stringify(threads)) as Thread[]);
  }
  const activity = new Set(world.activity.map((a) => a.activity.id));
  expect(pulls.reduce((n, p) => n + store.detail(p.id)!.activity.length, 0)).toBe(activity.size);
}

/** Starts Insight again on what is left, lets it catch up and compares everything. */
async function settle(dir: string, env: Record<string, string>, draft: string) {
  const k = kit({ dir });
  await k.engine.host.attach(spawnMock(env).transport);
  await synced(k);
  const truth = new World(join(dir, 'world.ndjson'), SCALE);
  await until('the last change', () => k.engine.store.cursor() === truth.cursor);
  expectSame(k, truth);
  const d = await k.call('pull', { id: RELAY });
  expect(d.drafts.map((x) => x.id)).toEqual([draft]);
  expect(k.engine.store.inboxState('acme/docs#310')!.done).not.toBeNull();
}

async function myWork(k: Kit) {
  await k.call('setDone', { id: 'acme/docs#310', done: true });
  return (await k.call('addDraft', { id: RELAY, draft: { type: 'comment', path: 'x', side: 'new', line: 1, body: 'mine' } })).id;
}

async function happen(env: Record<string, string>) {
  const c = new Control(env.MOCK_CONTROL!);
  try {
    for (const a of ['create', 'reply', 'mention', 'push']) {
      // The client of the Insight that was just killed can still be on its way out, so ask again if it goes.
      await until(a, async () => { await until('control', () => c.connected); return c.do(a).catch((e: Error) => { if (/stopped/.test(e.message)) return null; throw e; }); });
    }
  } finally { c.close(); }
}

test('killing the client 100 times during sync loses, repeats and corrupts nothing', { timeout: 120_000 }, () => shards(async (shard) => {
  const dir = tempDir();
  const env = mockEnv(dir, { MOCK_SCALE: String(SCALE) });
  const k = kit({ dir });
  let draft = '', partial = 0, resumed = 0;
  for (let i = 0; i < EACH; i++) {
    const m = spawnMock(env);
    if (k.engine.store.cursor()) resumed++;
    void k.engine.host.attach(m.transport);
    if (i % 5 === 4) {
      await happen(env);
      if (!draft) { await synced(k); draft = await myWork(k); }
    }
    await pause(((i * 37 + shard * 53) % 260) + (i < 4 ? 60 : 0));
    if (k.engine.host.connection.syncing) partial++;
    m.child.kill('SIGKILL');
    await m.gone;
  }
  await k.close();
  expect(resumed).toBeGreaterThan(10);
  expect(partial + resumed).toBeGreaterThan(15);
  await settle(dir, env, draft);
}));

test('killing Insight 100 times during sync loses, repeats and corrupts nothing', { timeout: 120_000 }, () => shards(async (shard) => {
  const dir = tempDir();
  const env = mockEnv(dir, { MOCK_SCALE: String(SCALE) });
  const main = fileURLToPath(new URL('./engine-child.ts', import.meta.url));
  let draft = '', imported = false;
  for (let i = 0; i < EACH; i++) {
    const child = spawn(process.execPath, [main, dir, MOCK], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
    const gone = new Promise((r) => child.once('exit', r));
    child.stdout.on('data', () => { imported = true; });
    if (i % 5 === 4) await happen(env);
    if (i === 4) await until('the import', () => imported, 30_000);
    await pause(80 + ((i * 41 + shard * 61) % 300));
    child.kill('SIGKILL');
    await gone;
    if (i === 4) {
      const k = kit({ dir });
      draft = await myWork(k);
      await k.close();
    }
  }
  await settle(dir, env, draft);
}));
