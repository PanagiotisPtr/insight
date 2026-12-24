import { connect, type Socket } from 'node:net';
import type { ControlState } from './main.ts';

/** Talks to the demo client's control socket. Demo Controls and the tests use it. */
export class Control {
  onState: (state: ControlState | null) => void = () => {};
  private path: string;
  private socket: Socket | null = null;
  private next = 1;
  private waiting = new Map<number, { resolve(s: ControlState): void; reject(e: Error): void }>();
  private closed = false;

  constructor(path: string) {
    this.path = path;
    this.open();
  }

  private open() {
    if (this.closed) return;
    const socket = connect(this.path);
    let rest = '';
    socket.setEncoding('utf8').on('connect', () => { this.socket = socket; }).on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        const m = JSON.parse(line) as { id?: number; error?: string; state: ControlState };
        this.onState(m.state);
        const waiter = m.id === undefined ? undefined : this.waiting.get(m.id);
        if (!waiter) continue;
        this.waiting.delete(m.id!);
        if (m.error) waiter.reject(new Error(m.error));
        else waiter.resolve(m.state);
      }
    }).on('error', () => {}).on('close', () => {
      if (this.socket === socket) {
        this.socket = null;
        this.onState(null);
      }
      for (const w of this.waiting.values()) w.reject(new Error('The demo client stopped.'));
      this.waiting.clear();
      // The client may be restarting.
      if (!this.closed) setTimeout(() => this.open(), 150);
    });
  }

  get connected() { return this.socket !== null; }

  do(action: string, value?: string): Promise<ControlState> {
    if (!this.socket) return Promise.reject(new Error('The demo client is not running.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket!.write(JSON.stringify({ id, action, value }) + '\n');
    });
  }

  close() {
    this.closed = true;
    this.socket?.destroy();
  }
}
