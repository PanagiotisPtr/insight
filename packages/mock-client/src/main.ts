import { existsSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { ErrorCode, RpcError, run, type ChangeInput, type Session } from '@insight/client-sdk';
import { answer, hover, inPieces, summarize, walkthrough } from './ai.ts';
import { Director, Lost, type FailMode } from './director.ts';
import { sam } from './people.ts';
import { World } from './world.ts';

/**
 * The demo client. It stands in for a real one: a made-up code host, CI service and AI service in one program.
 * MOCK_DATA     where it remembers what happened, so a restart carries on
 * MOCK_CONTROL  a local socket for Demo Controls
 * MOCK_SCALE    how many extra pull requests exist
 * MOCK_SPEED    0 answers at once, for tests
 */
const { MOCK_DATA, MOCK_CONTROL, MOCK_SCALE = '40', MOCK_SPEED = '1' } = process.env;
const world = new World(MOCK_DATA ? join(MOCK_DATA, 'world.ndjson') : null, Number(MOCK_SCALE));
const director = new Director(world);
const speed = Number(MOCK_SPEED);
const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms * speed);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new RpcError(ErrorCode.cancelled, 'Cancelled')); }, { once: true });
});

/** The "Slow client" switch. It is kept, so that a restart is slow as well. */
const slowFile = MOCK_DATA ? join(MOCK_DATA, 'slow') : null;
let slow = process.env.MOCK_SLOW === '1' || (slowFile !== null && existsSync(slowFile));
/** Before everything Insight has to wait for. */
const lag = (signal?: AbortSignal) => slow ? new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, 2500);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new RpcError(ErrorCode.cancelled, 'Cancelled')); }, { once: true });
}) : undefined;

let session: Session | null = null;
let signedOut = false;
let failRefresh = false;
/** Demo Controls can make every answer think for longer, pause halfway or fail halfway. */
const ai = { think: false, pause: false, fail: false };
/** Says nothing until the switch goes off again, or for 15 seconds. */
async function hold(which: 'think' | 'pause', signal: AbortSignal) {
  for (const end = Date.now() + 15_000; ai[which] && Date.now() < end;) {
    if (signal.aborted) throw new RpcError(ErrorCode.cancelled, 'Cancelled');
    await new Promise((r) => setTimeout(r, 40));
  }
}
/** Answers the way an AI service does: nothing at first, then thinking, then words at an uneven pace. */
async function speak(token: string, text: string, doing: string[], signal: AbortSignal) {
  await wait(200, signal);
  session!.think(token);
  await wait(350, signal);
  for (const status of doing) { session!.think(token, status); await wait(600, signal); }
  await hold('think', signal);
  const pieces = inPieces(text), half = Math.floor(pieces.length / 2);
  for (const [i, piece] of pieces.entries()) {
    if (i === half) await hold('pause', signal);
    if (i === half && ai.fail) throw new RpcError(ErrorCode.internal, 'The AI service stopped answering.');
    session!.write(token, piece);
    await wait(15 + ((i * 5) % 7) * 9, signal);
  }
}
const names = (paths: string[]) => [...new Set(paths.map((p) => p.split('/').pop()!))].slice(0, 2).map((n) => `Reading ${n}`);
/** The last cursor Insight has stored. Everything after it still has to be sent. */
let sent: string | null = null;
let sending = false;

/** Sends what is new, one batch at a time and in order. */
async function drain() {
  if (sending || signedOut || !session || sent === null) return;
  sending = true;
  try {
    for (;;) {
      const next: { changes: ChangeInput[]; cursor: string } | undefined = world.since(sent)?.[0];
      if (!next || signedOut) break;
      await session.push(next);
      sent = next.cursor;
    }
  } catch { /* The connection closed. The next one resumes from the cursor Insight kept. */ } finally {
    sending = false;
  }
}
// A moment later, so that the answer to a submitted review goes first.
world.onCommit = () => void setTimeout(() => void drain(), 5);

