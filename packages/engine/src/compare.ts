import type { FileChange } from '@insight/protocol';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';

/** Fetches what changed between two revisions, and keeps it. */
export class Comparisons {
  private active = new Map<string, Promise<void>>();
  private retryAt = new Map<string, number>();
  private store: Store;
  private host: Host;
  private log: (line: string) => void;

  constructor(store: Store, host: Host, log: (line: string) => void = () => {}) {
    this.store = store;
    this.host = host;
    this.log = log;
  }

  /** Loads what is new since the reviewer's last review ahead of time, two at once. */
  wake() {
    while (this.host.online && this.host.capabilities.compareRevisions && this.active.size < 2) {
      const now = Date.now();
      const next = this.store.nextWithoutComparison(new Set([...this.active.keys(), ...[...this.retryAt].filter(([, at]) => at > now).map(([k]) => k)]));
      if (!next) return;
      void this.load(next.id, next.base, next.revision).catch(() => {});
    }
  }

  /** From the database when it is there, or else from the client. */
  async get(id: string, base: string, revision: string) {
    const have = this.store.comparison(id, base, revision);
    if (have) return have;
    await this.load(id, base, revision);
    return this.store.comparison(id, base, revision);
  }

  private load(id: string, base: string, revision: string): Promise<void> {
    const key = `${id} ${base} ${revision}`;
    const running = this.active.get(key);
    if (running) return running;
    const work = this.fetch(id, base, revision).then(() => { this.retryAt.delete(key); }, (e: Error) => {
      this.log(`Could not compare ${base} with ${revision} of ${id}: ${e.message}`);
      this.retryAt.set(key, Date.now() + 60_000);
      setTimeout(() => this.wake(), 60_100).unref();
      throw e;
    }).finally(() => {
      this.active.delete(key);
      setImmediate(() => this.wake());
    });
    this.active.set(key, work);
    return work;
  }

  private async fetch(id: string, base: string, revision: string) {
    const files: FileChange[] = [];
    let page: string | null = null;
    do {
      const r: { files: FileChange[]; nextPage: string | null } = await this.host.request('revision/files', { pullRequest: id, revision, base, page });
      files.push(...r.files);
      page = r.nextPage;
    } while (page !== null);
    if (!this.store.setComparison(id, base, revision, files)) throw new Error('One of these revisions is not part of the pull request any more.');
  }
}

/** AI summaries of what changed between two revisions. They stay until the pull request goes. */
export class Summaries {
  private running = new Map<string, { control: AbortController; markdown: string }>();
  private store: Store;
  private host: Host;
  private bus: Bus;

  constructor(store: Store, host: Host, bus: Bus) {
    this.store = store;
    this.host = host;
    this.bus = bus;
  }

  /** With the text that has arrived but is not in the database yet. */
  get(id: string, base: string, revision: string) {
    const live = this.running.get(`${id} ${base} ${revision}`);
    return live ? { state: 'streaming' as const, markdown: live.markdown } : this.store.summary(id, base, revision);
  }

  stop(id: string, base: string, revision: string) { this.running.get(`${id} ${base} ${revision}`)?.control.abort(); }

  async write(id: string, base: string, revision: string) {
    const key = `${id} ${base} ${revision}`;
    if (this.running.has(key)) return;
    const live = { control: new AbortController(), markdown: '' };
    this.running.set(key, live);
    const token = `summary ${key}`;
    const tell = () => this.bus.emit({ type: 'summary', pullId: id, base, revision, summary: this.get(id, base, revision)! });
    this.store.setSummary(id, base, revision, { state: 'streaming', markdown: '' });
    tell();
    this.host.progress.set(token, (text) => { live.markdown += text; tell(); });
    let state: 'done' | 'stopped' | 'failed' = 'done';
    try {
      live.markdown = (await this.host.request('revisions/summarize', { pullRequest: id, from: base, to: revision, progressToken: token }, live.control.signal)).markdown;
    } catch {
      state = live.control.signal.aborted ? 'stopped' : 'failed';
    } finally {
      this.host.progress.delete(token);
      this.running.delete(key);
      this.store.setSummary(id, base, revision, { state, markdown: live.markdown });
      if (this.store.pull(id)) tell();
    }
  }
}
