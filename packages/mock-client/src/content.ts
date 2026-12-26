/** The old and new text of the files in the eight main pull requests. */
export type FileText = { path: string; previousPath?: string; old: string | null; new: string | null };

const text = (...lines: string[]) => lines.join('\n') + '\n';

const retryHead = text(
  "import { MAX_ATTEMPTS, MAX_DELAY } from '../config/limits.ts';",
  "import { log } from '../lib/log.ts';",
  "import { jitter } from '../lib/random.ts';",
  "import { deadLetter } from '../queue/dead.ts';",
  "import { queue } from '../queue/index.ts';",
  "import { NotFound } from '../errors.ts';",
  "import { send } from './send.ts';",
  "import type { Delivery } from './types.ts';",
  '',
  '// Decides what happens to a delivery that did not succeed.',
  '// The worker calls this once for each failed attempt.',
);
const retryOldHead = text(
  "import { RETRY_EVERY } from '../config/limits.ts';",
  "import { log } from '../lib/log.ts';",
  "import { sleep } from '../lib/time.ts';",
  "import { drop } from '../queue/drop.ts';",
  "import { queue } from '../queue/index.ts';",
  "import { NotFound } from '../errors.ts';",
  "import { send } from './send.ts';",
  "import type { Delivery } from './types.ts';",
  '',
  '// Decides what happens to a delivery that did not succeed.',
  '// The worker calls this once for each failed attempt.',
);
const retryNew = (clamp: string) => retryHead + text(
  'export async function retry(delivery: Delivery) {',
  '  const attempt = delivery.attempts + 1;',
  '  if (attempt > MAX_ATTEMPTS) {',
  "    return deadLetter(delivery, 'attempts_exhausted');",
  '  }',
  '  const wait = nextDelay(attempt);',
  '  await queue.schedule(delivery, { after: wait });',
  '}',
  '',
  'export function nextDelay(attempt: number): number {',
  '  const base = 1_000 * 2 ** (attempt - 1);',
  `  return ${clamp};`,
  '}',
  '',
  '// Runs every second and sends each delivery whose wait is over.',
  'export async function drainDue(limit = 100) {',
  '  const due = await queue.due({ limit });',
  '  for (const delivery of due) {',
  '    const claimed = await queue.claim(delivery);',
  '    if (!claimed) continue;',
  '    try {',
  '      await send(delivery);',
  '      await queue.done(delivery);',
  '    } catch (error) {',
  "      log.warn('retry failed', { id: delivery.id, error });",
  '      await retry(delivery);',
  '    }',
  '  }',
  '}',
  '',
  '// Replays a delivery by hand from the dead letter queue.',
  'export async function replay(id: string) {',
  '  const delivery = await queue.dead.find(id);',
  '  if (!delivery) throw new NotFound(id);',
  '  delivery.attempts = 0;',
  '  await queue.schedule(delivery, { after: 0 });',
  "  log.info('delivery replayed', { id });",
  '}',
);

const workerHead = (permanent: boolean) => text(
  "import { log } from '../lib/log.ts';",
  ...(permanent ? ["import { deadLetter } from '../queue/dead.ts';"] : []),
  "import { queue } from '../queue/index.ts';",
  "import { retry } from './retry.ts';",
  "import { send } from './send.ts';",
  "import type { Delivery } from './types.ts';",
  ...(permanent ? [] : ["import type { Worker } from './pool.ts';"]),
  '',
  ...(permanent ? [
    '// These never succeed, however often we try.',
    'const PERMANENT = new Set([400, 401, 403, 404, 410, 422, 429]);',
    'const isPermanent = (status: number) => PERMANENT.has(status);',
    '',
  ] : [
    '// Every delivery that fails goes to retry, which decides whether another',
    '// attempt is worth it. A worker finishes one delivery before it asks the',
    '// queue for the next, so a slow endpoint holds up one worker and no more.',
    '',
  ]),
  'export async function work(signal: AbortSignal) {',
  '  while (!signal.aborted) {',
  '    const delivery = await queue.next({ signal });',
  '    if (delivery) await handle(delivery);',
  '  }',
  "  log.info('worker stopped');",
  '}',
  '',
  'async function markSent(delivery: Delivery) {',
  '  await queue.done(delivery);',
  "  log.info('delivered', { id: delivery.id });",
  '}',
  '',
  '// One delivery from start to finish.',
  'export async function handle(delivery: Delivery) {',
  '  if (delivery.cancelled) return queue.done(delivery);',
  '  delivery.startedAt = Date.now();',
  '',
  '  // The endpoint has ten seconds to answer.',
);

