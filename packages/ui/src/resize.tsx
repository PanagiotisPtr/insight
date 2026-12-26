import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import css from './resize.module.css';

/** Everything on screen whose size can be dragged, in pixels. Table columns are in here too. */
const SIZES = {
  side: { start: 220, min: 168, max: 360 }, preview: { start: 380, min: 300, max: 640 },
  files: { start: 248, min: 168, max: 520 }, panel: { start: 360, min: 280, max: 720 }, bottom: { start: 280, min: 140, max: 640 },
  story: { start: 520, min: 340, max: 900 }, settings: { start: 200, min: 160, max: 320 },
} satisfies Record<string, Range>;
type Range = { start: number; min: number; max: number };
export type SizeName = keyof typeof SIZES;

const KEY = 'sizes';
const read = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>; } catch { return {}; } };
let kept = read();
const root = () => document.documentElement.style;
const property = (name: string) => `--size-${name}`;
const show = (name: string, px: number) => root().setProperty(property(name), `${px}px`);
/** For a style: `width: size('files')`. A drag only changes this variable, so nothing has to be drawn again by React. */
export const size = (name: SizeName) => `var(${property(name)}, ${SIZES[name].start}px)`;
for (const [name, px] of Object.entries(kept)) show(name, px);

export function resetSizes() {
  for (const name of Object.keys(kept)) root().removeProperty(property(name));
  kept = {};
  localStorage.removeItem(KEY);
}
function keep(name: string, px: number | null) {
  if (px === null) { delete kept[name]; root().removeProperty(property(name)); } else { kept[name] = px; show(name, px); }
  localStorage.setItem(KEY, JSON.stringify(kept));
}

/**
 * The border you drag. It goes inside the box it resizes, which needs `position: relative`, and `edge` is the side of that box it sits on.
 * Double-click goes back to the size it started with, and the arrow keys work when it has the focus.
 */
export function Resizer({ name, edge, label, range = SIZES[name as SizeName], style }: { name: SizeName | `col-${string}`; edge: 'left' | 'right' | 'top'; label: string; range?: Range; style?: CSSProperties }) {
  const from = useRef<{ at: number; px: number; now: number } | null>(null);
  const flat = edge === 'top';
  const grow = edge === 'right' ? 1 : -1;
  const box = (el: Element) => { const r = el.parentElement!.getBoundingClientRect(); return Math.round(flat ? r.height : r.width); };
  const fit = (px: number) => Math.round(Math.max(range.min, Math.min(range.max, px)));
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const px = box(e.currentTarget);
    from.current = { at: flat ? e.clientY : e.clientX, px, now: px };
    document.documentElement.dataset.sizing = flat ? 'row' : 'col';
  };
  const move = (e: PointerEvent) => {
    const f = from.current;
    if (!f) return;
    f.now = fit(f.px + ((flat ? e.clientY : e.clientX) - f.at) * grow);
    show(name, f.now);
  };
  const up = () => {
    const f = from.current;
    from.current = null;
    delete document.documentElement.dataset.sizing;
    if (f && f.now !== f.px) keep(name, f.now);
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === (flat ? 'ArrowUp' : 'ArrowRight') ? 1 : e.key === (flat ? 'ArrowDown' : 'ArrowLeft') ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    keep(name, fit(box(e.currentTarget) + by * (flat ? 1 : grow) * (e.shiftKey ? 48 : 12)));
  };
  return (
    <div className={css.grip} data-edge={edge} role="separator" tabIndex={0} aria-orientation={flat ? 'horizontal' : 'vertical'} aria-label={label} aria-valuemin={range.min} aria-valuemax={range.max} aria-valuenow={kept[name] ?? range.start} title="Drag to resize. Double-click to reset." style={style}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); keep(name, null); }} />
  );
}
