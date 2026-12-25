import { randomUUID } from 'node:crypto';
import type { LiveEvent, Notice } from './api-types.ts';

/** Sends live events to the window. Events that say the same are joined into one, and so are the pieces of an answer. */
export class Bus {
  private listeners = new Set<(events: LiveEvent[]) => void>();
  private waiting = new Map<string, LiveEvent>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  listen(listener: (events: LiveEvent[]) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  emit(event: LiveEvent) {
    const key = event.type === 'pull' ? `pull ${event.id} ${event.what}` : event.type === 'answer' ? `answer ${event.live.key}` : event.type === 'summary' ? `summary ${event.pullId} ${event.base} ${event.revision}` : event.type === 'notice' ? randomUUID() : event.type;
    const last = this.waiting.get(key);
    // Pieces that follow each other become one. After a new try they do not.
    if (event.type === 'answer' && last?.type === 'answer' && last.from + last.add.length === event.from) event = { ...event, from: last.from, add: last.add + event.add };
    this.waiting.set(key, event);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const events = [...this.waiting.values()];
      this.waiting.clear();
      for (const l of this.listeners) l(events);
    }, 25);
  }

  notice(notice: Omit<Notice, 'id'>) {
    this.emit({ type: 'notice', notice: { id: randomUUID(), ...notice } });
  }
}