const testHead = text(
  "import { describe, expect, it } from 'vitest';",
  "import { MAX_DELAY } from '../src/config/limits.ts';",
  "import { nextDelay, retry } from '../src/delivery/retry.ts';",
  "import { fakeQueue, makeDelivery } from './helpers.ts';",
  '',
  "describe('retry', () => {",
  "  it('schedules another attempt', async () => {",
  '    const queue = fakeQueue();',
  '    await retry(makeDelivery({ attempts: 0 }));',
  '    expect(queue.scheduled).toHaveLength(1);',
  '  });',
  '',
  "  it('keeps the payload as it was', async () => {",
  '    const queue = fakeQueue();',
  "    const delivery = makeDelivery({ payload: { hello: 'world' } });",
  '    await retry(delivery);',
  '    expect(queue.scheduled[0].payload).toEqual(delivery.payload);',
  '  });',
  '',
  "  it('gives up in the end', async () => {",
  '    const queue = fakeQueue();',
  '    await retry(makeDelivery({ attempts: 9 }));',
  '    expect(queue.scheduled).toHaveLength(0);',
  '  });',
  '',
  "  it('does not touch a cancelled delivery', async () => {",
  '    const queue = fakeQueue();',
  '    await retry(makeDelivery({ cancelled: true }));',
  '    expect(queue.dead).toHaveLength(0);',
  '  });',
  '});',
  '',
  '// The wait grows with each attempt, up to a limit.',
  '// The table in guides/retries.mdx shows the same numbers, so change',
  '// both together. A little randomness is added on top, which is why',
  '// these tests compare with a range and not with one value.',
  '',
);
const testOld = testHead + text("describe('nextDelay', () => {", '});');
const testNew = testHead + text(
  "describe('nextDelay', () => {",
  "  it('doubles each time', () => {",
  '    expect(nextDelay(3)).toBeGreaterThanOrEqual(4_000);',
  '  });',
  "  it('never waits longer than the limit', () => {",
  '    expect(nextDelay(10)).toBeLessThanOrEqual(MAX_DELAY);',
  '  });',
  '});',
);

export const backoff = (clamp = 'Math.min(base, MAX_DELAY) + jitter(250)', permanent429 = true): FileText[] => [
  {
    path: 'src/delivery/retry.ts',
    old: retryOldHead + text('export async function retry(delivery: Delivery) {', '  const attempt = delivery.attempts + 1;', '  if (attempt > 3) return drop(delivery);', '  await sleep(30_000);', '  return send(delivery);', '}'),
    new: retryNew(clamp),
  },
  {
    path: 'src/delivery/worker.ts',
    old: workerHead(false) + text('  const result = await send(delivery);', '  if (!result.ok) await retry(delivery);', '}'),
    new: workerHead(true).replace(permanent429 ? '' : ', 429', '') + text('  const result = await send(delivery);', '  if (result.ok) return markSent(delivery);', "  if (isPermanent(result.status)) return deadLetter(delivery, 'rejected');", '  await retry(delivery);', '}'),
  },
  { path: 'test/retry.test.ts', old: testOld, new: testNew },
  {
    path: 'src/config/limits.ts',
    old: text('// How hard we try before giving up on an endpoint.', 'export const RETRY_EVERY = 30_000;'),
    new: text('// How hard we try before giving up on an endpoint.', 'export const MAX_ATTEMPTS = 5;', 'export const MAX_DELAY = 60_000;'),
  },
];

