import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { CodeViewItem, FileDiffMetadata } from '@pierre/diffs';
import { CodeView, type CodeViewHandle, type CodeViewReactOptions } from '@pierre/diffs/react';
import type { FileInfo, Settings } from '@insight/engine';
import { Icon } from '../bits.tsx';
import { codeStyles, diffOf, lineHeight } from './code.tsx';
import css from './review.module.css';
import { spotKey, type Line, type Spot } from './lines.ts';
import { paint, shadows, spotOfLine, unpaint, type Marks } from './marks.ts';
import { keepPlace, placeOf, type Top } from './top.ts';

const sideOf = { old: 'deletions', new: 'additions' } as const;
export const HEAD = 40;
export type Place = Spot & { path: string };
export type DiffHandle = {
  reveal(at: Place, how?: 'smooth' | 'instant'): void;
  /** Brings the start of a file to the top. */
  showFile(path: string): void;
  /** The first line on screen, and how far it is from the top. */
  top(): (Place & { offset: number }) | null;
  restore(at: Place & { offset: number }): void;
  lineElement(at: Place): Element | null;
  scroller(): HTMLElement | null;
  /** Whether any part of a file is on screen. */
  onScreen(path: string): boolean;
};
/** One file of the list. */
export type Entry = {
  file: FileInfo;
  /** What to draw under the header: code, or something of ours in its place. */
  patch: string | null;
  /** The patch has every line of the file. */
  whole: boolean;
  folded: boolean;
  /** Something of ours goes between the header and the first line. */
  lead: boolean;
  notes: Spot[];
};
type Meta = Spot | 'lead';
/** The line you were at in each list, for as long as the app runs. */
const lineOf = new Map<string, Place & { offset: number }>();
type Item = CodeViewItem<Meta>;

/** The library draws these as plain boxes, so they get a name and work by keyboard here. */
export function nameExpanders(box: HTMLElement) {
  for (const root of shadows(box)) for (const b of root.querySelectorAll<HTMLElement>('[data-expand-button]:not([aria-label])')) {
    b.setAttribute('aria-label', b.hasAttribute('data-expand-up') ? 'Show lines above' : b.hasAttribute('data-expand-down') ? 'Show lines below' : 'Show more lines');
    b.tabIndex = 0;
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); b.click(); } });
  }
}

