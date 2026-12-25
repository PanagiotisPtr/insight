import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, type ChangeInput, type Session, type Transport } from '@insight/client-sdk';
import { streamTransport } from '@insight/protocol';
import type { LiveEvent, Notice } from '../src/api-types.ts';
import { createEngine, type ActionInput, type ActionName, type ActionResult, type Engine } from '../src/engine.ts';

export const MOCK = fileURLToPath(new URL('../../mock-client/src/main.ts', import.meta.url));
export const RELAY = 'acme/relay#482';

export async function until<T>(what: string, check: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const cleanups: (() => unknown)[] = [];
export async function cleanUp() {
  for (const c of cleanups.splice(0).reverse()) await c();
}
export function tempDir() {
  // Short, because a socket path on macOS may have 104 characters at most.
  const dir = mkdtempSync(join(tmpdir(), 'in-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

export type Kit = ReturnType<typeof kit>;
/** An engine with typed calls and a record of what it announced. */
export function kit(options: { dir?: string; silence?: number; search?: { binary: string; dir: string } } = {}) {
  const dir = options.dir ?? tempDir();
  const logs: string[] = [];
  const engine: Engine = createEngine({ dbFile: join(dir, 'insight.db'), search: options.search, ...(options.silence ? { silence: options.silence } : {}), log: (l) => logs.push(l) });
  const events: LiveEvent[] = [];
  const notices: Notice[] = [];
  engine.bus.listen((es) => { for (const e of es) { events.push(e); if (e.type === 'notice') notices.push(e.notice); } });
  let closed: Promise<void> | null = null;
  const close = () => (closed ??= engine.close());
  cleanups.push(close);
  return {
    dir, engine, logs, events, notices, close,
    call: <N extends ActionName>(name: N, ...input: undefined extends ActionInput<N> ? [ActionInput<N>?] : [ActionInput<N>]) =>
      engine.call(name, input[0]) as Promise<ActionResult<N>>,
  };
}

export const mockEnv = (dir: string, extra: Record<string, string> = {}) =>
  ({ MOCK_DATA: dir, MOCK_CONTROL: join(dir, 'c.sock'), MOCK_SCALE: '8', MOCK_SPEED: '0', ...extra });

/** Starts the demo client without Insight's own restarting, so a test decides when it lives and dies. */
export function spawnMock(env: Record<string, string>): { child: ChildProcess; transport: Transport; gone: Promise<void> } {
  const child = spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...env } });
  const gone = new Promise<void>((r) => child.once('exit', () => r()));
  cleanups.push(() => { child.kill('SIGKILL'); return gone; });
  return { child, transport: streamTransport(child.stdout!, child.stdin!), gone };
}

export const synced = (k: Kit) => until('the first sync', () => k.engine.host.connection.state === 'ok' && !k.engine.host.connection.syncing && k.engine.store.cursor() !== null);

/** Two ends of a connection in this process. */
export function pipe(): [Transport, Transport] {
  const make = (): Transport => ({ send: () => {}, close: () => {}, onMessage: () => {}, onClose: () => {} });
  const a = make(), b = make();
  let open = true;
  const link = (from: Transport, to: Transport) => {
    from.send = (text) => { if (open) queueMicrotask(() => { if (open) to.onMessage(text); }); };
    from.close = () => { if (open) { open = false; a.onClose(); b.onClose(); } };
  };
  link(a, b);
  link(b, a);
  return [a, b];
}

type Handlers = Parameters<typeof serve>[1];
/** A small client written inside a test. */
export function fakeClient(k: Kit, handlers: Partial<Handlers> = {}) {
  const [mine, theirs] = pipe();
  let started!: (s: Session) => void;
  const ready = new Promise<Session>((r) => (started = r));
  serve(theirs, {
    'initialize': () => ({ protocolVersion: '1.0', client: { name: 'Test', version: '1' }, reviewer: { id: 'sam', name: 'Sam Rivera', teams: ['Delivery'] }, capabilities: { ai: true, walkthroughGenerate: true, hover: true, requestChanges: true, resolveThreads: true, compareRevisions: true, revisionSummary: true, refresh: true } }),
    'sync/start': () => ({ mode: 'snapshot' as const }),
    'started': (s) => started(s),
    'revision/files': () => ({ files: [] }),
    'review/submit': () => ({ status: 'accepted' as const }),
    'review/status': () => ({ state: 'unknown' as const }),
    ...handlers,
  });
  const attached = k.engine.host.attach(mine);
  return { ready, attached, drop: () => theirs.close() };
}

export const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
export const mina = { id: 'mina', name: 'Mina Okafor' }, sam = { id: 'sam', name: 'Sam Rivera' };
type SetPull = Extract<ChangeInput, { type: 'pullRequest.set' }>;
export const pull = (id: string, patch: Partial<SetPull['pullRequest']> = {}): SetPull => ({
  type: 'pullRequest.set',
  pullRequest: {
    id, repo: 'acme/relay', number: 1, title: `Title of ${id}`, author: mina, state: 'open', sourceBranch: 'a', targetBranch: 'main', revision: 'r1',
    createdAt: at(0), updatedAt: at(0), additions: 1, deletions: 0, approvals: { needed: 1 }, checks: { passed: 1, failed: 0, total: 1 }, ...patch,
  },
});
type C = Extract<ChangeInput, { type: 'thread.set' }>['thread']['comments'][number];
export const thread = (id: string, pullRequest: string, comments: [author: { id: string; name: string }, minute: number, body: string, parent?: number][], patch: { resolved?: boolean; path?: string | null; line?: number | null } = {}): ChangeInput => ({
  type: 'thread.set',
  thread: { id, pullRequest, path: 'a.ts', line: 1, ...patch, comments: comments.map(([author, minute, body, parent], i): C => ({ id: `${id}.${i}`, author, body, createdAt: at(minute), ...(parent === undefined ? {} : { parentId: `${id}.${parent}` }) })) },
});
