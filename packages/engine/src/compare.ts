import type { FileChange } from '@insight/protocol';
import type { Summary } from './api-types.ts';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';
import type { Streams } from './streams.ts';

/** Fetches what changed between two revisions, and the whole change of an earlier one, and keeps it. */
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

  /** From the database when it is there, or else from the client. An empty "base" asks for the whole change of that revision. */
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
      this.log(`Could not ${base ? `compare ${base} with` : 'load'} ${revision} of ${id}: ${e.message}`);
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
      const r: { files: FileChange[]; nextPage: string | null } = await this.host.request('revision/files', { pullRequest: id, revision, ...(base ? { base } : {}), page });
      files.push(...r.files);
      page = r.nextPage;
    } while (page !== null);
    if (!this.store.setComparison(id, base, revision, files)) throw new Error('One of these revisions is not part of the pull request any more.');
  }
}

const summaryKey = (id: string, base: string, revision: string) => `summary ${id} ${base} ${revision}`;

/** AI summaries of what changed between two revisions. They stay until the pull request goes. */
export class Summaries {
  private store: Store;
  private streams: Streams;
  private bus: Bus;

  constructor(store: Store, streams: Streams, bus: Bus) {
    this.store = store;
    this.streams = streams;
    this.bus = bus;
  }

  /** With the text that has arrived but is not in the database yet. */
  get(id: string, base: string, revision: string): Summary | null {
    const now = this.streams.get(summaryKey(id, base, revision));
    return now ? { state: 'streaming', markdown: now.text, live: now.live } : this.store.summary(id, base, revision);
  }

  stop(id: string, base: string, revision: string) { this.streams.stop(summaryKey(id, base, revision)); }

  async write(id: string, base: string, revision: string) {
    const key = summaryKey(id, base, revision);
    if (this.streams.get(key)) return;
    const tell = () => this.bus.emit({ type: 'summary', pullId: id, base, revision, summary: this.get(id, base, revision)! });
    const save = (markdown: string) => this.store.setSummary(id, base, revision, { state: 'streaming', markdown });
    save('');
    const running = this.streams.run({
      key, pullId: id, method: 'revisions/summarize', params: { pullRequest: id, from: base, to: revision }, textOf: (r) => r.markdown, save,
    });
    tell();
    const { state, text } = await running;
    this.store.setSummary(id, base, revision, { state, markdown: text });
    if (this.store.pull(id)) tell();
  }
}