const swap = (files: FileText[], path: string, ...pairs: [string, string][]) => files.map((f) => (f.path !== path ? f : { ...f, new: pairs.reduce((t, [a, b]) => { if (!t.includes(a)) throw new Error(`${path} has no "${a}"`); return t.replace(a, b); }, f.new!) }));
const without = (files: FileText[], ...paths: string[]) => files.filter((f) => !paths.includes(f.path));
const REPLAY = backoff()[0]!.new!.slice(backoff()[0]!.new!.indexOf('\n// Replays'));

/** The second revision: three attempts, and nothing to replay a delivery with yet. */
export const backoffSecond = (): FileText[] => swap(swap(backoff(), 'src/config/limits.ts', ['MAX_ATTEMPTS = 5', 'MAX_ATTEMPTS = 3']), 'src/delivery/retry.ts', [REPLAY, ''], ["import { NotFound } from '../errors.ts';\n", '']);

/** The first revision: only the longer waits. No upper limit, no dead letter queue and no tests. */
export const backoffFirst = (): FileText[] => swap(swap(without(backoffSecond(), 'test/retry.test.ts', 'src/delivery/worker.ts'), 'src/config/limits.ts', ['export const MAX_DELAY = 60_000;\n', '']), 'src/delivery/retry.ts',
  ['MAX_ATTEMPTS, MAX_DELAY', 'MAX_ATTEMPTS'], ["import { deadLetter } from '../queue/dead.ts';", "import { drop } from '../queue/drop.ts';"],
  ["deadLetter(delivery, 'attempts_exhausted')", 'drop(delivery)'], ['Math.min(base, MAX_DELAY)', 'base']);

export const claim: FileText[] = [
  {
    path: 'src/queue/claim.ts',
    old: text(
      "import { db } from '../db.ts';", "import type { Delivery } from '../delivery/types.ts';", '',
      '// Marks a delivery as ours, so no other worker sends it.', 'export async function claim(delivery: Delivery, worker: string) {',
      "  const row = await db.one('SELECT owner FROM deliveries WHERE id = $1', [delivery.id]);", '  if (row.owner) return false;',
      "  await db.run('UPDATE deliveries SET owner = $1 WHERE id = $2', [worker, delivery.id]);", '  return true;', '}', '',
      'export async function release(delivery: Delivery) {', "  await db.run('UPDATE deliveries SET owner = NULL WHERE id = $1', [delivery.id]);", '}',
    ),
    new: text(
      "import { db } from '../db.ts';", "import type { Delivery } from '../delivery/types.ts';", '',
      '// Marks a delivery as ours, so no other worker sends it.', '// The row stays locked until the transaction ends, so two workers can never both read it as free.',
      'export async function claim(delivery: Delivery, worker: string) {', '  return db.transaction(async (tx) => {', '    const row = await tx.one(',
      "      'SELECT owner FROM deliveries WHERE id = $1 FOR UPDATE SKIP LOCKED',", '      [delivery.id],', '    );', '    if (!row || row.owner) return false;',
      "    await tx.run('UPDATE deliveries SET owner = $1, claimed_at = now() WHERE id = $2', [worker, delivery.id]);", '    return true;', '  });', '}', '',
      'export async function release(delivery: Delivery) {', "  await db.run('UPDATE deliveries SET owner = NULL, claimed_at = NULL WHERE id = $1', [delivery.id]);", '}',
    ),
  },
  {
    path: 'test/claim.test.ts',
    old: text("import { expect, it } from 'vitest';", "import { claim } from '../src/queue/claim.ts';", "import { makeDelivery } from './helpers.ts';", '', "it('claims a free delivery', async () => {", "  expect(await claim(makeDelivery(), 'a')).toBe(true);", '});'),
    new: text("import { expect, it } from 'vitest';", "import { claim } from '../src/queue/claim.ts';", "import { makeDelivery } from './helpers.ts';", '', "it('claims a free delivery', async () => {", "  expect(await claim(makeDelivery(), 'a')).toBe(true);", '});', '',
      "it('lets only one of two workers win', async () => {", '  const delivery = makeDelivery();', "  const results = await Promise.all([claim(delivery, 'a'), claim(delivery, 'b')]);", '  expect(results.filter(Boolean)).toHaveLength(1);', '});', '',
      "it('wins every time under load', async () => {", '  for (let i = 0; i < 200; i++) {', '    const delivery = makeDelivery();', "    const workers = Array.from({ length: 8 }, (_, n) => claim(delivery, `worker ${n}`));", '    const won = (await Promise.all(workers)).filter(Boolean);', '    expect(won).toHaveLength(1);', '  }', '});'),
  },
];

