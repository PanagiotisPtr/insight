import { randomUUID } from 'node:crypto';
import type { HostParams, HostResult } from '@insight/protocol';
import type { AnswerState, Live } from './api-types.ts';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';

type Method = 'ai/send' | 'walkthrough/generate' | 'revisions/summarize';
type Run = { control: AbortController; text: string; live: Live };

/** A client that says nothing at all for this long has given up. There is no limit on the time an answer takes. */
const SILENCE_MS = 120_000;
/** How often text that is still arriving is stored, so that it survives a crash. */
const SAVE_MS = 1000;

/** Runs the requests whose answer arrives piece by piece. Chat, walkthroughs and summaries all work the same way. */
export class Streams {
  private running = new Map<string, Run>();
  private host: Host;
  private bus: Bus;
  private silence: number;

  constructor(host: Host, bus: Bus, silence = SILENCE_MS) {
    this.host = host;
    this.bus = bus;
    this.silence = silence;
  }

  /** The answer so far, while it is being written. */
  get(key: string): { text: string; live: Live } | null {
    const r = this.running.get(key);
    return r ? { text: r.text, live: { ...r.live } } : null;
  }

  stop(key: string) { this.running.get(key)?.control.abort('stopped'); }

  /** Ends with everything that arrived. The text of a finished answer comes from its result. */
  async run<M extends Method>(
    { key, pullId, method, params, textOf, save }: {
      key: string; pullId: string; method: M; params: Omit<HostParams<M>, 'progressToken'>;
      textOf(result: HostResult<M>): string; save(text: string): void;
    },
  ): Promise<{ state: Exclude<AnswerState, 'streaming'>; text: string; result?: HostResult<M>; error?: string }> {
    const now = Date.now();
    const run: Run = { control: new AbortController(), text: '', live: { key, phase: 'waiting', status: '', asked: now, heard: now } };
    // New for every try, so that late pieces of a stopped answer cannot get into the next one.
    const token = randomUUID();
    this.running.set(key, run);
    let quiet: ReturnType<typeof setTimeout>;
    let saving: ReturnType<typeof setTimeout> | undefined;
    const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => run.control.abort('silent'), this.silence); };
    heard();
    this.host.progress.set(token, ({ kind, text }) => {
      heard();
      const from = run.text.length;
      if (kind === 'text') {
        if (!text) return;
        run.text += text;
        run.live = { ...run.live, phase: 'writing', status: '', heard: Date.now() };
        saving ??= setTimeout(() => { saving = undefined; save(run.text); }, SAVE_MS);
      } else run.live = { ...run.live, phase: 'thinking', status: text.trim().slice(0, 200), heard: Date.now() };
      this.bus.emit({ type: 'answer', pullId, from, add: kind === 'text' ? text : '', live: run.live });
    });
    try {
      const result = await this.host.request(method, { ...params, progressToken: token } as HostParams<M>, run.control.signal);
      return { state: 'done', text: textOf(result), result };
    } catch (e) {
      const why = run.control.signal.reason as unknown;
      return why === 'stopped' ? { state: 'stopped', text: run.text }
        : { state: 'failed', text: run.text, error: why === 'silent' ? 'The client went silent.' : (e as Error).message };
    } finally {
      clearTimeout(quiet!);
      clearTimeout(saving);
      this.host.progress.delete(token);
      this.running.delete(key);
    }
  }
}
