import type { Transport } from './transport.ts';

export const ErrorCode = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  cancelled: -32800,
  /** The other side went away before answering. */
  disconnected: -32001,
  timeout: -32002,
} as const;

export class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

type Id = string | number;
type Message = { jsonrpc: '2.0'; id?: Id | null; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };
export type Handler = (params: unknown, signal: AbortSignal) => unknown;

/** JSON-RPC 2.0 over any transport, with LSP-style cancellation. Both sides use it. */
export class Peer {
  onRequest = new Map<string, Handler>();
  onNotification = new Map<string, (params: unknown) => void>();
  onClose: () => void = () => {};
  closed = false;
  private next = 1;
  private pending = new Map<Id, { resolve(v: unknown): void; reject(e: Error): void }>();
  private running = new Map<Id, AbortController>();
  private transport: Transport;

  constructor(transport: Transport) {
    this.transport = transport;
    transport.onMessage = (text) => this.receive(text);
    transport.onClose = () => this.dispose();
  }

  request(method: string, params: unknown, options: { signal?: AbortSignal; timeout?: number; /** Runs the moment the answer arrives, before any later message is looked at. */ onAnswer?: (result: unknown) => unknown } = {}): Promise<unknown> {
    if (this.closed) return Promise.reject(new RpcError(ErrorCode.disconnected, 'Not connected'));
    if (options.signal?.aborted) return Promise.reject(new RpcError(ErrorCode.cancelled, 'Cancelled'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = (error: RpcError) => {
        if (!this.pending.has(id)) return;
        this.notify('$/cancelRequest', { id });
        settle(() => reject(error));
      };
      const abort = () => stop(new RpcError(ErrorCode.cancelled, 'Cancelled'));
      const settle = (then: () => void) => {
        this.pending.delete(id);
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', abort);
        then();
      };
      this.pending.set(id, { resolve: (v) => settle(() => { try { resolve(options.onAnswer ? options.onAnswer(v) : v); } catch (e) { reject(e as Error); } }), reject: (e) => settle(() => reject(e)) });
      options.signal?.addEventListener('abort', abort);
      if (options.timeout) timer = setTimeout(() => stop(new RpcError(ErrorCode.timeout, `${method} took too long`)), options.timeout);
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    if (!this.closed) this.send({ jsonrpc: '2.0', method, params });
  }

  close() {
    this.transport.close();
    this.dispose();
  }

  private send(message: Message) {
    this.transport.send(JSON.stringify(message));
  }

  private dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const p of [...this.pending.values()]) p.reject(new RpcError(ErrorCode.disconnected, 'Disconnected'));
    for (const c of this.running.values()) c.abort();
    this.onClose();
  }

  private receive(text: string) {
    let m: Message;
    try {
      m = JSON.parse(text) as Message;
    } catch {
      this.send({ jsonrpc: '2.0', id: null, error: { code: ErrorCode.parse, message: 'Not valid JSON' } });
      return;
    }
    if (typeof m !== 'object' || m === null) return;
    if (m.method !== undefined) {
      if (m.id === undefined || m.id === null) this.handleNotification(m.method, m.params);
      else void this.handleRequest(m.id, m.method, m.params);
    } else if (m.id !== undefined && m.id !== null) {
      const waiting = this.pending.get(m.id);
      if (!waiting) return;
      if (m.error) waiting.reject(new RpcError(m.error.code, m.error.message));
      else waiting.resolve(m.result);
    }
  }

  private handleNotification(method: string, params: unknown) {
    if (method === '$/cancelRequest') {
      this.running.get((params as { id: Id }).id)?.abort();
      return;
    }
    this.onNotification.get(method)?.(params);
  }

  private async handleRequest(id: Id, method: string, params: unknown) {
    const handler = this.onRequest.get(method);
    if (!handler) {
      this.send({ jsonrpc: '2.0', id, error: { code: ErrorCode.methodNotFound, message: `Unknown method ${method}` } });
      return;
    }
    const control = new AbortController();
    this.running.set(id, control);
    let reply: Message;
    try {
      const result = await handler(params, control.signal);
      reply = { jsonrpc: '2.0', id, result: result ?? null };
    } catch (e) {
      const code = control.signal.aborted ? ErrorCode.cancelled : e instanceof RpcError ? e.code : ErrorCode.internal;
      reply = { jsonrpc: '2.0', id, error: { code, message: e instanceof Error ? e.message : String(e) } };
    }
    this.running.delete(id);
    if (!this.closed) this.send(reply);
  }
}
