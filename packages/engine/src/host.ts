import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';
import {
  Capabilities, ClientNotifications, ClientRequests, ErrorCode, HostRequests, Peer, PROTOCOL_VERSION, RpcError, streamTransport,
  type Change, type HostMethod, type HostParams, type HostResult, type PushParams, type Transport,
} from '@insight/protocol';
import type { ConnectionState } from './api-types.ts';
import type { Bus } from './bus.ts';
import { announce, newsFrom } from './notify.ts';
import type { Store } from './store.ts';

const VERSION = '0.1.0';
export type Command = { line: string } | { file: string; args: string[] };

const TIMEOUT: Partial<Record<HostMethod, number>> = {
  'initialize': 15_000, 'sync/start': 30_000, 'revision/files': 60_000, 'file/content': 20_000,
  'review/submit': 30_000, 'pullRequest/refresh': 15_000, 'review/status': 10_000, 'hover/get': 5_000, 'shutdown': 2_000,
};
/** News that arrives this soon after connecting is catching up, not live. */
const CATCH_UP_MS = 1500;

/** Owns the connection to the client: starting it, the handshake, syncing and restarting. */
export class Host {
  connection: ConnectionState = { state: 'connecting', syncing: false };
  onReady: () => void = () => {};
  onChange: (ids: Iterable<string>) => void = () => {};
  readonly progress = new Map<string, (p: { kind: 'status' | 'text'; text: string }) => void>();
  private store: Store;
  private bus: Bus;
  private peer: Peer | null = null;
  private child: ChildProcess | null = null;
  private stopping = false;
  /** Changes are applied one after the other, in the order their messages arrived. */
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private log: (line: string) => void;

  constructor(store: Store, bus: Bus, log: (line: string) => void = () => {}) {
    this.store = store;
    this.bus = bus;
    this.log = log;
  }

  get capabilities(): Capabilities {
    return this.store.clientInfo()?.capabilities ?? Capabilities.parse({});
  }

  get online() { return this.peer !== null && !this.peer.closed && (this.connection.state === 'ok' || this.connection.state === 'degraded'); }

