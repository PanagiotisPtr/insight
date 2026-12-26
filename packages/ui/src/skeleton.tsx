import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import css from './skeleton.module.css';

/** What arrives sooner than this just appears. */
const AFTER_MS = 100;
/** A skeleton that showed stays this long, so that nothing flickers. */
const STAYS_MS = 350;

/** What to draw while something is on its way: nothing yet, its shape, or the thing itself. */
export function useWait(waiting: boolean): 'blank' | 'shape' | 'ready' {
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (waiting === since > 0) return;
    const t = setTimeout(() => setSince(waiting ? performance.now() : 0), waiting ? AFTER_MS : Math.max(0, STAYS_MS - (performance.now() - since)));
    return () => clearTimeout(t);
  }, [waiting, since]);
  return since > 0 ? 'shape' : waiting ? 'blank' : 'ready';
}

// However many shapes are on screen, "Loading" is said once.
let count = 0;
const tell = new Set<() => void>();
const change = (by: number) => { count += by; for (const t of tell) t(); };
export function Loading() {
  const on = useSyncExternalStore((f) => { tell.add(f); return () => { tell.delete(f); }; }, () => count > 0);
  return <div className="sr" role="status">{on ? 'Loading' : ''}</div>;
}

/** Holds bones. Takes the room of what is coming, also before the bones show. */
export function Shape({ on = true, className = '', children }: { on?: boolean; className?: string | undefined; children: ReactNode }) {
  useEffect(() => { if (!on) return; change(1); return () => change(-1); }, [on]);
  return <div className={`${css.box} ${className}`} data-bones={on || undefined} aria-hidden="true">{children}</div>;
}
/** Stands for some words, as high as they will be. */
export const Bone = ({ w }: { w: number | string }) => <i className={css.bone} style={{ width: w }}>{'\u00a0'}</i>;
export const Block = ({ w, h, round }: { w: number | string; h: number; round?: number | string }) => <i className={css.block} style={{ width: w, height: h, borderRadius: round ?? 4 }} />;

const some = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Widths that look like words, and are the same every time. */
const width = (i: number, from: number, to: number) => from + ((i * 37 + 13) % 29) / 28 * (to - from);

export const TreeBones = ({ on }: { on: boolean }) => (
  <>
    <Shape on={on} className={css.treeTop}><Bone w={92} /></Shape>
    <Shape on={on} className={css.tree}>{some(9).map((i) => <div key={i} style={{ paddingLeft: 22 + [0, 14, 28, 28, 14, 28, 28, 28, 0][i]! }}><Block w={14} h={14} /><Bone w={width(i, 50, 104)} /></div>)}</Shape>
  </>
);
/** A file: its header, and then its lines. */
export const CodeBones = ({ on }: { on: boolean }) => (
  <Shape on={on} className={css.code}><div className={css.file}><Block w={14} h={14} /><Bone w={220} /><i /><Bone w={64} /></div>{some(40).map((i) => <div key={i}><span><Bone w={16} /></span><span style={{ paddingLeft: 18 + [0, 16, 16, 32, 32, 16, 0][i % 7]! }}>{i % 7 !== 6 && <Bone w={width(i, 90, 420)} />}</span></div>)}</Shape>
);
export const TalkBones = ({ on, n = 4 }: { on: boolean; n?: number }) => (
  <Shape on={on} className={css.panel}>{some(n).map((i) => <div key={i} className={css.talk}><Block w={24} h={24} round="50%" /><div><div><Bone w={width(i, 90, 150)} /></div><div><Bone w="92%" /></div><div><Bone w={`${width(i, 35, 75)}%`} /></div></div></div>)}</Shape>
);
export const ProseBones = ({ on, n = 3, className }: { on: boolean; n?: number; className?: string | undefined }) => (
  <Shape on={on} className={`${css.prose} ${className ?? ''}`}>{some(n).map((i) => <div key={i}><Bone w={i === n - 1 ? '55%' : `${width(i, 88, 100)}%`} /></div>)}</Shape>
);