/** The first revision: the lock is asked for, but let go before the update. */
export const claimFirst: FileText[] = claim.filter((f) => f.path === 'src/queue/claim.ts').map((f) => ({ ...f, new: f.old!.replace("WHERE id = $1', [delivery.id]);\n  if", "WHERE id = $1 FOR UPDATE SKIP LOCKED', [delivery.id]);\n  if").replace('if (row.owner)', 'if (!row || row.owner)') }));

export const keys: FileText[] = [
  {
    path: 'src/auth/keys.go',
    old: text('package auth', '', 'import (', '\t"crypto/ed25519"', '\t"os"', ')', '', '// Key signs and verifies requests between services.', 'type Key struct {', '\tID      string', '\tPublic  ed25519.PublicKey', '\tPrivate ed25519.PrivateKey', '}', '',
      '// LoadKey reads the signing key once, when the gateway starts.', 'func LoadKey(path string) (*Key, error) {', '\traw, err := os.ReadFile(path)', '\tif err != nil {', '\t\treturn nil, err', '\t}', '\treturn parseKey(raw)', '}'),
    new: text('package auth', '', 'import (', '\t"crypto/ed25519"', '\t"os"', '\t"sync"', '\t"time"', ')', '', '// GracePeriod is how long an old key still verifies after it was replaced.', 'const GracePeriod = 10 * time.Minute', '', '// Key signs and verifies requests between services.', 'type Key struct {', '\tID        string', '\tPublic    ed25519.PublicKey', '\tPrivate   ed25519.PrivateKey', '\tRetiredAt time.Time', '}', '',
      '// KeyRing holds the current key and the ones that were just replaced.', 'type KeyRing struct {', '\tmu      sync.RWMutex', '\tcurrent *Key', '\told     []*Key', '\tnow     func() time.Time', '}', '',
      '// Rotate makes next the signing key. Requests signed with the previous key stay valid for GracePeriod.', 'func (r *KeyRing) Rotate(next *Key) {', '\tr.mu.Lock()', '\tdefer r.mu.Unlock()', '\tif r.current != nil && r.current.ID == next.ID {', '\t\treturn', '\t}', '\tif r.current != nil {', '\t\tr.current.RetiredAt = r.now()', '\t\tr.old = append(r.old, r.current)', '\t}', '\tr.current = next', '\tr.dropExpired()', '}', '',
      '// Find returns the key with this id, or nil when it is unknown or expired.', 'func (r *KeyRing) Find(id string) *Key {', '\tr.mu.RLock()', '\tdefer r.mu.RUnlock()', '\tif r.current != nil && r.current.ID == id {', '\t\treturn r.current', '\t}', '\tfor _, k := range r.old {', '\t\tif k.ID == id && r.now().Sub(k.RetiredAt) < GracePeriod {', '\t\t\treturn k', '\t\t}', '\t}', '\treturn nil', '}', '',
      'func (r *KeyRing) dropExpired() {', '\tkept := r.old[:0]', '\tfor _, k := range r.old {', '\t\tif r.now().Sub(k.RetiredAt) < GracePeriod {', '\t\t\tkept = append(kept, k)', '\t\t}', '\t}', '\tr.old = kept', '}', '',
      '// LoadKey reads a signing key from disk.', 'func LoadKey(path string) (*Key, error) {', '\traw, err := os.ReadFile(path)', '\tif err != nil {', '\t\treturn nil, err', '\t}', '\treturn parseKey(raw)', '}'),
  },
  {
    path: 'src/auth/verify.go',
    old: text('package auth', '', 'import "crypto/ed25519"', '', '// Verify checks that a request was signed by another service.', 'func Verify(key *Key, message, signature []byte) error {', '\tif !ed25519.Verify(key.Public, message, signature) {', '\t\treturn ErrBadSignature', '\t}', '\treturn nil', '}'),
    new: text('package auth', '', 'import "crypto/ed25519"', '', '// Verify checks that a request was signed by another service.', '// keyID comes from the request, because an old key may still be in use.', 'func (r *KeyRing) Verify(keyID string, message, signature []byte) error {', '\tkey := r.Find(keyID)', '\tif key == nil {', '\t\treturn ErrUnknownKey', '\t}', '\tif !ed25519.Verify(key.Public, message, signature) {', '\t\treturn ErrBadSignature', '\t}', '\treturn nil', '}'),
  },
  {
    path: 'src/auth/keys_test.go',
    old: null,
    new: text('package auth', '', 'import (', '\t"testing"', '\t"time"', ')', '', 'func TestOldKeyWorksForTenMinutes(t *testing.T) {', '\tnow := time.Now()', '\tring := &KeyRing{now: func() time.Time { return now }}', '\tring.Rotate(&Key{ID: "a"})', '\tring.Rotate(&Key{ID: "b"})', '\tif ring.Find("a") == nil {', '\t\tt.Fatal("the old key should still verify")', '\t}', '\tnow = now.Add(GracePeriod)', '\tif ring.Find("a") != nil {', '\t\tt.Fatal("the old key should have expired")', '\t}', '}', '',
      'func TestRotatingToTheSameKeyDoesNothing(t *testing.T) {', '\tring := &KeyRing{now: time.Now}', '\tring.Rotate(&Key{ID: "a"})', '\tring.Rotate(&Key{ID: "a"})', '\tif len(ring.old) != 0 {', '\t\tt.Fatal("the current key was retired")', '\t}', '}'),
  },
];

