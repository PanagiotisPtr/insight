import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number };
    s.close(() => resolve(port));
  });
});

/** Runs Meilisearch as a child process and restarts it if it stops. */
export class Meili {
  ready = false;
  onReady: () => void = () => {};
  private child: ChildProcess | null = null;
  private url = '';
  private key = randomBytes(24).toString('hex');
  private stopping = false;
  private binary: string;
  private dir: string;
  private log: (line: string) => void;

  constructor(binary: string, dir: string, log: (line: string) => void) {
    this.binary = binary;
    this.dir = dir;
    this.log = log;
  }

  async start() {
    const port = await freePort();
    this.url = `http://127.0.0.1:${port}`;
    await mkdir(this.dir, { recursive: true });
    // If Insight itself is killed, the pipe closes and Meilisearch stops too. It would otherwise keep the index locked.
    const child = spawn('/bin/sh', ['-c', 'exec 3<&0; "$0" "$@" & p=$!; (cat <&3 >/dev/null; kill $p 2>/dev/null) & exec 3<&-; wait $p', this.binary,
      '--db-path', join(this.dir, 'data'), '--dump-dir', join(this.dir, 'dumps'), '--snapshot-dir', join(this.dir, 'snapshots'),
      '--http-addr', `127.0.0.1:${port}`, '--env', 'production', '--no-analytics', '--log-level', 'ERROR',
    ], { stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, MEILI_MASTER_KEY: this.key } });
    this.child = child;
    child.stderr!.setEncoding('utf8').on('data', (t: string) => this.log(t.trim()));
    child.on('error', (e) => this.log(e.message));
    child.on('exit', () => {
      this.ready = false;
      this.child = null;
      if (!this.stopping) setTimeout(() => void this.start(), 1000);
    });
    for (let i = 0; i < 600 && this.child === child; i++) {
      const ok = await fetch(`${this.url}/health`).then((r) => r.ok, () => false);
      if (ok) {
        this.ready = true;
        this.onReady();
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async call<T>(method: string, path: string, body?: unknown, timeout = 30_000): Promise<T> {
    const res = await fetch(this.url + path, {
      method, headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeout),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await res.json() as T & { message?: string };
    if (!res.ok) throw new Error(json.message ?? `Meilisearch answered ${res.status}`);
    return json;
  }

  /** Starts a write and waits until it is searchable. */
  async write(method: string, path: string, body?: unknown) {
    const { taskUid } = await this.call<{ taskUid: number }>(method, path, body);
    for (let wait = 5; ; wait = Math.min(wait * 1.5, 100)) {
      const task = await this.call<{ status: string; error?: { message: string; code: string } }>('GET', `/tasks/${taskUid}`);
      if (task.status === 'succeeded') return;
      if (task.status === 'failed' || task.status === 'canceled') throw Object.assign(new Error(task.error?.message ?? 'Meilisearch could not save'), { code: task.error?.code });
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  async stop() {
    this.stopping = true;
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    const hard = setTimeout(() => child.kill('SIGKILL'), 3000);
    await gone;
    clearTimeout(hard);
  }
}
