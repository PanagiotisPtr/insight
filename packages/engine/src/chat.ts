import { randomUUID } from 'node:crypto';
import type { HostParams } from '@insight/protocol';
import type { ChatMessage } from './api-types.ts';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';

type Context = HostParams<'ai/send'>['context'];
export const MAIN_CONVERSATION = 'main';

/** Keeps every AI conversation. The client only answers. */
export class Chat {
  private running = new Map<string, { control: AbortController; message: ChatMessage }>();
  private store: Store;
  private host: Host;
  private bus: Bus;

  constructor(store: Store, host: Host, bus: Bus) {
    this.store = store;
    this.host = host;
    this.bus = bus;
  }

  /** Text that has arrived but is not in the database yet. */
  live(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => this.running.get(m.id)?.message ?? m);
  }

  send(pullId: string, conversation: string, text: string, context: Omit<Context, 'pullRequest' | 'revision'>) {
    const at = Date.now();
    this.store.saveMessage(pullId, { id: randomUUID(), conversation, role: 'user', text, references: [], state: 'done', createdAt: at });
    const answer: ChatMessage = { id: randomUUID(), conversation, role: 'assistant', text: '', references: [], state: 'streaming', createdAt: at + 1 };
    void this.answer(pullId, answer, context);
  }

  retry(pullId: string, messageId: string, context: Omit<Context, 'pullRequest' | 'revision'>) {
    const m = this.store.messages(pullId).find((x) => x.id === messageId);
    if (m && m.role === 'assistant' && !this.running.has(m.id)) void this.answer(pullId, { ...m, text: '', references: [], state: 'streaming' }, context);
  }

  stop(messageId: string) { this.running.get(messageId)?.control.abort(); }

  private async answer(pullId: string, message: ChatMessage, context: Omit<Context, 'pullRequest' | 'revision'>) {
    const control = new AbortController();
    this.running.set(message.id, { control, message });
    this.store.saveMessage(pullId, message);
    this.store.changed([pullId]);
    this.host.progress.set(message.id, (delta) => {
      message.text += delta;
      this.bus.emit({ type: 'chat', pullId, messageId: message.id, text: message.text });
    });
    try {
      const revision = this.store.pull(pullId)?.revision;
      if (!revision) throw new Error('This pull request is gone.');
      const history = this.store.messages(pullId, message.conversation)
        .filter((m) => m.createdAt < message.createdAt && m.text !== '')
        .map((m) => ({ role: m.role, text: m.text }));
      const r = await this.host.request('ai/send', {
        conversationId: `${pullId}/${message.conversation}`, messages: history, context: { pullRequest: pullId, revision, ...context }, progressToken: message.id,
      }, control.signal);
      message.text = r.text;
      message.references = r.references;
      message.state = 'done';
    } catch {
      message.state = control.signal.aborted ? 'stopped' : 'failed';
    } finally {
      this.host.progress.delete(message.id);
      this.running.delete(message.id);
      this.store.saveMessage(pullId, message);
      this.store.changed([pullId]);
    }
  }
}