const files = (pull: string, revision: string, base?: string) => {
  const f = world.changes(pull, revision, base);
  if (!f) throw new RpcError(ErrorCode.invalidParams, 'That revision does not exist.');
  return f;
};
const needOnline = () => { if (signedOut) throw new RpcError(ErrorCode.internal, 'You are signed out of the code host.'); };

run({
  'initialize': async () => (await lag(), {
    protocolVersion: '1.0', client: { name: 'Demo client', version: '0.1.0' }, reviewer: { ...sam, teams: ['Delivery', 'Security'] },
    capabilities: { ai: true, walkthroughGenerate: true, hover: true, fileContent: true, requestChanges: true, resolveThreads: true, compareRevisions: true, revisionSummary: true, refresh: true },
    sources: [
      { id: 'ci', name: 'CI', description: 'Annotations and live events' }, { id: 'ai', name: 'AI review', description: 'Annotations and chat' },
      { id: 'coverage', name: 'Coverage', description: 'Annotations and hover cards' },
      { id: 'owners', name: 'Code owners', description: 'Hover cards and inbox labels' }, { id: 'traces', name: 'Production traces', description: 'Hover cards' },
    ],
    fields: [{ key: 'team', label: 'Teams', description: 'Team that owns the change' }],
  }),
  'sync/start': ({ cursor }) => ({ mode: world.since(cursor) ? 'resume' : 'snapshot' }),
  async started(s, cursor) {
    session = s;
    if (signedOut) return s.status({ state: 'signedOut', message: 'You are signed out of the code host.' });
    if (world.since(cursor)) sent = cursor;
    else {
      const at = world.cursor;
      const all = world.snapshot();
      const size = 200;
      try {
        for (let i = 0; i < all.length; i += size) await s.push({ cursor: at, changes: all.slice(i, i + size), snapshotComplete: i + size >= all.length });
      } catch { return; }
      sent = at;
    }
    await drain();
  },
  async 'revision/files'({ pullRequest, revision, base, page }, signal) {
    await lag(signal);
    needOnline();
    const all = files(pullRequest, revision, base), from = Number(page ?? 0), to = from + 250;
    return { files: all.slice(from, to), nextPage: to < all.length ? String(to) : null };
  },
  async 'file/content'({ pullRequest, revision, path, side }, signal) {
    await lag(signal);
    needOnline();
    const known = world.files(pullRequest, revision);
    const f = known === 'huge' ? (await import('./generate.ts')).huge(path)[0]?.text : known?.find((x) => x.path === path);
    const content = side === 'old' ? f?.old : f?.new;
    if (content === undefined || content === null) throw new RpcError(ErrorCode.invalidParams, 'That file does not exist on this side.');
    return { content };
  },
  async 'pullRequest/refresh'({ pullRequest }, signal) {
    await lag(signal);
    needOnline();
    if (failRefresh) throw new RpcError(ErrorCode.internal, 'The code host is not answering.');
    const p = world.pulls.get(pullRequest);
    if (!p) return { changes: [{ type: 'pullRequest.remove', id: pullRequest }] };
    // Only what a code host would look up again. Insight keeps everything else.
    const { id, title, state: now, revision, revisions, reviews, reviewRequests, checks, additions, deletions, updatedAt } = p;
    return { changes: [
      { type: 'pullRequest.update', pullRequest: { id, title, state: now, revision, revisions, reviews, reviewRequests, checks, additions, deletions, updatedAt } },
      ...[...world.threads.values()].filter((t) => t.pullRequest === id).map((thread): ChangeInput => ({ type: 'thread.set', thread })),
    ] };
  },
  async 'revisions/summarize'({ pullRequest, from, to, progressToken }, signal) {
    await lag(signal);
    needOnline();
    const change = world.compare(pullRequest, from, to);
    if (!change) throw new RpcError(ErrorCode.invalidParams, 'That revision does not exist.');
    const markdown = summarize(change);
    await speak(progressToken, markdown, change === 'huge' ? ['Comparing'] : names(change.map((f) => f.path)), signal);
    return { markdown };
  },
  async 'review/submit'(r) {
    needOnline();
    await wait(500);
    try {
      return director.submit(r);
    } catch (e) {
      // Closing without an answer is what a crash in the middle of posting looks like.
      if (e instanceof Lost) setTimeout(() => process.exit(1), 5);
      if (e instanceof Lost) return new Promise(() => {});
      throw e;
    } finally {
      tell();
    }
  },
  'review/status': ({ submissionId }) => {
    const result = world.submissions.get(submissionId);
    return result ? { state: 'finished', result } : { state: 'unknown' };
  },
  async 'ai/send'(p, signal) {
    await lag(signal);
    needOnline();
    const a = answer(world, p);
    await speak(p.progressToken, a.text, names([...(p.context.path ? [p.context.path] : []), ...a.references.map((r) => r.path)]), signal);
    return a;
  },
  async 'walkthrough/generate'({ pullRequest, revision, progressToken }, signal) {
    await lag(signal);
    needOnline();
    const markdown = walkthrough(world, pullRequest, revision);
    await speak(progressToken, markdown, ['Reading the change', 'Finding the best order'], signal);
    return { markdown };
  },
  'hover/get': (p) => hover(world, p),
});

