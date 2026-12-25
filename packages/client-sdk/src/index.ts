import {
  ClientNotifications, ClientRequests, ErrorCode, HostRequests, Peer, RpcError, streamTransport,
  type ClientStatus, type HostMethod, type HostParams, type HostResultInput, type PushInput, type Transport,
} from '@insight/protocol';

export * from '@insight/protocol';

type Optional = 'file/content' | 'ai/send' | 'walkthrough/generate' | 'hover/get' | 'revisions/summarize' | 'pullRequest/refresh';
type Handlers = {
  [M in Exclude<HostMethod, 'shutdown' | 'sync/start' | Optional>]:
    (params: HostParams<M>, signal: AbortSignal) => HostResultInput<M> | Promise<HostResultInput<M>>;
} & {
  [M in Optional]?: (params: HostParams<M>, signal: AbortSignal) => HostResultInput<M> | Promise<HostResultInput<M>>;
} & {
  /** Say how you will catch up, then call `session.push` from `started`. */
  'sync/start': (params: HostParams<'sync/start'>) => HostResultInput<'sync/start'> | Promise<HostResultInput<'sync/start'>>;
  /** Runs after Insight has your answer to sync/start. */
  started: (session: Session, cursor: string | null) => void | Promise<void>;
  /** Insight is closing. Save what you need. */
  shutdown?: () => void | Promise<void>;
};

export interface Session {
  /** Resolves once Insight has stored the changes. Wait for it before sending more. */
  push(params: PushInput): Promise<void>;
  /** Says what you are doing before or between pieces of an answer. Without a status, Insight shows "Thinking". */
  think(token: string, status?: string): void;
  /** Sends the next piece of an answer, without what you sent before. */
  write(token: string, text: string): void;
  status(status: ClientStatus): void;
  readonly closed: boolean;
}

/** Runs a client over any transport. Checks every message in both directions. */
export function serve(transport: Transport, handlers: Handlers, onClose: () => void = () => {}): Session {
  const peer = new Peer(transport);
  const session: Session = {
    push: async (params) => { await peer.request('sync/push', ClientRequests['sync/push'].params.parse(params)); },
    think: (token, status = '') => peer.notify('$/progress', ClientNotifications['$/progress'].parse({ token, kind: 'status', text: status })),
    write: (token, text) => peer.notify('$/progress', ClientNotifications['$/progress'].parse({ token, kind: 'text', text })),
    status: (status) => peer.notify('client/status', ClientNotifications['client/status'].parse(status)),
    get closed() { return peer.closed; },
  };
  peer.onClose = onClose;
  for (const method of Object.keys(HostRequests) as HostMethod[]) {
    const handler = handlers[method] as ((params: unknown, signal: AbortSignal) => unknown) | undefined;
    if (!handler && method !== 'shutdown') continue;
    peer.onRequest.set(method, async (raw, signal) => {
      const params = HostRequests[method].params.safeParse(raw);
      if (!params.success) throw new RpcError(ErrorCode.invalidParams, params.error.message);
      const result = HostRequests[method].result.parse((await handler?.(params.data, signal)) ?? null);
      if (method === 'sync/start') setImmediate(() => void handlers.started(session, (params.data as HostParams<'sync/start'>).cursor));
      return result;
    });
  }
  return session;
}

/** Connects over standard input and output. Write logs to standard error, never to standard output. */
export function run(handlers: Handlers): Session {
  return serve(streamTransport(process.stdin, process.stdout), handlers, () => process.exit(0));
}
