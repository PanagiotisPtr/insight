import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { FileInfo } from '@insight/engine';
import { flushSync } from 'react-dom';
import { Icon } from '../bits.tsx';
import type { Place } from './diff.tsx';
import css from './review.module.css';
import { countIn, forgetTexts, last, Matches, warmTexts, type Line, type Match } from './lines.ts';

const number = (n: number) => n.toLocaleString('en');
/** The line of a file that a place is on, counted from zero. */
const lineAt = (lines: Line[], at: Place) => Math.max(0, lines.findIndex((l) => (at.side === 'old' ? l.old : l.new) === at.line));

/** Find in all files, as if they were one long text. */
export function useFind({ files, patchOf, linesFor, reading, go }: {
  files: FileInfo[]; patchOf(path: string): string | null; linesFor(path: string): Line[]; /** The first line on screen. */ reading(): Place | null; go(m: Match): void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const on = open ? q : '';

  const found = useMemo(() => {
    const counts = new Map<string, number>();
    const paths: string[] = [];
    const starts: number[] = [];
    let total = 0;
    if (on) for (const f of files) {
      const patch = patchOf(f.path);
      const n = patch ? countIn(patch, on, exact) : 0;
      if (n) { counts.set(f.path, n); paths.push(f.path); starts.push(total); total += n; }
    }
    return { counts, paths, starts, total };
  }, [on, exact, files, patchOf]);
  // Only the file with the current match is read line by line.
  const read = useRef<{ lines: Line[]; q: string; exact: boolean; matches: Matches } | null>(null);
  const matchesIn = useCallback((path: string) => {
    const lines = linesFor(path);
    const have = read.current;
    if (have && have.lines === lines && have.q === on && have.exact === exact) return have.matches;
    const matches = new Matches(path, lines, on, exact);
    read.current = { lines, q: on, exact, matches };
    return matches;
  }, [linesFor, on, exact]);
  const get = useCallback((n: number): Match | undefined => {
    const i = last(found.starts, n);
    return i < 0 ? undefined : matchesIn(found.paths[i]!).get(n - found.starts[i]!);
  }, [found, matchesIn]);
  // Two quick presses can come before React has drawn the first.
  const place = useRef(0);
  const move = (n: number) => { place.current = n; setAt(n); };
  const now = Math.min(at, Math.max(0, found.total - 1));
  const current = useMemo(() => (found.total ? get(now) : undefined), [found, get, now]);

  // A new search starts from where you are, and typing on stays at the match you see when it still fits.
  const from = useRef<Place | null>(null);
  const order = useMemo(() => new Map(files.map((f, i) => [f.path, i])), [files]);
  useLayoutEffect(() => {
    if (!on || !found.total) return;
    const start = from.current;
    let n = 0;
    if (start) {
      const file = order.get(start.path) ?? 0;
      const i = found.paths.findIndex((p) => order.get(p)! >= file);
      if (i >= 0) n = found.starts[i]! + (found.paths[i] === start.path ? matchesIn(start.path).from(lineAt(linesFor(start.path), start)) : 0);
      if (n >= found.total) n = 0;
    }
    move(n);
    const m = get(n);
    if (m) { from.current = m; go(m); }
  }, [on, exact]);
  const next = (by: 1 | -1) => {
    if (!open) return show();
    if (!found.total) return;
    const n = (Math.min(place.current, found.total - 1) + by + found.total) % found.total;
    move(n);
    const m = get(n);
    if (m) { from.current = m; go(m); }
  };
  const show = () => {
    if (!open) from.current = reading();
    // On screen before the next key press, so that nothing you type gets lost.
    flushSync(() => setOpen(true));
    input.current?.focus();
    input.current?.select();
  };
  const close = () => setOpen(false);

  // Read every file before the first key press, and let go of the text afterwards.
  useEffect(() => (open ? warmTexts(files.flatMap((f) => patchOf(f.path) ?? [])) : forgetTexts()), [open, files, patchOf]);
  return { open, q: on, text: q, setQ, exact, setExact, counts: found.counts, total: found.total, now, current, next, show, close, input };
}
export type Find = ReturnType<typeof useFind>;

export function FindBar({ find: f, onClose }: { find: Find; onClose(): void }) {
  return (
    <div className={css.find} role="search" aria-label="Find in the diff">
      <Icon name="search" size={13} width={1.6} />
      <input ref={f.input as RefObject<HTMLInputElement>} aria-label="Find" autoComplete="off" spellCheck={false} placeholder="Find in all files" value={f.text} onChange={(e) => f.setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); f.next(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); onClose(); } }} />
      <span className={css.found} role="status">{!f.q ? '' : f.total ? `${number(f.now + 1)} of ${number(f.total)}` : 'No matches'}</span>
      <button type="button" className={css.case} aria-pressed={f.exact} aria-label="Match case" title="Match case" onClick={() => f.setExact(!f.exact)}>Aa</button>
      <i />
      <button type="button" aria-label="Previous match" title="Previous match  ⇧⌘G" disabled={!f.total} onClick={() => f.next(-1)}><Icon name="prev" size={12} width={1.6} /></button>
      <button type="button" aria-label="Next match" title="Next match  ⌘G" disabled={!f.total} onClick={() => f.next(1)}><Icon name="next" size={12} width={1.6} /></button>
      <button type="button" aria-label="Close find" title="Close  esc" onClick={onClose}><Icon name="close" size={11} width={1.6} /></button>
    </div>
  );
}
