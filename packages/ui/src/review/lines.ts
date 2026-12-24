import { patchLines, type PatchLine } from '@insight/engine/patch';
import type { Side } from '@insight/engine';

export type Line = PatchLine;
export type Spot = { side: Side; line: number };
export type Match = Spot & { path: string; start: number; end: number };

const kept = new Map<string, Line[]>();
/** The lines of a patch. The last few files stay parsed. */
export function linesOf(patch: string): Line[] {
  const have = kept.get(patch);
  if (have) return have;
  const lines = [...patchLines(patch)];
  if (kept.size > 40) kept.delete(kept.keys().next().value!);
  kept.set(patch, lines);
  return lines;
}

/** Adds the unchanged lines that a patch leaves out. */
export function wholeLines(patch: string, after: string): Line[] {
  const text = after.split('\n');
  if (text.at(-1) === '') text.pop();
  const out: Line[] = [];
  let next = 1;
  let shift = 0;
  const fill = (to: number) => { for (; next < to; next++) out.push({ kind: ' ', old: next + shift, new: next, text: text[next - 1]!.replace(/\r$/, '') }); };
  let removed = 0;
  let added = 0;
  for (const l of linesOf(patch)) {
    if (l.new !== null) fill(l.new);
    else if (l.old !== null) fill(l.old - removed + added);
    out.push(l);
    if (l.kind !== '-') next = l.new! + 1;
    if (l.kind === '+') added++;
    if (l.kind === '-') removed++;
    shift = removed - added;
  }
  fill(text.length + 1);
  return out;
}

export const spotOf = (l: Line): Spot => (l.new === null ? { side: 'old', line: l.old! } : { side: 'new', line: l.new });
export const spotKey = (s: Spot) => `${s.side}:${s.line}`;
export const textAt = (lines: Line[], s: Spot) => lines.find((l) => (s.side === 'old' ? l.old : l.new) === s.line)?.text;

/** Finds the line nearest to `near` with the same text. */
export function sameLine(lines: Line[], side: Side, text: string, near: number): number | null {
  let best: number | null = null;
  for (const l of lines) {
    const n = side === 'old' ? l.old : l.new;
    if (n !== null && l.text === text && (best === null || Math.abs(n - near) < Math.abs(best - near))) best = n;
  }
  return best;
}

/** Every place the text appears, in order. */
export function findIn(path: string, lines: Line[], query: string, exact: boolean): Match[] {
  const q = exact ? query : query.toLowerCase();
  const out: Match[] = [];
  if (!q) return out;
  for (const l of lines) {
    const text = exact ? l.text : l.text.toLowerCase();
    for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) out.push({ path, ...spotOf(l), start: i, end: i + q.length });
  }
  return out;
}

/** Letters in order, so "rts" finds retry.ts. Returns where they are, or null. */
export function fuzzy(text: string, query: string): number[] | null {
  const low = text.toLowerCase();
  const at = low.indexOf(query);
  if (at >= 0) return Array.from(query, (_, i) => at + i);
  const out: number[] = [];
  let i = -1;
  for (const ch of query) {
    i = low.indexOf(ch, i + 1);
    if (i < 0) return null;
    out.push(i);
  }
  return out;
}
export function ranges(at: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const i of at) { const last = out.at(-1); if (last && last[1] === i) last[1]++; else out.push([i, i + 1]); }
  return out;
}

/** Removes the indentation that all lines share. */
export function dedent(text: string) {
  const lines = text.split('\n');
  const by = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  return Number.isFinite(by) ? lines.map((l) => l.slice(by)).join('\n') : text;
}
