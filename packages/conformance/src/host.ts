import { spawn, type ChildProcess } from 'node:child_process';
import {
  ClientNotifications, ClientRequests, ErrorCode, HostRequests, Peer, PROTOCOL_VERSION, RpcError, streamTransport,
  type ClientInfo, type HostMethod, type HostParams, type HostResult, type PushParams,
} from '@insight/protocol';

export type Command = { line: string } | { file: string; args: string[] };
type Raw = { id?: string | number | null; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The first problem in a value that does not match the contract, in one line. */
export const mismatch = (e: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) => {
  const i = e.issues[0]!;
  const text = /datetime/i.test(i.message) ? 'This has to be a date with a time and a time zone, such as 2026-03-02T09:30:00Z' : i.message;
  return `${i.path.length ? `"${i.path.join('.')}": ` : ''}${text}${e.issues.length > 1 ? ` (and ${e.issues.length - 1} more)` : ''}`;
};

/** Plays Insight for one run of the client, and writes down everything that breaks a rule. */
export class TestHost {
  readonly wrong = { messages: new Set<string>(), schema: new Set<string>(), order: new Set<string>(), progress: new Set<string>() };
  readonly pushes: PushParams[] = [];
  readonly progress = new Map<string, { kind: 'status' | 'text'; text: string; at: number }[]>();
  /** When the answer to each request arrived. */
  readonly answers = new Map<string | number, { at: number; code: number | null }>();
  info: ClientInfo | null = null;
  mode: 'resume' | 'snapshot' | null = null;
  lastPush = Date.now();
  complete = false;
  lastWords = '';
  exited = false;
  onPush: (p: PushParams) => void = () => {};
  readonly peer: Peer;
  private child: ChildProcess;
  private ended: Promise<void>;
  private sentId: string | number = 0;
  private methods = new Map<string | number, string>();
  private startId: string | number | null = null;
  private storing = false;
  private patience: number;

  constructor(command: Command, env: Record<string, string>, patience: number) {
    this.patience = patience;
    const [file, args] = 'line' in command ? ['/bin/sh', ['-c', command.line]] : [command.file, command.args];
    this.child = spawn(file, args, { detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    this.child.stderr!.setEncoding('utf8').on('data', (t: string) => { this.lastWords = t.trim().split('\n').at(-1) || this.lastWords; });
    this.child.on('error', (e) => { this.lastWords = e.message; });
    this.ended = new Promise((r) => this.child.on('close', () => { this.exited = true; r(); }));

    const pipe = streamTransport(this.child.stdout!, this.child.stdin!);
    this.peer = new Peer(pipe);
    // Look at every line before it is handled, and at the id of every request.
    const receive = pipe.onMessage;
    pipe.onMessage = (text) => { if (this.inspect(text)) receive(text); };
    const send = pipe.send;
    pipe.send = (text) => { const m = JSON.parse(text) as Raw; if (m.method && m.id != null) { this.sentId = m.id; this.methods.set(m.id, m.method); } send(text); };

    this.peer.onRequest.set('sync/push', async (raw) => {
      const p = ClientRequests['sync/push'].params.safeParse(raw);
      if (!p.success) {
        this.wrong.schema.add(`sync/push: ${mismatch(p.error)}`);
        throw new RpcError(ErrorCode.invalidParams, mismatch(p.error));
      }
      this.storing = true;
      // Storing takes a moment, so a client that does not wait gives itself away.
      await sleep(this.pushes.length < 3 ? 60 : 1);
      this.storing = false;
      this.pushes.push(p.data);
      this.lastPush = Date.now();
      if (p.data.snapshotComplete) this.complete = true;
      this.onPush(p.data);
      return null;
    });
    this.peer.onNotification.set('client/status', (raw) => {
      const p = ClientNotifications['client/status'].safeParse(raw);
      if (!p.success) this.wrong.schema.add(`client/status: ${mismatch(p.error)}`);
    });
    this.peer.onNotification.set('$/progress', (raw) => {
      const p = ClientNotifications['$/progress'].safeParse(raw);
      if (!p.success) return void this.wrong.schema.add(`$/progress: ${mismatch(p.error)}`);
      const list = this.progress.get(p.data.token);
      if (list) list.push({ kind: p.data.kind, text: p.data.text, at: Date.now() }); else this.wrong.progress.add(`$/progress used the token "${p.data.token}", which Insight never gave out.`);
    });
  }

  private inspect(text: string): boolean {
    let m: Raw;
    try { m = JSON.parse(text) as Raw; } catch {
      this.wrong.messages.add(`This line on standard output is not JSON: ${text.slice(0, 80)}. Write logs to standard error.`);
      return false;
    }
    if (typeof m !== 'object' || m === null || (m as { jsonrpc?: unknown }).jsonrpc !== '2.0') {
      this.wrong.messages.add(`This is not a JSON-RPC 2.0 message, it needs "jsonrpc": "2.0": ${text.slice(0, 80)}`);
      return false;
    }
    if (m.method === undefined) {
      if (m.id == null) return true;
      if (this.answers.has(m.id)) this.wrong.messages.add(`${this.methods.get(m.id) ?? 'A request'} was answered twice.`);
      if (('result' in m) === ('error' in m)) this.wrong.messages.add(`The answer to ${this.methods.get(m.id) ?? 'a request that was never sent'} needs either "result" or "error". Write "result": null when there is nothing to say.`);
      this.answers.set(m.id, { at: Date.now(), code: m.error?.code ?? null });
      return true;
    }
    if (m.method === 'sync/push') {
      if (this.startId === null || !this.answers.has(this.startId)) this.wrong.order.add('sync/push came before the answer to sync/start.');
      if (this.storing) this.wrong.order.add('A second sync/push came before Insight had answered the first. Wait for each answer.');
    } else if (m.id != null) this.wrong.messages.add(`The client sent a request Insight does not know: ${m.method}`);
    else if (!(m.method in ClientNotifications) && !m.method.startsWith('$/')) this.wrong.messages.add(`The client sent a notification Insight does not know: ${m.method}`);
    return true;
  }

  /** Sends any request and leaves the answer as it is. */
  async raw(method: string, params: unknown, timeout = this.patience): Promise<unknown> {
    return this.peer.request(method, params, { timeout });
  }
  /** Sends a request and checks the shape of the answer. */
  async ask<M extends HostMethod>(method: M, params: HostParams<M>, timeout?: number): Promise<HostResult<M>> {
    const parsed = HostRequests[method].result.safeParse(await this.raw(method, params, timeout));
    if (!parsed.success) {
      const text = `The answer to ${method} does not match the schema. ${mismatch(parsed.error)}`;
      this.wrong.schema.add(text);
      throw new Error(text);
    }
    return parsed.data as HostResult<M>;
  }

  async initialize() {
    // A later version of Insight may send more fields.
    this.info = await this.ask('initialize', { protocolVersion: PROTOCOL_VERSION, insightVersion: '0.1.0', newerField: true } as HostParams<'initialize'>);
    return this.info;
  }
  async startSync(cursor: string | null) {
    const answer = this.ask('sync/start', { cursor });
    this.startId = this.sentId;
    this.mode = (await answer).mode;
    this.lastPush = Date.now();
    return this.mode;
  }
  /** Waits for the end of the snapshot, for as long as pushes keep coming. */
  async snapshot() {
    while (!this.complete && !this.exited && Date.now() - this.lastPush < this.patience) await sleep(20);
    return this.complete;
  }

  /** Sends a request, takes it back after `after` ms, and says what the client did. */
  async cancel<M extends HostMethod>(method: M, params: HostParams<M>, token: string | null, after: number): Promise<{ late: boolean; problem: string | null }> {
    const control = new AbortController();
    void this.peer.request(method, params, { signal: control.signal }).catch(() => {});
    const id = this.sentId;
    if (after) await sleep(after);
    if (this.answers.has(id)) return { late: true, problem: null };
    control.abort();
    const at = Date.now();
    while (!this.answers.has(id) && Date.now() - at < 2000 && !this.exited) await sleep(10);
    const answer = this.answers.get(id);
    if (!answer) return { late: false, problem: `${method} was cancelled, and the client did not answer it within 2 seconds. Answer a cancelled request with error ${ErrorCode.cancelled}.` };
    const took = answer.at - at;
    // An answer that was already on its way is fine.
    if (answer.code === null && took > 250) return { late: false, problem: `${method} was cancelled, but the client carried on and answered it ${took} ms later. Stop the work and answer with error ${ErrorCode.cancelled}.` };
    if (answer.code !== null && answer.code !== ErrorCode.cancelled) return { late: false, problem: `${method} was cancelled and got error ${answer.code}. It has to be ${ErrorCode.cancelled}.` };
    await sleep(300);
    if (token && this.progress.get(token)!.some((p) => p.at > answer.at + 20)) return { late: false, problem: `${method} was cancelled and answered, but $/progress kept coming.` };
    return { late: answer.code === null, problem: null };
  }

  /** Asks for an answer that may stream. It may take any time, as long as the client says something now and then. */
  async stream<M extends HostMethod>(method: M, params: HostParams<M>, token: string, silence: number): Promise<HostResult<M>> {
    const from = Date.now();
    let timer: ReturnType<typeof setInterval>;
    const quiet = new Promise<never>((_, no) => {
      timer = setInterval(() => {
        if (Date.now() - (this.progress.get(token)!.at(-1)?.at ?? from) > silence) no(new Error(`${method} said nothing for ${Math.round(silence / 1000)} seconds. Send a status with $/progress every few seconds while you work.`));
      }, 100);
    });
    try { return await Promise.race([this.ask(method, params, 24 * 3600_000), quiet]); } finally { clearInterval(timer!); }
  }

  /** How an answer streamed. Its pieces, put together, have to be the text of the result. */
  streamed(token: string, whole: string): string {
    const all = this.progress.get(token)!, pieces = all.filter((p) => p.kind === 'text').map((p) => p.text);
    const thought = all.some((p) => p.kind === 'status') ? ', and says when it is thinking' : '';
    if (!pieces.length) return `Does not stream. The answer appears all at once${thought}.`;
    const text = pieces.join('');
    if (pieces.length > 1 && pieces.every((p, i) => i === 0 || p.startsWith(pieces[i - 1]!)) && pieces.at(-1)!.trim() === whole.trim()) throw new Error('Every $/progress has the whole answer so far. Send only the new words.');
    if (text.trim() !== whole.trim()) {
      const at = [...text].findIndex((c, i) => c !== whole[i]);
      throw new Error(`The pieces from $/progress do not add up to the answer. They differ at character ${(at < 0 ? text.length : at) + 1}: "${text.slice(Math.max(0, at - 10), at + 20)}". Send a status with "kind": "status".`);
    }
    return `Streams in ${pieces.length} pieces${thought}`;
  }

  token(name: string) { this.progress.set(name, []); return name; }

  /** Asks the client to stop. Returns what went wrong, if anything. */
  async shutdown(): Promise<string | null> {
    if (this.exited) return `The client had already stopped. ${this.lastWords}`;
    let problem: string | null = null;
    try { await this.ask('shutdown', {}, 2000); } catch (e) { problem = `shutdown: ${words(e)}`; }
    this.peer.close();
    if (!(await Promise.race([this.ended.then(() => true), sleep(2000).then(() => false)]))) problem ??= 'The client was still running 2 seconds after shutdown and the end of its input.';
    await this.kill();
    return problem;
  }
  async kill() {
    if (!this.exited) try { process.kill(-this.child.pid!, 'SIGKILL'); } catch { /* Already gone. */ }
    await Promise.race([this.ended, sleep(2000)]);
  }
}
