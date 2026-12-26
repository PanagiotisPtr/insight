import { patchLines, type PatchLine } from '@insight/engine/patch';
import type { Side } from '@insight/engine';

export type Line = PatchLine;
export type Spot = { side: Side; line: number };
export type Match = Spot & { path: string; start: number; end: number };

const kept = new Map<string, Line[]>();
/** The lines of a patch. The last few hundred files stay parsed. */
export function linesOf(patch: string): Line[] {
  const have = kept.get(patch);
  if (have) return have;
  const lines = [...patchLines(patch)];
  if (kept.size > 400) kept.delete(kept.keys().next().value!);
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

/** The same change with every line of the file in it. */
export function wholePatch(patch: string, after: string): string {
  const lines = wholeLines(patch, after);
  let removed = 0;
  let added = 0;
  const body = lines.map((l) => { if (l.kind === '+') added++; else if (l.kind === '-') removed++; return l.kind + l.text; }).join('\n');
  const same = lines.length - removed - added;
  return `@@ -${same + removed ? 1 : 0},${same + removed} +${same + added ? 1 : 0},${same + added} @@\n${body}\n`;
}

/** The old text, worked out from the new one. The old side of a comparison is not a file that anyone could send. */
export function oldText(patch: string, after: string): string {
  const raw = after.split('\n');
  let ends = after === '' || after.endsWith('\n');
  let last = '';
  for (const l of patch.split('\n')) {
    if (l.startsWith('\\')) ends = last === '+';
    else last = l[0] ?? '';
  }
  const text = wholeLines(patch, after).filter((l) => l.old !== null).map((l) => (l.kind === ' ' ? raw[l.new! - 1]! : l.text)).join('\n');
  return text && ends ? `${text}\n` : text;
}

type Removed = { old: number; text: string; from: number; to: number };
/** The removed lines, each with the unchanged new lines around its block. */
function removed(lines: Line[]): Removed[] {
  const out: Removed[] = [];
  let block: Removed[] = [];
  let before = 0;
  let last = 0;
  const close = (to: number) => { for (const r of block) r.to = to; out.push(...block); block = []; };
  for (const l of lines) {
    if (l.new !== null && l.new > last + 1) { close(last + 1); before = l.new - 1; }
    if (l.kind === '-') block.push({ old: l.old!, text: l.text, from: before, to: before + 1 });
    if (l.new !== null) last = l.new;
    if (l.kind === ' ') { close(l.new!); before = l.new!; }
  }
  close(last + 1);
  return out;
}
/**
 * The same removed line in another change that leads to the same new text, or null when that change does not remove it.
 * Both count new lines alike, so the place between those tells which line it is.
 */
export function sameRemoved(from: Line[], to: Line[], line: number): number | null {
  const all = removed(from);
  const it = all.find((r) => r.old === line);
  if (!it) return null;
  const like = (r: Removed) => r.text === it.text && r.from < it.to && r.to > it.from;
  const theirs = removed(to).filter(like);
  // The second "}" of a block stays the second one.
  const nth = all.filter(like).indexOf(it);
  return theirs[Math.min(nth, theirs.length - 1)]?.old ?? null;
}

export const spotOf = (l: Line): Spot => (l.new === null ? { side: 'old', line: l.old! } : { side: 'new', line: l.new });
export const spotKey = (s: Spot) => `${s.side}:${s.line}`;
export const textAt = (lines: Line[], s: Spot) => lines.find((l) => (s.side === 'old' ? l.old : l.new) === s.line)?.text;

const present = new WeakMap<Line[], { old: Uint8Array; new: Uint8Array }>();
/** Whether a line is among these. Made for asking often, also about very long files. */
export function hasSpot(lines: Line[], s: Spot) {
  let have = present.get(lines);
  if (!have) {
    let top = 0;
    for (const l of lines) top = Math.max(top, l.old ?? 0, l.new ?? 0);
    have = { old: new Uint8Array(top + 1), new: new Uint8Array(top + 1) };
    for (const l of lines) { if (l.old !== null) have.old[l.old] = 1; if (l.new !== null) have.new[l.new] = 1; }
    present.set(lines, have);
  }
  return have[s.side][s.line] === 1;
}

/** Finds the line nearest to `near` with the same text. */
export function sameLine(lines: Line[], side: Side, text: string, near: number): number | null {
  let best: number | null = null;
  for (const l of lines) {
    const n = side === 'old' ? l.old : l.new;
    if (n !== null && l.text === text && (best === null || Math.abs(n - near) < Math.abs(best - near))) best = n;
  }
  return best;
}

const lower = (s: string) => {
  const low = s.toLowerCase();
  // A few letters get longer in lower case. They stay as they are, so that positions do not move.
  return low.length === s.length ? low : Array.from(s, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
};
type Text = { raw: string; low: string };
const patchTexts = new Map<string, Text>();
/** The code in a patch without its signs and headers. Kept for every file, because find asks for all of them on every key press. */
function patchText(patch: string): Text {
  let t = patchTexts.get(patch);
  if (!t) {
    const raw = patch.replace(/^(?:@@ -.*|\\.*)$/gm, '').replace(/^[ +-]/gm, '');
    patchTexts.set(patch, t = { raw, low: lower(raw) });
  }
  return t;
}
/** Call when nobody needs the text of these patches any more. */
export const forgetTexts = () => patchTexts.clear();
/** Prepares a search through many files, a little at a time. Returns how to stop. */
export function warmTexts(patches: Iterable<string>) {
  const list = [...patches];
  let timer = 0;
  const some = () => { const end = performance.now() + 5; while (list.length && performance.now() < end) patchText(list.pop()!); if (list.length) timer = window.setTimeout(some, 4); };
  timer = window.setTimeout(some, 30);
  return () => clearTimeout(timer);
}
export function countIn(patch: string, query: string, exact: boolean) {
  const t = patchText(patch);
  const text = exact ? t.raw : t.low;
  const q = exact ? query : lower(query);
  let n = 0;
  if (q) for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) n++;
  return n;
}

const lineTexts = new WeakMap<Line[], Text & { starts: Int32Array }>();
function lineText(lines: Line[]) {
  let t = lineTexts.get(lines);
  if (!t) {
    const starts = new Int32Array(lines.length);
    let at = 0;
    lines.forEach((l, i) => { starts[i] = at; at += l.text.length + 1; });
    const raw = lines.map((l) => l.text).join('\n');
    lineTexts.set(lines, t = { raw, low: lower(raw), starts });
  }
  return t;
}
/** Where the last number up to `max` is in a sorted list, or -1. */
export function last(list: ArrayLike<number>, max: number) {
  let [lo, hi] = [-1, list.length - 1];
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid]! <= max) lo = mid; else hi = mid - 1; }
  return lo;
}
/** Every place some text appears in a file, in order. Only positions are kept, since there can be a hundred thousand. */
export class Matches {
  readonly length: number;
  private at: number[] = [];
  private lines: Line[];
  private path: string;
  private size: number;
  constructor(path: string, lines: Line[], query: string, exact: boolean) {
    this.path = path;
    this.lines = lines;
    this.size = query.length;
    if (query) {
      const t = lineText(lines);
      const text = exact ? t.raw : t.low;
      const q = exact ? query : lower(query);
      for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) this.at.push(i);
    }
    this.length = this.at.length;
  }
  get(n: number): Match | undefined {
    const at = this.at[n];
    if (at === undefined) return undefined;
    const { starts } = lineText(this.lines);
    const line = last(starts, at);
    const start = at - starts[line]!;
    return { path: this.path, ...spotOf(this.lines[line]!), start, end: start + this.size };
  }
  /** The first match on this line or after it, or the length when there is none. `line` counts the lines on screen from zero. */
  from(line: number): number {
    const at = lineText(this.lines).starts[line];
    return at === undefined ? 0 : last(this.at, at - 1) + 1;
  }
}
/** The same search in one line, for drawing. */
export function findInLine(text: string, query: string, exact: boolean): [number, number][] {
  const t = exact ? text : lower(text);
  const q = exact ? query : lower(query);
  const out: [number, number][] = [];
  if (q) for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push([i, i + q.length]);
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
