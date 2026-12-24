import type { FileChange } from '@insight/protocol';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';

/** Fetches the patches of every pull request in the background, a few at a time. */
export class FileLoader {
  onLoaded: () => void = () => {};
  private active = new Map<string, Promise<void>>();
  private retryAt = new Map<string, number>();
  /** Why the last try failed, in the client's own words. */
  readonly why = new Map<string, string>();
  private store: Store;
  private host: Host;
  private bus: Bus;
  private log: (line: string) => void;

  constructor(store: Store, host: Host, bus: Bus, log: (line: string) => void = () => {}) {
    this.store = store;
    this.host = host;
    this.bus = bus;
    this.log = log;
  }

  /** Call whenever something may be missing. */
  wake() {
    while (this.host.online && this.active.size < 4) {
      const now = Date.now();
      const skip = new Set([...this.active.keys(), ...[...this.retryAt].filter(([, at]) => at > now).map(([id]) => id)]);
      const next = this.store.nextWithoutFiles(skip);
      if (!next) return;
      void this.load(next.id);
    }
  }

  /** Loads one pull request now, because someone opened it. */
  async ensure(id: string) {
    while (this.host.online && this.store.needsFiles(id) !== null) {
      const running = this.active.get(id);
      await (running ?? this.load(id));
      if (!running && this.retryAt.has(id)) return;
    }
  }

  private load(id: string): Promise<void> {
    const work = this.fetch(id).finally(() => {
      this.active.delete(id);
      // Let other work run between pull requests.
      setImmediate(() => this.wake());
    });
    this.active.set(id, work);
    return work;
  }

  private async fetch(id: string) {
    const revision = this.store.needsFiles(id);
    if (revision === null) return;
    try {
      const files: FileChange[] = [];
      let page: string | null = null;
      do {
        const r: { files: FileChange[]; nextPage: string | null } = await this.host.request('revision/files', { pullRequest: id, revision, page });
        files.push(...r.files);
        page = r.nextPage;
      } while (page !== null);
      this.retryAt.delete(id);
      this.why.delete(id);
      if (this.store.setFiles(id, revision, files)) {
        this.bus.emit({ type: 'pull', id, what: 'files' });
        this.onLoaded();
      }
    } catch (e) {
      this.log(`Could not load the files of ${id}: ${e instanceof Error ? e.message : e}`);
      this.retryAt.set(id, Date.now() + 15_000);
      this.why.set(id, e instanceof Error ? e.message : String(e));
      setTimeout(() => this.wake(), 15_100).unref();
    }
  }
}
