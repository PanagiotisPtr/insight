import { randomUUID } from 'node:crypto';
import type { LiveEvent, Notice } from './api-types.ts';

/** Sends live events to the window. Repeated "refetch" events are joined into one. */
export class Bus {
  private listeners = new Set<(events: LiveEvent[]) => void>();
  private waiting = new Map<string, LiveEvent>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  listen(listener: (events: LiveEvent[]) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  emit(event: LiveEvent) {
    const key = event.type === 'pull' ? `pull ${event.id} ${event.what}` : event.type === 'chat' ? `chat ${event.messageId}` : event.type === 'notice' ? randomUUID() : event.type;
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
