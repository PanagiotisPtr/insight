import { useSyncExternalStore } from 'react';
import type { ScrollAnchor } from '@pierre/diffs';

/** Which file is at the top of the screen. Lives outside of React, because it changes with every few pixels of a fast scroll. */
export class Top {
  path: string | null = null;
  private pinned = false;
  private tell = new Set<() => void>();
  subscribe = (f: () => void) => { this.tell.add(f); return () => { this.tell.delete(f); }; };
  get = () => this.path;
  /** Nobody scrolled by hand since a file was asked for. */
  get still() { return this.pinned; }
  /** What scrolling came to. */
  reach(path: string | null) { if (!this.pinned) this.set(path); }
  /** A file someone asked for. The last files of a list cannot all reach the top, but they are still the one you are at. */
  pin(path: string) { this.pinned = true; this.set(path); }
  /** The reader scrolls by hand from here on. */
  loose = () => { this.pinned = false; };
  private set(path: string | null) {
    if (path === this.path) return;
    this.path = path;
    for (const f of this.tell) f();
  }
}
export const useTop = (top: Top) => useSyncExternalStore(top.subscribe, top.get);

// ---- Where you were ----

const KEY = 'places';
const read = (): [string, ScrollAnchor][] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string, ScrollAnchor][]; } catch { return []; } };
const places = new Map(read());
let timer: ReturnType<typeof setTimeout> | undefined;
/** Every pull request opens where you left it, also after a restart. */
export function keepPlace(key: string, at: ScrollAnchor) {
  places.delete(key);
  places.set(key, at);
  if (places.size > 200) places.delete(places.keys().next().value!);
  clearTimeout(timer);
  timer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify([...places])); } catch { /* Full. This session still knows. */ } }, 400);
}
export const placeOf = (key: string) => places.get(key);
