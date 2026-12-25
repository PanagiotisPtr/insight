import { useSyncExternalStore } from 'react';
import type { Live, LiveEvent } from '@insight/engine';

/**
 * Answers that are being written now. They live outside the other data, so that a new word redraws the answer
 * and not the whole review.
 */
type Now = { text: string; live: Live };
const answers = new Map<string, Now>();
const watching = new Map<string, Set<() => void>>();
const tell = (key: string) => { for (const f of watching.get(key) ?? []) f(); };

/** What a full read said about an answer. Without "live" it has ended. */
export function seed(key: string, text: string, live: Live | undefined) {
  if (live) answers.set(key, { text, live }); else if (!answers.delete(key)) return;
  tell(key);
}

/** Adds the next words. Returns false when some before them are missing, and a full read is needed. */
export function add({ from, add: words, live }: Extract<LiveEvent, { type: 'answer' }>): boolean {
  const have = answers.get(live.key);
  if (from > (have?.text.length ?? 0)) return false;
  answers.set(live.key, { text: (have?.text.slice(0, from) ?? '') + words, live });
  tell(live.key);
  return true;
}

/** Follows one answer. "pick" chooses the part that matters, and only its changes redraw. */
export function useAnswer<T>(key: string | undefined, pick: (now: Now | undefined) => T): T {
  return useSyncExternalStore((f) => {
    if (!key) return () => {};
    const all = watching.get(key) ?? new Set();
    watching.set(key, all.add(f));
    return () => { all.delete(f); if (!all.size) watching.delete(key); };
  }, () => pick(key ? answers.get(key) : undefined));
}
