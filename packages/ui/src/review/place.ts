import type { PullDetail, Thread } from '@insight/engine';
import { hasSpot, linesOf, sameLine, sameRemoved, spotKey, type Line, type Spot } from './lines.ts';
import type { Placed } from './notes.tsx';

export const isResolved = (d: PullDetail, t: Thread) => d.drafts.findLast((x) => x.type === 'resolve' && x.threadId === t.id) !== undefined ? !t.resolved : t.resolved;

export type Here = { spot: Spot; at: Placed };
/** What is said about one file: at lines on screen, and about places its code does not show. */
export type FileNotes = { at: Map<string, Here>; outside: Here[]; spots: Spot[] };
export const byLine = (a: Spot, b: Spot) => a.line - b.line;

/** Puts every thread, annotation and draft at its line, for all files at once. */
export function placeNotes({ detail, unresolved, unfolded, hidden, linesFor, whole, compared, stale }: {
  detail: PullDetail; /** Leaves out what is resolved, except these. */ unresolved: boolean; unfolded: Set<string>; hidden: string[]; linesFor(path: string): Line[];
  /** The patches of the whole change, when only a part of it is on screen. */
  whole: Map<string, string | null> | null; compared: boolean; stale: boolean;
}): Map<string, FileNotes> {
  const out = new Map<string, FileNotes>();
  const put = (path: string, where: Spot, add: (p: Placed) => void, onScreen = false) => {
    const lines = linesFor(path);
    // Removed lines are counted from another start in a comparison.
    const line = whole && where.side === 'old' && !onScreen ? sameRemoved(linesOf(whole.get(path) ?? ''), lines, where.line) : where.line;
    if (line === null) return;
    const spot = { side: where.side, line };
    let f = out.get(path);
    if (!f) out.set(path, f = { at: new Map(), outside: [], spots: [] });
    const key = spotKey(spot);
    let e = f.at.get(key);
    if (!e) f.at.set(key, e = { spot, at: { threads: [], annotations: [], drafts: [] } });
    add(e.at);
  };
  for (const t of detail.threads) if (t.path && !(unresolved && isResolved(detail, t) && !unfolded.has(t.id))) put(t.path, { side: t.side, line: t.line ?? 0 }, (p) => p.threads.push(t));
  for (const a of detail.annotations) if (!hidden.includes(a.source)) put(a.path, { side: a.side, line: a.endLine }, (p) => p.annotations.push(a));
  for (const d of detail.drafts) {
    if (d.type !== 'comment') continue;
    // Drafts already moved to their place in the new version, but the old one is still on screen.
    const held = stale && d.line && d.lineText !== undefined ? sameLine(linesFor(d.path), d.side, d.lineText, d.line) : null;
    put(d.path, { side: d.side, line: held ?? (d.outdated ? 0 : d.line ?? 0) }, (p) => p.drafts.push(d), held !== null);
  }
  for (const [path, f] of out) {
    const lines = linesFor(path);
    for (const [key, e] of [...f.at]) if (!hasSpot(lines, e.spot)) { f.at.delete(key); if (!compared) f.outside.push(e); }
    f.outside.sort((a, b) => byLine(a.spot, b.spot));
    f.spots = [...f.at.values()].map((e) => e.spot).sort(byLine);
  }
  return out;
}