  /** Starts the client as a child process and restarts it if it stops. */
  launch(command: Command, env: Record<string, string> = {}) {
    // A Mac app does not get the PATH from the person's shell, so a command they typed runs in a login shell.
    // Its startup files may print things, so the messages travel on their own pipe until the client runs.
    const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
    const [file, args] = 'line' in command ? [shell, ['-lc', `exec 1>&3 3>&-; ${command.line}`]] : [command.file, command.args];
    const child: ChildProcess = spawn(file, args, { detached: true, stdio: ['pipe', 'line' in command ? 'ignore' : 'pipe', 'pipe', 'line' in command ? 'pipe' : 'ignore'], env: { ...process.env, ...env } });
    this.child = child;
    const started = Date.now();
    let lastWords = '';
    child.stderr!.setEncoding('utf8').on('data', (t: string) => t.split('\n').filter(Boolean).forEach((l) => { lastWords = l; this.log(l); }));
    child.on('error', (e) => { lastWords = e.message; this.log(e.message); });
    // "close" comes after the last of its output, also when it could not start at all.
    child.on('close', (code, signal) => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      const why = lastWords || (signal ? `It was stopped by ${signal}.` : `It ended with code ${code}.`);
      this.setConnection({ state: 'offline', message: `The client stopped. ${why}`.slice(0, 300), syncing: false });
      this.failures = Date.now() - started > 10_000 ? 0 : this.failures + 1;
      const delay = Math.min(30_000, 250 * 2 ** Math.min(this.failures, 7));
      setTimeout(() => { if (!this.stopping && !this.child) this.launch(command, env); }, delay);
    });
    void this.attach(streamTransport((child.stdout ?? child.stdio[3]) as Readable, child.stdin!));
  }

  /** Runs the handshake on a new connection, which replaces any earlier one. */
  async attach(transport: Transport) {
    this.peer?.close();
    const peer = new Peer(transport);
    this.peer = peer;
    peer.onClose = () => {
      if (this.peer !== peer) return;
      this.peer = null;
      this.setConnection({ state: 'offline', message: this.connection.state === 'offline' ? this.connection.message : undefined, syncing: false });
    };
    this.setConnection({ state: 'connecting', syncing: false });

    let begin!: (s: { snapshot: boolean; first: boolean }) => void;
    const session = new Promise<{ snapshot: boolean; first: boolean }>((r) => (begin = r));
    this.queue = session;
    let snapshotDone = false;
    let connectedAt = 0;
    let caughtUp: ReturnType<typeof newsFrom> = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    peer.onRequest.set('sync/push', (raw) => {
      const run = async () => {
        const { snapshot, first } = await session;
        const parsed = ClientRequests['sync/push'].params.safeParse(raw);
        if (!parsed.success) {
          this.log(`sync/push was refused: ${parsed.error.message}`);
          throw new RpcError(ErrorCode.invalidParams, parsed.error.message);
        }
        const push: PushParams = parsed.data;
        const inSnapshot = snapshot && !snapshotDone;
        const before = this.store.applyPush(push.changes, push.cursor, { snapshot: inSnapshot, complete: inSnapshot && push.snapshotComplete });
        if (inSnapshot && push.snapshotComplete) snapshotDone = true;
        this.store.changed(before.keys());
        this.onChange(before.keys());
        // The very first import is not news.
        if (!(first && inSnapshot)) {
          const news = newsFrom(this.store, before);
          if (inSnapshot || Date.now() - connectedAt < CATCH_UP_MS) {
            caughtUp.push(...news);
            clearTimeout(timer);
            timer = setTimeout(() => {
              announce(this.bus, caughtUp, caughtUp.length > 2);
              caughtUp = [];
            }, CATCH_UP_MS);
          } else announce(this.bus, news, false);
        }
        if (snapshotDone && this.connection.syncing) this.setConnection({ ...this.connection, syncing: false });
        return null;
      };
      return this.inOrder(run);
    });
    peer.onNotification.set('client/status', (raw) => {
      const s = ClientNotifications['client/status'].safeParse(raw);
      if (!s.success) return;
      // What arrives right after signing in again is catching up too.
      if (this.connection.state === 'signedOut' && s.data.state !== 'signedOut') connectedAt = Date.now();
      const back = !this.online;
      this.setConnection({ ...s.data, syncing: this.connection.syncing });
      if (back && this.online && connectedAt) this.onReady();
    });
    peer.onNotification.set('$/progress', (raw) => {
      const p = ClientNotifications['$/progress'].safeParse(raw);
      if (p.success) this.progress.get(p.data.token)?.(p.data);
      else this.log(`$/progress was ignored: ${p.error.message}`);
    });

    try {
      const info = await this.ask(peer, 'initialize', { protocolVersion: PROTOCOL_VERSION, insightVersion: VERSION });
      if (info.protocolVersion.split('.')[0] !== PROTOCOL_VERSION.split('.')[0]) {
        throw new Error(`${info.client.name} speaks version ${info.protocolVersion} of the contract, and Insight needs ${PROTOCOL_VERSION}.`);
      }
      this.store.setClientInfo(info);
      const cursor = this.store.cursor();
      const first = cursor === null && this.store.meta('epoch') === null;
      const { mode } = await this.ask(peer, 'sync/start', { cursor });
      if (mode === 'snapshot') this.store.beginSnapshot();
      else if (cursor === null) throw new Error(`${info.client.name} tried to resume without a position.`);
      connectedAt = Date.now();
      // A status that arrived during the handshake stands.
      this.setConnection({ state: 'ok', ...(this.connection.state === 'connecting' ? {} : this.connection), syncing: mode === 'snapshot' });
      this.bus.emit({ type: 'boot' });
      begin({ snapshot: mode === 'snapshot', first });
      this.onReady();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.log(`Could not connect to the client: ${message}`);
      if (this.peer === peer) {
        this.setConnection({ state: 'offline', message, syncing: false });
        peer.close();
      }
    }
  }

  /** Applies changes that came with an answer. Call it from requestChanges. */
  take(changes: Change[]) {
    const before = this.store.applyPush(changes, null, { snapshot: false, complete: false });
    this.store.changed(before.keys());
    this.onChange(before.keys());
    announce(this.bus, newsFrom(this.store, before), false);
  }

  private setConnection(next: ConnectionState) {
    if (JSON.stringify(next) === JSON.stringify(this.connection)) return;
    this.connection = next;
    this.bus.emit({ type: 'boot' });
  }

  private read<M extends HostMethod>(method: M, raw: unknown): HostResult<M> {
    const parsed = HostRequests[method].result.safeParse(raw);
    if (!parsed.success) {
      this.log(`${method} got an answer that does not match the contract: ${parsed.error.message}`);
      throw new RpcError(ErrorCode.internal, 'The client sent an answer Insight could not read.');
    }
    return parsed.data as HostResult<M>;
  }

  private async ask<M extends HostMethod>(peer: Peer, method: M, params: HostParams<M>, signal?: AbortSignal): Promise<HostResult<M>> {
    return this.read(method, await peer.request(method, params, { timeout: TIMEOUT[method], signal }));
  }

  private inOrder<T>(run: () => T | Promise<T>): Promise<T> {
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  /** For answers that carry changes. They take their place among the pushes when they arrive, so an older answer never overwrites a newer push. */
  async requestChanges<M extends HostMethod, T>(method: M, params: HostParams<M>, apply: (result: HostResult<M>) => T): Promise<T> {
    if (!this.peer || !this.online) throw new RpcError(ErrorCode.disconnected, 'The client is not connected.');
    return this.peer.request(method, params, { timeout: TIMEOUT[method], onAnswer: (raw) => this.inOrder(() => apply(this.read(method, raw))) }) as Promise<T>;
  }

  async request<M extends HostMethod>(method: M, params: HostParams<M>, signal?: AbortSignal): Promise<HostResult<M>> {
    if (!this.peer || !this.online) throw new RpcError(ErrorCode.disconnected, 'The client is not connected.');
    return this.ask(this.peer, method, params, signal);
  }

  async stop() {
    this.stopping = true;
    const child = this.child;
    if (this.peer && !this.peer.closed) {
      await this.ask(this.peer, 'shutdown', {}).catch(() => {});
      this.peer?.close();
    }
    if (!child?.pid || child.exitCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch { /* already gone */ }
    };
    const soft = setTimeout(() => kill('SIGTERM'), 500);
    const hard = setTimeout(() => kill('SIGKILL'), 1500); // With the two seconds above, sooner than the app gives up on the engine.
    await gone;
    clearTimeout(soft);
    clearTimeout(hard);
  }
}