const SAME_KEY = '\tif r.current != nil && r.current.ID == next.ID {\n\t\treturn\n\t}\n';
const SAME_KEY_TEST = keys[2]!.new!.slice(keys[2]!.new!.indexOf('\nfunc TestRotatingToTheSame'));
/** The second revision: setting the same key again still retires it. */
export const keysSecond = swap(swap(keys, 'src/auth/keys.go', [SAME_KEY, '']), 'src/auth/keys_test.go', [SAME_KEY_TEST, '']);
/** The first revision: old keys work for an hour, and there are no tests. */
export const keysFirst = swap(without(keysSecond, 'src/auth/keys_test.go'), 'src/auth/keys.go', ['GracePeriod = 10 * time.Minute', 'GracePeriod = time.Hour']);

const pageOld = text("import { Chart } from '../ui/Chart';", "import { getEndpoint } from '../data';", '', 'export default async function EndpointPage({ params }: { params: { id: string } }) {', '  const endpoint = await getEndpoint(params.id);', '  return (', '    <main>', '      <h1>{endpoint.name}</h1>', '      <Chart endpoint={endpoint.id} />', '    </main>', '  );', '}');
export const history = (paged: boolean): FileText[] => [
  {
    path: 'app/endpoints/History.tsx', old: null,
    new: text("'use client';", '', "import { useState } from 'react';", "import { Button } from '../ui/Button';", "import type { Delivery } from '../data';", '',
      'export function History({ endpoint, first }: { endpoint: string; first: Delivery[] }) {', '  const [rows, setRows] = useState(first);', '  const [sending, setSending] = useState<string | null>(null);', '',
      '  async function sendAgain(id: string) {', '    setSending(id);', "    const res = await fetch(`/api/history/${id}`, { method: 'POST' });", '    const next: Delivery = await res.json();', '    setRows((all) => [next, ...all]);', '    setSending(null);', '  }', '',
      ...(paged ? ['  async function older() {', '    const last = rows.at(-1);', '    const res = await fetch(`/api/history?endpoint=${endpoint}&before=${last?.id}`);', '    const more: Delivery[] = await res.json();', '    setRows((all) => [...all, ...more]);', '  }', ''] : []),
      '  if (rows.length === 0) return <p>No deliveries yet.</p>;', '  return (', '    <section>', '      <h2>Recent deliveries</h2>', '      <table>', '        <thead>', '          <tr>', '            <th>Sent</th>', '            <th>Response</th>', '            <th />', '          </tr>', '        </thead>', '        <tbody>', '          {rows.map((row) => (', '            <tr key={row.id}>', '              <td>{row.sentAt}</td>', '              <td data-ok={row.status < 300}>{row.status}</td>', '              <td>', '                <Button disabled={sending === row.id} onClick={() => sendAgain(row.id)}>', '                  Send again', '                </Button>', '              </td>', '            </tr>', '          ))}', '        </tbody>', '      </table>',
      ...(paged ? ['      <Button onClick={older}>Show older</Button>'] : []), '    </section>', '  );', '}'),
  },
  {
    path: 'app/endpoints/page.tsx', old: pageOld,
    new: pageOld.replace("import { getEndpoint } from '../data';", "import { getEndpoint, recentDeliveries } from '../data';\nimport { History } from './History';").replace('(params.id);\n', '(params.id);\n  const recent = await recentDeliveries(endpoint.id, { limit: 50 });\n').replace('id} />\n', 'id} />\n      <History endpoint={endpoint.id} first={recent} />\n'),
  },
  {
    path: 'app/api/history.ts', old: null,
    new: text("import { requireSession } from '../auth';", "import { deliveries, sendNow } from '../data';", '',
      ...(paged ? ['export async function GET(request: Request) {', '  await requireSession(request);', '  const { searchParams } = new URL(request.url);', '  const rows = await deliveries.list({', "    endpoint: searchParams.get('endpoint'),", "    before: searchParams.get('before'),", '    limit: 50,', '  });', '  return Response.json(rows);', '}', ''] : []),
      'export async function POST(request: Request, { params }: { params: { id: string } }) {', '  const session = await requireSession(request);', '  const delivery = await deliveries.find(params.id);', '  if (!delivery || delivery.account !== session.account) {', "    return new Response('Not found', { status: 404 });", '  }', '  return Response.json(await sendNow(delivery));', '}'),
  },
];

