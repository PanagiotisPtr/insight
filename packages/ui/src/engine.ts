import type { ActionInput, ActionName, ActionResult, LiveEvent } from '@insight/engine';
import type { Bridge, FromEngineCall, ToEngineCall } from '@insight/mac/bridge';

declare global { interface Window { insight: Bridge } }
export const mac = window.insight;

/** The engine said no in words meant for the person. */
export class EngineError extends Error {
  expected: boolean;
  constructor(message: string, expected: boolean) { super(message); this.expected = expected; }
}

type Waiting = { resolve(value: unknown): void; reject(error: Error): void };
let port: MessagePort | null = null;
let next = 1;
let unsent: ToEngineCall[] = [];
const waiting = new Map<number, Waiting>();
const listeners = new Set<(events: LiveEvent[]) => void>();
const fresh = new Set<() => void>();

const send = (m: ToEngineCall) => { if (port) port.postMessage(m); else unsent.push(m); };

window.addEventListener('message', (e) => {
  if (e.source !== window || e.data !== 'insight-port') return;
  port = e.ports[0]!;
  port.onmessage = ({ data }: MessageEvent<FromEngineCall>) => {
    if ('events' in data) { for (const l of listeners) l(data.events as LiveEvent[]); return; }
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (!w) return;
    if ('error' in data) w.reject(new EngineError(data.error, data.expected)); else w.resolve(data.result);
  };
  for (const m of unsent) port.postMessage(m);
  unsent = [];
  for (const f of fresh) f();
});
mac.onReconnect(() => {
  port?.close();
  port = null;
  unsent = [];
  for (const w of waiting.values()) w.reject(new EngineError('Insight had to restart its engine. Try again.', false));
  waiting.clear();
  mac.connect();
});
mac.connect();

type Args<N extends ActionName> = undefined extends ActionInput<N> ? [] : [input: ActionInput<N>, signal?: AbortSignal];
/** Runs one action in the engine. */
export function call<N extends ActionName>(name: N, ...[input, signal]: Args<N>): Promise<ActionResult<N>> {
  const id = next++;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    signal?.addEventListener('abort', () => {
      if (!waiting.delete(id)) return;
      send({ cancel: id });
      reject(signal.reason as Error);
    });
    send({ id, name, input });
  });
}

export function onEvents(listener: (events: LiveEvent[]) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
/** The line to the engine is new, so anything may have changed. */
export function onFresh(listener: () => void) { fresh.add(listener); return () => { fresh.delete(listener); }; }
