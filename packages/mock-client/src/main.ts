import { rmSync, unlinkSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { ErrorCode, RpcError, run, type ChangeInput, type Session } from '@insight/client-sdk';
import { answer, hover, walkthrough } from './ai.ts';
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

let session: Session | null = null;
let signedOut = false;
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

const files = (pull: string, revision: string) => {
  const f = world.changes(pull, revision);
  if (!f) throw new RpcError(ErrorCode.invalidParams, 'That revision does not exist.');
  return f;
};
const needOnline = () => { if (signedOut) throw new RpcError(ErrorCode.internal, 'You are signed out of the code host.'); };

run({
  'initialize': () => ({
    protocolVersion: '1.0', client: { name: 'Demo client', version: '0.1.0' }, reviewer: { ...sam, teams: ['Delivery', 'Security'] },
    capabilities: { ai: true, walkthroughGenerate: true, hover: true, fileContent: true, requestChanges: true, resolveThreads: true },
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
  async 'revision/files'({ pullRequest, revision, page }) {
    needOnline();
    const all = files(pullRequest, revision), from = Number(page ?? 0), to = from + 250;
    return { files: all.slice(from, to), nextPage: to < all.length ? String(to) : null };
  },
  async 'file/content'({ pullRequest, revision, path, side }) {
    needOnline();
    const known = world.files(pullRequest, revision);
    const f = known === 'huge' ? (await import('./generate.ts')).huge(path)[0]?.text : known?.find((x) => x.path === path);
    const content = side === 'old' ? f?.old : f?.new;
    if (content === undefined || content === null) throw new RpcError(ErrorCode.invalidParams, 'That file does not exist on this side.');
    return { content };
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
    needOnline();
    const a = answer(world, p);
    await wait(350, signal);
    for (const word of a.text.match(/\S+\s*/g) ?? []) {
      session!.progress(p.progressToken, word);
      await wait(28, signal);
    }
    return a;
  },
  async 'walkthrough/generate'({ pullRequest, revision, progressToken }, signal) {
    needOnline();
    session!.progress(progressToken, 'Reading the change');
    await wait(2200, signal);
    return { markdown: walkthrough(world, pullRequest, revision) };
  },
  'hover/get': (p) => hover(world, p),
});

// ---- Demo Controls ----

let busy: ReturnType<typeof setInterval> | null = null;
const viewers = new Set<Socket>();
const state = () => ({ signedOut, busy: busy !== null, failNext: director.failNext, received: director.received });
function tell() { for (const v of viewers) v.write(JSON.stringify({ state: state() }) + '\n'); }

const actions: Record<string, (value?: string) => void> = {
  annotate: () => director.annotate(), push: () => director.push(), failChecks: () => director.checks(true), passChecks: () => director.checks(false),
  reply: () => director.reply(), mention: () => director.mention(), merge: () => director.merge(), create: () => director.create(), huge: () => director.huge(),
  failNext: (v) => { director.failNext = (v || null) as FailMode | null; },
  busy: () => { if (busy) { clearInterval(busy); busy = null; } else busy = setInterval(() => director.something(), 8000); },
  signOut: () => { signedOut = true; session?.status({ state: 'signedOut', message: 'You are signed out of the code host.' }); },
  signIn: () => { signedOut = false; session?.status({ state: 'ok' }); if (sent !== null) void drain(); },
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
