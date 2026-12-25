import type { Fresh } from './api-types.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';

/** Asked again sooner than this, the last answer is new enough. */
const EVERY_MS = 5000;

/** Asks the client for the newest state of a pull request, because the reviewer opened it. */
export class Refresher {
  private running = new Set<string>();
  private asked = new Map<string, number>();
  private failed = new Map<string, string>();
  private store: Store;
  private host: Host;

  constructor(store: Store, host: Host) {
    this.store = store;
    this.host = host;
  }

  state(id: string): Fresh {
    const at = this.store.checkedAt(id);
    if (this.running.has(id)) return { state: 'checking', at };
    const message = this.failed.get(id);
    return message === undefined ? { state: 'ok', at } : { state: 'failed', at, message };
  }

  async run(id: string, again = false) {
    // During a first sync everything is on its way already.
    if (!this.host.online || this.host.connection.syncing || !this.host.capabilities.refresh || this.running.has(id)) return;
    if (!again && Date.now() - (this.asked.get(id) ?? 0) < EVERY_MS) return;
    this.asked.set(id, Date.now());
    this.running.add(id);
    this.store.changed([id]);
    try {
      await this.host.requestChanges('pullRequest/refresh', { pullRequest: id }, ({ changes }) => {
        this.host.take(changes);
        this.store.setChecked(id);
      });
      this.failed.delete(id);
    } catch (e) {
      this.failed.set(id, e instanceof Error ? e.message : String(e));
    } finally {
      this.running.delete(id);
      this.store.changed([id]);
    }
  }

  /** What failed on an earlier connection says nothing about this one. */
  forget() { this.failed.clear(); this.asked.clear(); }
}
