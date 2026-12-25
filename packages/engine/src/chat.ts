import { randomUUID } from 'node:crypto';
import type { HostParams } from '@insight/protocol';
import type { ChatMessage } from './api-types.ts';
import type { Store } from './store.ts';
import type { Streams } from './streams.ts';

type Context = Omit<HostParams<'ai/send'>['context'], 'pullRequest' | 'revision'>;
export const MAIN_CONVERSATION = 'main';

/** Keeps every AI conversation. The client only answers. */
export class Chat {
  private store: Store;
  private streams: Streams;

  constructor(store: Store, streams: Streams) {
    this.store = store;
    this.streams = streams;
  }

  /** With the text that has arrived but is not in the database yet. */
  live(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => ({ ...m, ...this.streams.get(m.id) }));
  }

  send(pullId: string, conversation: string, text: string, context: Context) {
    const at = Date.now();
    this.store.saveMessage(pullId, { id: randomUUID(), conversation, role: 'user', text, references: [], state: 'done', createdAt: at });
    void this.answer(pullId, { id: randomUUID(), conversation, role: 'assistant', text: '', references: [], state: 'streaming', createdAt: at + 1 }, context);
  }

  retry(pullId: string, messageId: string, context: Context) {
    const m = this.store.messages(pullId).find((x) => x.id === messageId);
    if (m && m.role === 'assistant' && m.state !== 'streaming') void this.answer(pullId, { ...m, text: '', references: [], state: 'streaming' }, context);
  }

  private async answer(pullId: string, message: ChatMessage, context: Context) {
    const pull = this.store.pull(pullId);
    if (!pull) return;
    this.store.saveMessage(pullId, message);
    const history = this.store.messages(pullId, message.conversation)
      .filter((m) => m.createdAt < message.createdAt && m.text !== '')
      .map((m) => ({ role: m.role, text: m.text }));
    const running = this.streams.run({
      key: message.id, pullId, method: 'ai/send', textOf: (r) => r.text,
      params: { conversationId: `${pullId}/${message.conversation}`, messages: history, context: { pullRequest: pullId, revision: pull.revision, ...context } },
      save: (text) => this.store.saveMessage(pullId, { ...message, text }),
    });
    this.store.changed([pullId]);
    const { state, text, result } = await running;
    this.store.saveMessage(pullId, { ...message, state, text, references: result?.references ?? [] });
    this.store.changed([pullId]);
  }
}
