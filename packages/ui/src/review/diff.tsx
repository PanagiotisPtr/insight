import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type ReactNode, type Ref } from 'react';
import { hydratePartialDiff, type FileDiffMetadata } from '@pierre/diffs';
import { CodeView, type CodeViewHandle, type CodeViewReactOptions } from '@pierre/diffs/react';
import type { FileInfo, Settings } from '@insight/engine';
import { Icon } from '../bits.tsx';
import { codeStyles, diffOf, lineHeight } from './code.tsx';
import css from './review.module.css';
import { spotKey, type Line, type Spot } from './lines.ts';
import { paint, shadows, spotOfLine, unpaint, type Marks } from './marks.ts';

const sideOf = { old: 'deletions', new: 'additions' } as const;
export type DiffHandle = {
  reveal(spot: Spot, how?: 'smooth' | 'instant'): void;
  /** The first line on screen, and how far it is from the top. */
  top(): (Spot & { offset: number }) | null;
  restore(spot: Spot & { offset: number }): void;
  lineElement(spot: Spot): Element | null;
  scroller(): HTMLElement | null;
};
type Meta = Spot;
/** The library draws these as plain boxes, so they get a name and work by keyboard here. */
export function nameExpanders(box: HTMLElement) {
  for (const root of shadows(box)) for (const b of root.querySelectorAll<HTMLElement>('[data-expand-button]:not([aria-label])')) {
    b.setAttribute('aria-label', b.hasAttribute('data-expand-up') ? 'Show lines above' : b.hasAttribute('data-expand-down') ? 'Show lines below' : 'Show more lines');
    b.tabIndex = 0;
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); b.click(); } });
  }
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrolls = new Map<string, number>();