/** The first revision, from before main changed the heading of the page. */
export const historyFirst = (): FileText[] => history(false).map((f) => (f.path === 'app/endpoints/page.tsx' ? { ...f, old: older(f.old!), new: older(f.new!) } : f));
const older = (t: string) => t.replace('<h1>{endpoint.name}</h1>', '<h2>{endpoint.name}</h2>');

export const docs: FileText[] = [
  {
    path: 'guides/retries.mdx',
    old: text('# Retries', '', 'Relay sends each webhook up to three times, 30 seconds apart.', 'After the third failure the delivery is dropped.', '', '## What counts as a failure', '', 'Any answer outside 200 to 299, or no answer within ten seconds.'),
    new: text('# Retries', '', 'Relay sends each webhook up to five times. The wait doubles after every failure.', '', '| Attempt | Wait before it |', '| --- | --- |', '| 1 | none |', '| 2 | 1 second |', '| 3 | 2 seconds |', '| 4 | 4 seconds |', '| 5 | 8 seconds |', '',
      'A little randomness is added to every wait, so that many failed deliveries do not come back at the same moment.', '', '## What counts as a failure', '', 'Any answer outside 200 to 299, or no answer within ten seconds.', '', '## The dead letter queue', '', 'After the fifth failure a delivery moves to the dead letter queue. It stays there for 30 days.', '', 'To send one again, open the endpoint in the console and choose **Send again**, or call the API:', '', '```sh', 'curl -X POST https://api.acme.example/v1/deliveries/$ID/replay \\', '  -H "Authorization: Bearer $TOKEN"', '```'),
  },
  {
    path: 'reference/limits.mdx',
    old: text('# Limits', '', '| Limit | Value |', '| --- | --- |', '| Payload size | 256 KB |', '| Attempts | 3 |'),
    new: text('# Limits', '', '| Limit | Value |', '| --- | --- |', '| Payload size | 256 KB |', '| Attempts | 5 |', '| Longest wait between attempts | 1 minute |', '| Time in the dead letter queue | 30 days |'),
  },
];

