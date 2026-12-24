// The engine runs in a process of its own, so syncing and searching never slow the window down.
import { createEngine, UserError, type Engine } from '@insight/engine/engine';
import type { FromEngine, FromEngineCall, ToEngine, ToEngineCall } from './bridge.ts';

type Port = Electron.MessagePortMain;
const parent = process.parentPort;
const tell = (m: FromEngine) => parent.postMessage(m);
let engine: Engine | null = null;
const ports = new Set<Port>();

function serve(port: Port) {
  const running = new Map<number, AbortController>();
  const send = (m: FromEngineCall) => port.postMessage(m);
  ports.add(port);
  port.on('message', ({ data }) => {
    const m = data as ToEngineCall;
    if ('cancel' in m) return running.get(m.cancel)?.abort();
    const control = new AbortController();
    running.set(m.id, control);
    engine!.call(m.name, m.input, control.signal).then(
      (result) => send({ id: m.id, result }),
      (e: Error) => {
        const expected = e instanceof UserError || control.signal.aborted;
        if (!expected) console.error(`${m.name}: ${e.stack ?? e}`);
        send({ id: m.id, error: e.message, expected });
      },
    ).finally(() => running.delete(m.id));
  });
  port.on('close', () => {
    ports.delete(port);
    for (const c of running.values()) c.abort();
  });
  port.start();
}

parent.on('message', async ({ data, ports: [port] }) => {
  const m = data as ToEngine;
  if (m.type === 'start') {
    try {
      engine = createEngine({ dbFile: m.start.dbFile, search: m.start.search, views: m.start.views, log: (l) => console.error(l) });
    } catch (e) {
      tell({ type: 'failed', message: e instanceof Error ? e.message : String(e) });
      return;
    }
    let unread = -1;
    const count = () => {
      const n = engine!.store.unread();
      if (n !== unread) tell({ type: 'unread', count: (unread = n) });
    };
    engine.bus.listen((events) => {
      for (const p of ports) p.postMessage({ events } satisfies FromEngineCall);
      if (events.some((e) => e.type === 'inbox')) count();
      for (const e of events) if (e.type === 'notice') tell({ type: 'notice', title: e.notice.title, text: e.notice.text, ...(e.notice.pullId ? { pullId: e.notice.pullId } : {}) });
    });
    count();
    engine.host.launch(m.start.client, m.start.env);
  } else if (m.type === 'port') serve(port!);
  else {
    await engine?.close();
    process.exit(0);
  }
});