// ---- Demo Controls ----

let busy: ReturnType<typeof setInterval> | null = null;
const viewers = new Set<Socket>();
const state = () => ({ slow, failRefresh, ...ai, signedOut, busy: busy !== null, failNext: director.failNext, received: director.received });
function tell() { for (const v of viewers) v.write(JSON.stringify({ state: state() }) + '\n'); }

const actions: Record<string, (value?: string) => void> = {
  annotate: () => director.annotate(), push: () => director.push(), mergeMain: () => director.mergeMain(), failChecks: () => director.checks(true), passChecks: () => director.checks(false),
  reply: () => director.reply(), mention: () => director.mention(), merge: () => director.merge(), create: () => director.create(), huge: () => director.huge(),
  failNext: (v) => { director.failNext = (v || null) as FailMode | null; },
  busy: () => { if (busy) { clearInterval(busy); busy = null; } else busy = setInterval(() => director.something(), 8000); },
  signOut: () => { signedOut = true; session?.status({ state: 'signedOut', message: 'You are signed out of the code host.' }); },
  signIn: () => { signedOut = false; session?.status({ state: 'ok' }); if (sent !== null) void drain(); },
  slow: (v) => { slow = v ? v === 'on' : !slow; if (slowFile) { if (slow) writeFileSync(slowFile, ''); else rmSync(slowFile, { force: true }); } },
  failRefresh: () => { failRefresh = !failRefresh; },
  think: () => { ai.think = !ai.think; },
  pause: () => { ai.pause = !ai.pause; },
  fail: () => { ai.fail = !ai.fail; },
  crash: () => { setTimeout(() => process.exit(1), 20); },
  reset: () => { if (MOCK_DATA) rmSync(join(MOCK_DATA, 'world.ndjson'), { force: true }); setTimeout(() => process.exit(0), 20); },
};

if (MOCK_CONTROL) {
  try { unlinkSync(MOCK_CONTROL); } catch { /* First start. */ }
  createServer((socket) => {
    viewers.add(socket);
    socket.on('close', () => viewers.delete(socket)).on('error', () => socket.destroy());
    socket.write(JSON.stringify({ state: state() }) + '\n');
    let rest = '';
    socket.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        const { id, action, value } = JSON.parse(line) as { id: number; action: string; value?: string };
        let error: string | undefined;
        try { actions[action]?.(value); } catch (e) { error = e instanceof Error ? e.message : String(e); }
        socket.write(JSON.stringify({ id, error, state: state() }) + '\n');
        tell();
      }
    });
  }).listen(MOCK_CONTROL).unref();
}
export type ControlState = ReturnType<typeof state>;