/** Every changed file, one below the other. Knows how to draw them and where their lines are, and nothing about reviews. */
export function Diff({ pull, scope, entries, settings, split, top, renderHead, renderLead, renderNotes, marks, glow, onCompose, onMove, onScroll, ref, load }: {
  pull: string; /** Tells the whole change and every comparison apart. */ scope: string; entries: Entry[]; settings: Settings; split: boolean; top: Top;
  renderHead(path: string): ReactNode; renderLead(path: string): ReactNode; renderNotes(at: Place): ReactNode;
  marks: Marks; glow: { path: string; from: Spot; to: number } | null; onCompose: ((at: Place) => void) | null; onMove(e: PointerEvent, path: string): void; onScroll(): void;
  ref: Ref<DiffHandle>; load: ((path: string) => Promise<{ before: string | null; after: string | null }>) | null;
}) {
  const view = useRef<CodeViewHandle<Meta, undefined>>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(marks);
  latest.current = marks;
  const lh = lineHeight(settings);
  const place = `${pull} ${scope}`;

  // A file that did not change stays the same object, so that it is not drawn or measured again.
  const made = useRef(new Map<string, { entry: Entry; notes: string; diff: FileDiffMetadata | null; item: Item }>());
  const version = useRef(0);
  const items = useMemo(() => {
    const next = new Map<string, NonNullable<ReturnType<typeof made.current.get>>>();
    const out = entries.map((entry) => {
      const { file, patch, whole, folded, lead } = entry;
      const have = made.current.get(file.path);
      const notes = `${lead} ${entry.notes.map(spotKey).join(' ')}`;
      const diff = patch === null ? null : diffOf(pull, scope, file, patch, whole || undefined);
      const same = have && have.diff === diff && have.notes === notes && have.entry.folded === folded;
      const annotations = [
        ...(lead || !diff ? [{ side: file.status === 'deleted' ? 'deletions' as const : 'additions' as const, lineNumber: 0, metadata: 'lead' as const }] : []),
        ...(diff ? entry.notes.map((s) => ({ side: sideOf[s.side], lineNumber: s.line, metadata: s })) : []),
      ];
      const item: Item = same ? have.item : diff
        ? { id: file.path, type: 'diff', fileDiff: diff, version: ++version.current, collapsed: folded, annotations }
        : { id: file.path, type: 'file', file: { name: 'text.txt', contents: '' }, version: ++version.current, collapsed: folded, annotations };
      next.set(file.path, { entry, notes, diff, item });
      return item;
    });
    made.current = next;
    return out;
  }, [entries, pull, scope]);

  /** The empty space under the last file, so that its header can reach the top like any other. */
  const [room, setRoom] = useState(innerHeight);
  const rendered = useCallback(() => view.current?.getInstance()?.getRenderedItems() ?? [], []);
  const draw = useRef(0);
  const reach = useCallback(() => {
    const v = view.current?.getInstance();
    if (!v?.items.length) return;
    // The list is sorted by place, so this is a few steps however long it is.
    let [lo, hi] = [0, v.items.length - 1];
    const y = v.getScrollTop() + 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (v.items[mid]!.top <= y) lo = mid; else hi = mid - 1; }
    top.reach(v.items[lo]!.item.id);
    const left = Math.max(48, Math.ceil(v.getHeight() - v.items.at(-1)!.height));
    setRoom((r) => (Math.abs(r - left) > 1 ? left : r));
  }, [top]);
  const repaint = useCallback(() => {
    cancelAnimationFrame(draw.current);
    if (!box.current) return;
    nameExpanders(box.current);
    paint(rendered().map((r) => [r.element, latest.current?.(r.id) ?? null]));
    reach();
  }, [rendered, reach]);
  useLayoutEffect(repaint, [marks, repaint]);
  useEffect(() => () => { cancelAnimationFrame(draw.current); unpaint(); }, []);

  const compose = useRef(onCompose);
  compose.current = onCompose;
  const canLoad = useRef(load);
  canLoad.current = load;
  const options = useMemo((): CodeViewReactOptions<Meta, undefined> => {
    const start = placeOf(place);
    const first = entries.findIndex((e) => !e.file.viewed);
    const known = start && (start.type === 'position' || entries.some((e) => e.file.path === start.id));
    return {
      theme: 'insight', themeType: 'dark', useTokenTransformer: true, diffStyle: split ? 'split' : 'unified', diffIndicators: 'classic', overflow: 'wrap', lineDiffType: 'none',
      // Otherwise a press while the page still glides, or just after, goes nowhere.
      pointerEventsOnScroll: true,
      stickyHeaders: true, hunkSeparators: 'line-info-basic', expansionLineCount: 20, unsafeCSS: codeStyles,
      itemMetrics: { lineHeight: lh, hunkSeparatorHeight: 32, spacing: 0, paddingTop: 0, paddingBottom: 0, diffHeaderHeight: HEAD }, layout: { paddingTop: 0, paddingBottom: room, gap: 0 },
      searchOptions: { disableShortcuts: true }, enableGutterUtility: onCompose !== null, smoothScrollSettings: { omega: .02 } as never,
      // Where you were, or the first file you have not seen yet.
      ...(known ? { initialScroll: start } : first > 0 ? { initialScroll: { type: 'item', id: entries[first]!.file.path, viewportOffset: 0 } } : {}),
      onLineNumberClick: (p, context) => { if ('annotationSide' in p) compose.current?.({ path: context.item.id, side: p.annotationSide === 'deletions' ? 'old' : 'new', line: p.lineNumber }); },
      ...(load ? {
        loadDiffFiles: async (d: FileDiffMetadata) => {
          const c = await canLoad.current!(d.name);
          return { oldFile: { name: d.prevName ?? d.name, contents: c.before ?? '' }, newFile: { name: d.name, contents: c.after ?? '' } };
        },
      } : {}),
      onPostRender: () => { cancelAnimationFrame(draw.current); draw.current = requestAnimationFrame(repaint); },
    };
  }, [split, lh, load !== null, onCompose !== null, repaint, place, room]);

  const lineElement = useCallback((at: Place) => {
    const root = rendered().find((r) => r.id === at.path)?.element.shadowRoot;
    if (!root) return null;
    for (const el of root.querySelectorAll(`[data-line="${at.line}"]`)) if (spotOfLine(el).side === at.side) return el;
    // An unchanged line is one element in the unified view, whichever side is asked for.
    if (at.side === 'old') for (const el of root.querySelectorAll(`[data-alt-line="${at.line}"]`)) if (!el.getAttribute('data-line-type')!.startsWith('change')) return el;
    return null;
  }, [rendered]);
  /** The first line on screen, and how far it is from the top. */
  const lineAtTop = useCallback((): (Place & { offset: number }) | null => {
    const el = box.current;
    if (!el) return null;
    const y = el.getBoundingClientRect().top;
    for (const r of rendered()) {
      for (const line of r.element.shadowRoot?.querySelectorAll('[data-line]') ?? []) {
        const at = line.getBoundingClientRect();
        if (at.bottom > y + HEAD + 1) return { path: r.id, ...spotOfLine(line), offset: at.top - y };
      }
    }
    return null;
  }, [rendered]);
  // The offset is from the top of the box, while the library counts from below the header that sticks there.
  const restore = useCallback((at: Place & { offset: number }) => view.current?.scrollTo({ type: 'line', id: at.path, lineNumber: at.line, side: sideOf[at.side], align: 'start', offset: at.offset - HEAD, behavior: 'instant' }), []);
  const arrival = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(arrival.current), []);
  useImperativeHandle(ref, () => ({
    reveal(at, how = 'smooth') {
      const go = (behavior: 'smooth-auto' | 'instant') => view.current?.scrollTo({ type: 'line', id: at.path, lineNumber: at.line, side: sideOf[at.side], align: 'center', behavior });
      top.pin(at.path);
      go(how === 'smooth' ? 'smooth-auto' : 'instant');
      // The code can still change its height on the way. Nobody should have to look for what they asked to see.
      clearTimeout(arrival.current);
      arrival.current = setTimeout(() => {
        const line = lineElement(at)?.getBoundingClientRect(), area = box.current?.getBoundingClientRect();
        if (area && top.still && !(line && line.top >= area.top + HEAD - 1 && line.bottom <= area.bottom + 1)) go('instant');
      }, 900);
    },
    showFile(path) {
      clearTimeout(arrival.current);
      top.pin(path);
      view.current?.scrollTo({ type: 'item', id: path, align: 'start', behavior: 'instant' });
    },
    top: lineAtTop,
    restore,
    lineElement,
    scroller: () => box.current,
    onScreen(path) {
      const v = view.current?.getInstance();
      const item = v?.items.find((i) => i.item.id === path);
      if (!v || !item) return false;
      const y = v.getScrollTop();
      return item.top < y + v.getHeight() && item.top + item.height > y;
    },
  }), [lineElement, lineAtTop, restore, rendered, top]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const move = (e: PointerEvent) => { const host = e.composedPath().find((n) => n instanceof Element && n.localName === 'diffs-container'); const at = rendered().find((r) => r.element === host); if (at) onMove(e, at.id); };
    el.addEventListener('pointermove', move);
    return () => el.removeEventListener('pointermove', move);
  }, [onMove, rendered]);
  // Scrolling by hand decides again which file you are at.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const hands = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const h of hands) el.addEventListener(h, top.loose, { passive: true });
    return () => { for (const h of hands) el.removeEventListener(h, top.loose); };
  }, [top]);
  const keep = useRef<ReturnType<typeof setTimeout>>(undefined);
  const remember = useCallback(() => { clearTimeout(keep.current); const at = view.current?.captureScrollAnchor(); if (at) keepPlace(place, at); const line = lineAtTop(); if (line) lineOf.set(place, line); else lineOf.delete(place); }, [place, lineAtTop]);
  useLayoutEffect(() => remember, [remember]);
  // The first draw does not know yet how high the notes are, so the line you were at is put back once more.
  useLayoutEffect(() => {
    const at = lineOf.get(place);
    if (!at) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { if (top.path === null || top.path === at.path) restore(at); }); });
    const stop = () => cancelAnimationFrame(frame);
    box.current?.addEventListener('wheel', stop, { once: true, passive: true });
    return stop;
  }, [place]);

  return (
    <CodeView<Meta, undefined> ref={view} containerRef={box} className={css.code!} items={items} options={options}
      selectedLines={glow ? { id: glow.path, range: { start: glow.from.line, end: glow.to, side: sideOf[glow.from.side], endSide: sideOf[glow.from.side] } } : null}
      onScroll={() => { reach(); onScroll(); clearTimeout(keep.current); keep.current = setTimeout(remember, 120); }}
      renderCustomHeader={(item) => renderHead(item.id)}
      renderAnnotation={(...args) => { const { metadata } = args[0]; const { id } = args[2]; return !metadata || metadata === 'lead' ? renderLead(id) : renderNotes({ path: id, ...metadata }); }}
      renderGutterUtility={(hovered, item) => (
        <button type="button" className={css.plus} tabIndex={-1} aria-label="Comment on this line" onClick={(e) => {
          e.stopPropagation();
          const h = hovered();
          if (h) compose.current?.({ path: item.id, side: 'side' in h && h.side === 'deletions' ? 'old' : 'new', line: h.lineNumber });
        }}><Icon name="plus" size={10} width={1.8} /></button>
      )} />
  );
}

/** The line above or below, for keyboard use, or null at the end of the file. */
export function step(lines: Line[], from: Spot | null, by: number): Spot | null {
  const at = from ? lines.findIndex((l) => (l.new === null ? from.side === 'old' && l.old === from.line : from.side === 'new' && l.new === from.line)) : -1;
  const l = lines[at < 0 ? 0 : at + by];
  return l ? (l.new === null ? { side: 'old', line: l.old! } : { side: 'new', line: l.new }) : null;
}