/** The first revision: the waits are missing, and so are the limits. */
export const docsFirst = swap(without(docs, 'reference/limits.mdx'), 'guides/retries.mdx',
  ['| Attempt | Wait before it |\n| --- | --- |\n| 1 | none |\n| 2 | 1 second |\n| 3 | 2 seconds |\n| 4 | 4 seconds |\n| 5 | 8 seconds |\n\n', '']);

export const payloads: FileText[] = [
  {
    path: 'src/intake/limit.ts', old: null,
    new: text("import { PayloadTooLarge } from '../errors.ts';", '', 'export const MAX_PAYLOAD = 256 * 1024;', '', '// Runs before a payload is read, so a large one costs us almost nothing.', 'export function checkSize(request: Request) {', "  const size = Number(request.headers.get('content-length'));", '  if (size > MAX_PAYLOAD) throw new PayloadTooLarge(size, MAX_PAYLOAD);', '}', '', '// The header can be missing or wrong, so we count while we read too.', 'export async function readLimited(request: Request): Promise<Uint8Array> {', '  const chunks: Uint8Array[] = [];', '  let total = 0;', '  for await (const chunk of request.body!) {', '    total += chunk.byteLength;', '    if (total > MAX_PAYLOAD) throw new PayloadTooLarge(total, MAX_PAYLOAD);', '    chunks.push(chunk);', '  }', '  return Buffer.concat(chunks);', '}'),
  },
  {
    path: 'src/intake/handler.ts',
    old: text("import { queue } from '../queue/index.ts';", '', 'export async function intake(request: Request) {', '  const payload = await request.bytes();', '  await queue.add(payload);', '  return new Response(null, { status: 202 });', '}'),
    new: text("import { queue } from '../queue/index.ts';", "import { checkSize, readLimited } from './limit.ts';", '', 'export async function intake(request: Request) {', '  checkSize(request);', '  const payload = await readLimited(request);', '  await queue.add(payload);', '  return new Response(null, { status: 202 });', '}'),
  },
  {
    path: 'test/limit.test.ts', old: null,
    new: text("import { expect, it } from 'vitest';", "import { checkSize, MAX_PAYLOAD } from '../src/intake/limit.ts';", '', "it('refuses a payload that is too large', () => {", "  const request = new Request('https://relay.test', {", "    method: 'POST',", "    headers: { 'content-length': String(MAX_PAYLOAD + 1) },", '  });', '  expect(() => checkSize(request)).toThrow();', '});'),
  },
];

