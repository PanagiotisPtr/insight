import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import css from './resize.module.css';

/** The areas whose size can be dragged, in pixels. Table columns keep theirs here too, as `col-<name>`. */
const SIZES = {
  side: { start: 220, min: 168, max: 360 }, preview: { start: 360, min: 300, max: 640 },
  files: { start: 248, min: 168, max: 520 }, panel: { start: 360, min: 280, max: 720 }, bottom: { start: 280, min: 140, max: 640 },
  story: { start: 520, min: 340, max: 900 }, settings: { start: 200, min: 160, max: 320 }, sample: { start: 440, min: 320, max: 640 },
} satisfies Record<string, { start: number; min: number; max: number }>;
export type SizeName = keyof typeof SIZES;

const KEY = 'sizes';
const read = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>; } catch { return {}; } };
let kept = read();
const property = (name: string) => `--size-${name}`;
/** Changes only a CSS variable, so nothing has to be drawn again by React during a drag. */
export const showSize = (name: string, px: number) => document.documentElement.style.setProperty(property(name), `${px}px`);
export const keptSize = (name: string): number | undefined => kept[name];
/** Remembers sizes for the next start. Null goes back to the size it started with. */
export function keepSizes(sizes: Record<string, number | null>) {
  for (const [name, px] of Object.entries(sizes)) {
    if (px === null) { delete kept[name]; document.documentElement.style.removeProperty(property(name)); } else { kept[name] = px; showSize(name, px); }
  }
  localStorage.setItem(KEY, JSON.stringify(kept));
}
export const resetSizes = () => keepSizes(Object.fromEntries(Object.keys(kept).map((name) => [name, null])));
for (const [name, px] of Object.entries(kept)) showSize(name, px);

/** For a style: `width: size('files')`. */
export const size = (name: SizeName) => `var(${property(name)}, ${SIZES[name].start}px)`;

/** Follows a drag from press to release, wherever the pointer goes. `start` returns what to do with each distance, and at the end. */
export function useDrag(flat: boolean, start: (el: HTMLElement) => { move(by: number): void; end(): void }) {
  const drag = useRef<{ at: number; move(by: number): void; end(): void } | null>(null);
  const at = (e: PointerEvent) => (flat ? e.clientY : e.clientX);
  const up = () => {
    const d = drag.current;
    drag.current = null;
    delete document.documentElement.dataset.sizing;
    d?.end();
  };
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { at: at(e), ...start(e.currentTarget) };
      document.documentElement.dataset.sizing = flat ? 'row' : 'col';
    },
    onPointerMove(e: PointerEvent) { const d = drag.current; d?.move(at(e) - d.at); },
    onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up,
  };
}
/** Which way an arrow key moves a border: 0 when it does not. */
export function arrow(e: KeyboardEvent, flat: boolean) {
  const by = e.key === (flat ? 'ArrowDown' : 'ArrowRight') ? 1 : e.key === (flat ? 'ArrowUp' : 'ArrowLeft') ? -1 : 0;
  if (!by) return 0;
  e.preventDefault();
  e.stopPropagation();
  return by * (e.shiftKey ? 48 : 12);
}
export const GRIP = css.grip!;
export const GRIP_TIP = 'Drag to resize. Double-click to reset.';

/**
 * The border you drag. It goes inside the box it resizes, which needs `position: relative`, and `edge` is the side of that box it sits on.
 * Double-click goes back to the size it started with, and the arrow keys work when it has the focus.
 */
export function Resizer({ name, edge, label, style }: { name: SizeName; edge: 'left' | 'right' | 'top'; label: string; style?: CSSProperties }) {
  const { min, max, start } = SIZES[name];
  const flat = edge === 'top';
  const grow = edge === 'right' ? 1 : -1;
  const now = (el: Element) => { const r = el.parentElement!.getBoundingClientRect(); return Math.round(flat ? r.height : r.width); };
  const fit = (px: number) => Math.round(Math.max(min, Math.min(max, px)));
  const drag = useDrag(flat, (el) => {
    const from = now(el);
    let px = from;
    return { move: (by) => { px = fit(from + by * grow); showSize(name, px); }, end: () => { if (px !== from) keepSizes({ [name]: px }); } };
  });
  return (
    <div className={css.grip} data-edge={edge} role="separator" tabIndex={0} aria-orientation={flat ? 'horizontal' : 'vertical'} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={kept[name] ?? start} title={GRIP_TIP} style={style}
      {...drag} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); keepSizes({ [name]: null }); }}
      onKeyDown={(e) => { const by = arrow(e, flat); if (by) keepSizes({ [name]: fit(now(e.currentTarget) + by * grow) }); }} />
  );
}