/** One file. Knows how to draw it and where its lines are, and nothing about reviews. */
export function Diff({ pull, revision, file, patch, whole, settings, split, wrap, notes, renderNotes, marks, glow, onCompose, onMove, onScroll, ref, load }: {
  pull: string; revision: string; file: FileInfo; patch: string; whole: { before: string | null; after: string | null } | null; settings: Settings; split: boolean; wrap: boolean;
  notes: Spot[]; renderNotes(s: Spot): ReactNode; marks: Marks; glow: { from: Spot; to: number } | null; onCompose: ((s: Spot) => void) | null; onMove(e: PointerEvent): void; onScroll(): void;
  ref: Ref<DiffHandle>; load: (() => Promise<{ before: string | null; after: string | null }>) | null;
}) {
  const view = useRef<CodeViewHandle<Meta, undefined>>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(marks);
  latest.current = marks;
  const id = `${pull} ${revision} ${file.path}`;
  const lh = lineHeight(settings);

  const fileDiff = useMemo((): FileDiffMetadata | null => {
    const d = diffOf(pull, revision, file, patch);
    if (!d || !whole || whole.after === null || whole.before === null) return d;
    const made = hydratePartialDiff('clone', d, { oldFile: { name: file.previousPath ?? file.path, contents: whole.before }, newFile: { name: file.path, contents: whole.after } });
    return { ...made, cacheKey: `${d.cacheKey} whole` };
  }, [pull, revision, file.path, patch, whole]);

  const noteKeys = notes.map(spotKey).join(' ');
  const version = useRef(0);
  const item = useMemo(() => {
    if (!fileDiff) return [];
    return [{ id, type: 'diff' as const, fileDiff, version: ++version.current, annotations: notes.map((s) => ({ side: sideOf[s.side], lineNumber: s.line, metadata: s })) }];
  }, [id, fileDiff, noteKeys]);

  const draw = useRef(0);
  const repaint = useCallback(() => {
    cancelAnimationFrame(draw.current);
    if (box.current) { nameExpanders(box.current); paint(box.current, latest.current); }
  }, []);
  useLayoutEffect(repaint, [marks, repaint]);
  useEffect(() => () => { cancelAnimationFrame(draw.current); unpaint(); }, []);

  const compose = useRef(onCompose);
  compose.current = onCompose;
  const canLoad = useRef(load);
  canLoad.current = load;
  const expands = load !== null && file.status !== 'added' && file.status !== 'deleted';
  const options = useMemo((): CodeViewReactOptions<Meta, undefined> => ({
    theme: 'insight', themeType: 'dark', useTokenTransformer: true, diffStyle: split ? 'split' : 'unified', diffIndicators: 'classic', overflow: wrap ? 'wrap' : 'scroll', lineDiffType: 'none',
    disableFileHeader: true, hunkSeparators: 'line-info-basic', expandUnchanged: whole !== null, expansionLineCount: 20, unsafeCSS: codeStyles,
    itemMetrics: { lineHeight: lh, hunkSeparatorHeight: 32, spacing: 0, paddingTop: 0, paddingBottom: 0 }, layout: { paddingTop: 10, paddingBottom: 40, gap: 0 },
    searchOptions: { disableShortcuts: true }, enableGutterUtility: onCompose !== null, smoothScrollSettings: { omega: .02 } as never,
    onLineNumberClick: (p) => { if ('annotationSide' in p) compose.current?.({ side: p.annotationSide === 'deletions' ? 'old' : 'new', line: p.lineNumber }); },
    ...(expands ? {
      loadDiffFiles: async (d: FileDiffMetadata) => {
        const c = await canLoad.current!();
        return { oldFile: { name: d.prevName ?? d.name, contents: c.before ?? '' }, newFile: { name: d.name, contents: c.after ?? '' } };
      },
    } : {}),
    onPostRender: () => { cancelAnimationFrame(draw.current); draw.current = requestAnimationFrame(repaint); },
  }), [split, wrap, lh, whole !== null, expands, onCompose !== null, repaint]);

  const lineElement = useCallback((s: Spot) => {
    if (!box.current) return null;
    for (const root of shadows(box.current)) {
      for (const el of root.querySelectorAll(`[data-line="${s.line}"]`)) if (spotOfLine(el).side === s.side) return el;
      // An unchanged line is one element in the unified view, whichever side is asked for.
      if (s.side === 'old') for (const el of root.querySelectorAll(`[data-alt-line="${s.line}"]`)) if (!el.getAttribute('data-line-type')!.startsWith('change')) return el;
    }
    return null;
  }, []);
  useImperativeHandle(ref, () => ({
    reveal(s, how = 'smooth') {
      view.current?.scrollTo({ type: 'line', id, lineNumber: s.line, side: sideOf[s.side], align: 'center', behavior: how === 'smooth' && !reduced() ? 'smooth' : 'instant' });
    },
    top() {
      const el = box.current;
      if (!el) return null;
      const y = el.getBoundingClientRect().top;
      for (const root of shadows(el)) {
        for (const line of root.querySelectorAll('[data-line]')) {
          const r = line.getBoundingClientRect();
          if (r.bottom > y + 1) return { ...spotOfLine(line), offset: r.top - y };
        }
      }
      return null;
    },
    restore(s) { view.current?.scrollTo({ type: 'line', id, lineNumber: s.line, side: sideOf[s.side], align: 'start', offset: s.offset, behavior: 'instant' }); },
    lineElement,
    scroller: () => box.current,
  }), [id, lineElement]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.addEventListener('pointermove', onMove);
    return () => el.removeEventListener('pointermove', onMove);
  }, [onMove]);
  // Every file opens where you left it.
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = scrolls.get(id) ?? 0;
    // A scroll that is still moving belongs to the file it was started in.
    return () => { if (el) view.current?.scrollTo({ type: 'position', position: el.scrollTop, behavior: 'instant' }); };
  }, [id]);

  if (!fileDiff) return <p className={css.plain}>This change cannot be shown.</p>;
  return (
    <CodeView<Meta, undefined> ref={view} containerRef={box} className={css.code!} items={item} options={options}
      selectedLines={glow ? { id, range: { start: glow.from.line, end: glow.to, side: sideOf[glow.from.side], endSide: sideOf[glow.from.side] } } : null}
      onScroll={(top) => { scrolls.set(id, top); onScroll(); }}
      renderAnnotation={(...args) => renderNotes(args[0].metadata as Meta)}
      renderGutterUtility={(hovered) => (
        <button type="button" className={css.plus} tabIndex={-1} aria-label="Comment on this line" onClick={(e) => {
          e.stopPropagation();
          const h = hovered();
          if (h) compose.current?.({ side: 'side' in h && h.side === 'deletions' ? 'old' : 'new', line: h.lineNumber });
        }}><Icon name="plus" size={10} width={1.8} /></button>
      )} />
  );
}

/** The lines that can hold a note, for keyboard use. */
export const step = (lines: Line[], from: Spot | null, by: number): Spot | null => {
  if (!lines.length) return null;
  const at = from ? lines.findIndex((l) => (l.new === null ? from.side === 'old' && l.old === from.line : from.side === 'new' && l.new === from.line)) : -1;
  const l = lines[Math.max(0, Math.min(lines.length - 1, at < 0 ? 0 : at + by))]!;
  return l.new === null ? { side: 'old', line: l.old! } : { side: 'new', line: l.new };
};