/** The first revision: the same check under another file name, and without counting while reading. */
export const payloadsFirst: FileText[] = payloads.map((f) => ({
  ...f, path: f.path.replace('intake/limit.ts', 'intake/size.ts'),
  new: f.new!.replace('./limit.ts', './size.ts').replace('intake/limit.ts', 'intake/size.ts')
    .replace('// The header can be missing or wrong, so we count while we read too.\n', '').replace(/ {4}(total \+=|if \(total).*\n/g, '').replace('  let total = 0;\n', ''),
}));

export const session: FileText[] = [
  {
    path: 'src/auth/session.go',
    old: text('package auth', '', 'import "time"', '', '// SessionLength is how long a person stays signed in.', 'const SessionLength = 24 * time.Hour', '', 'type Session struct {', '\tUser      string', '\tExpiresAt time.Time', '}', '', 'func NewSession(user string) Session {', '\treturn Session{User: user, ExpiresAt: time.Now().Add(SessionLength)}', '}'),
    new: text('package auth', '', 'import "time"', '', '// SessionLength is how long a session lasts without being used.', 'const SessionLength = time.Hour', '', 'type Session struct {', '\tUser      string', '\tExpiresAt time.Time', '}', '', 'func NewSession(user string) Session {', '\treturn Session{User: user, ExpiresAt: time.Now().Add(SessionLength)}', '}', '', '// Extend keeps an active person signed in.', 'func (s *Session) Extend() {', '\ts.ExpiresAt = time.Now().Add(SessionLength)', '}'),
  },
  {
    path: 'src/auth/session_test.go',
    old: text('package auth', '', 'import "testing"', '', 'func TestSessionLastsADay(t *testing.T) {', '\ts := NewSession("ada")', '\tif time.Until(s.ExpiresAt) < 23*time.Hour {', '\t\tt.Fatal("expired too early")', '\t}', '}'),
    new: text('package auth', '', 'import "testing"', '', 'func TestSessionLastsAnHour(t *testing.T) {', '\ts := NewSession("ada")', '\tif time.Until(s.ExpiresAt) > time.Hour {', '\t\tt.Fatal("expired too late")', '\t}', '}'),
  },
];

/** The first revision: half an hour, and nothing keeps an active person signed in. */
export const sessionFirst = swap(without(session, 'src/auth/session_test.go'), 'src/auth/session.go', ['SessionLength = time.Hour', 'SessionLength = 30 * time.Minute'],
  [session[0]!.new!.slice(session[0]!.new!.indexOf('\n// Extend')), '']);

const chartOld = text("import { format } from 'date-fns';", "import { Bars } from '../ui/Bars';", "import type { Usage } from '../data';", '', 'export function UsageChart({ usage }: { usage: Usage[] }) {', '  const days = new Map<string, number>();', '  for (const u of usage) {', "    const day = u.at.toISOString().slice(0, 10);", '    days.set(day, (days.get(day) ?? 0) + u.count);', '  }', '  return <Bars data={[...days]} label={(d) => format(new Date(d), \'d MMM\')} />;', '}');
export const chart: FileText[] = [{
  path: 'app/usage/chart.tsx', old: chartOld,
  new: chartOld.replace("import { format } from 'date-fns';\n", '').replace("    const day = u.at.toISOString().slice(0, 10);", '    // en-CA writes dates as 2026-12-24, in the time zone of the person looking.\n    const day = u.at.toLocaleDateString(\'en-CA\');').replace("label={(d) => format(new Date(d), 'd MMM')}", 'label={shortDay}').replace('export function UsageChart', "const shortDay = (day: string) =>\n  new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });\n\nexport function UsageChart"),
}];
/** The first revision: right for the reader, but written in the order of their language, so days did not sort. */
export const chartFirst = swap(chart, 'app/usage/chart.tsx', ['    // en-CA writes dates as 2026-12-24, in the time zone of the person looking.\n', ''], ["toLocaleDateString('en-CA')", 'toLocaleDateString()']);
