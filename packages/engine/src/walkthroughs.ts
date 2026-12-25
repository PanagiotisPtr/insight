import type { Bus } from './bus.ts';
import type { Store } from './store.ts';
import type { Streams } from './streams.ts';

const keyOf = (id: string) => `walkthrough ${id}`;

/** Asks the client for walkthroughs. One that did not finish never replaces one that did. */
export class Walkthroughs {
  private store: Store;
  private streams: Streams;
  private bus: Bus;

  constructor(store: Store, streams: Streams, bus: Bus) {
    this.store = store;
    this.streams = streams;
    this.bus = bus;
  }

  /** The one being written, or the last one that did not finish. */
  attempt(id: string) {
    const now = this.streams.get(keyOf(id));
    return now ? { state: 'streaming' as const, markdown: now.text, live: now.live } : this.store.attempt(id);
  }

  stop(id: string) { this.streams.stop(keyOf(id)); }

  async write(id: string) {
    const pull = this.store.pull(id);
    if (!pull || this.store.generating.has(id)) return;
    this.store.generating.add(id);
    this.store.setAttempt(id, { state: 'streaming', markdown: '' });
    const running = this.streams.run({
      key: keyOf(id), pullId: id, method: 'walkthrough/generate', params: { pullRequest: id, revision: pull.revision }, textOf: (r) => r.markdown,
      save: (markdown) => this.store.setAttempt(id, { state: 'streaming', markdown }),
    });
    this.store.changed([id]);
    const { state, text, error } = await running;
    this.store.generating.delete(id);
    if (state === 'done') {
      this.store.setWalkthrough(id, pull.revision, text);
      this.bus.notice({ tone: 'good', title: 'Walkthrough ready', text: pull.title, pullId: id });
    } else {
      this.store.setAttempt(id, { state, markdown: text });
      if (state === 'failed') this.bus.notice({ tone: 'bad', title: 'No walkthrough', text: `${pull.title}: ${error}`, pullId: id });
    }
    this.store.changed([id]);
  }

  /** Back to the finished one. */
  drop(id: string) {
    if (this.store.generating.has(id)) return;
    this.store.setAttempt(id, null);
    this.store.changed([id]);
  }
}
