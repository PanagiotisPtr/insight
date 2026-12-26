import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HoverCard, Side } from '@insight/engine';
import { call } from '../engine.ts';
import { Md, type FileRef } from '../md.tsx';
import css from './hover.module.css';
import { spotOfLine } from './marks.ts';

export type Word = { path: string; text: string; side: Side; line: number; start: number; end: number; rect: DOMRect };
type Shown = { word: Word; card: HoverCard };
const WORD = /[\p{L}\p{N}_$]+/gu;

function wordRect(line: Element, start: number, end: number): DOMRect | null {
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let begun = false;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!begun && start < at + n.length) { range.setStart(n, start - at); begun = true; }
    if (begun && end <= at + n.length) { range.setEnd(n, end - at); return range.getBoundingClientRect(); }
    at += n.length;
  }
  return null;
}
/** The words of a line that could have a card. */
export const wordsOf = (line: Element, path: string): Word[] => [...(line.textContent ?? '').matchAll(WORD)].filter((m) => !/^\d/.test(m[0])).flatMap((m) => {
  const rect = wordRect(line, m.index, m.index + m[0].length);
  return rect ? [{ path, text: m[0], ...spotOfLine(line), start: m.index, end: m.index + m[0].length, rect }] : [];
});
function wordAt(e: PointerEvent, path: string): Word | null {
  const line = e.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-line'));
  if (!line) return null;
  return wordsOf(line, path).find((w) => e.clientX >= w.rect.left && e.clientX <= w.rect.right && e.clientY >= w.rect.top && e.clientY <= w.rect.bottom) ?? null;
}

/** Asks for a card after the pointer rests on a word, and takes the question back when it moves on. */
export function useHover(enabled: boolean, pull: string, revision: string, base: string | null = null) {
  const [shown, setShown] = useState<Shown | null>(null);
  /** The words of each file that have a card. */
  const [known, setKnown] = useState<Map<string, Set<string>>>(new Map());
  const cards = useRef(new Map<string, HoverCard | null>());
  const now = useRef<{ key: string; timer: ReturnType<typeof setTimeout> | undefined; control: AbortController | null }>({ key: '', timer: undefined, control: null });
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);

  const forget = useCallback(() => {
    clearTimeout(now.current.timer);
    now.current.control?.abort();
    now.current = { key: '', timer: undefined, control: null };
  }, []);
  const hide = useCallback(() => { forget(); clearTimeout(leaving.current); setShown(null); }, [forget]);
  useEffect(() => { cards.current.clear(); setKnown(new Map()); hide(); }, [pull, base, revision, hide]);
  useEffect(() => hide, [hide]);

  const ask = useCallback((w: Word, wait: number) => {
    const key = `${w.path}\n${w.side}:${w.line}:${w.start}`;
    clearTimeout(leaving.current);
    if (now.current.key === key) return;
    forget();
    if (!enabled) return;
    now.current.key = key;
    const show = (card: HoverCard | null) => {
      cards.current.set(key, card);
      if (now.current.key !== key) return;
      if (card) setKnown((k) => (k.get(w.path)?.has(w.text) ? k : new Map(k).set(w.path, new Set(k.get(w.path)).add(w.text))));
      setShown(card && { word: w, card });
    };
    now.current.timer = setTimeout(() => {
      const have = cards.current.get(key);
      if (have !== undefined) return show(have);
      const control = now.current.control = new AbortController();
      call('hover', { id: pull, path: w.path, line: w.line, column: w.start + 1, text: w.text, ...(base && w.side === 'old' ? { side: 'new', revision: base } : { side: w.side, revision }) }, control.signal).then(show, () => {});
    }, wait);
  }, [enabled, pull, base, revision, forget]);
  const leave = useCallback(() => {
    forget();
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => setShown(null), 220);
  }, [forget]);
  const onMove = useCallback((e: PointerEvent, path: string) => {
    if (e.buttons) return hide();
    const w = wordAt(e, path);
    if (w) ask(w, 90); else if (now.current.key) leave();
  }, [ask, leave, hide]);
  return { shown, known, ask, hide, leave, onMove, stay: () => clearTimeout(leaving.current) };
}

/** Sits above or below the word, never on it. */
export function HoverPop({ shown, hidden, onStay, onLeave, onRef }: { shown: Shown; hidden: string[]; onStay(): void; onLeave(): void; onRef(r: FileRef): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const { rect } = shown.word;
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect();
    const above = rect.top - height - 6;
    const below = rect.bottom + 6;
    setAt({ left: Math.max(8, Math.min(rect.left, innerWidth - width - 8)), top: above >= 56 ? above : below });
  }, [shown, rect]);
  const rows = shown.card.rows.filter((r) => !r.source || !hidden.includes(r.source));
  return (
    <div ref={box} className={css.pop} role="tooltip" style={at ?? { left: 0, top: 0, visibility: 'hidden' }} onPointerEnter={onStay} onPointerLeave={onLeave}>
      {shown.card.title && <div className={css.sig}>{shown.card.title}</div>}
      {shown.card.body && <div className={css.doc}><Md text={shown.card.body} onRef={onRef} /></div>}
      {rows.map((r, i) => (
        <div key={i} className={css.row}>
          {r.target ? <button type="button" onClick={() => onRef({ path: r.target!.path, from: r.target!.line, to: r.target!.endLine ?? r.target!.line })}>{r.label}</button> : <b>{r.label}</b>}<span>{r.value}</span>
        </div>
      ))}
    </div>
  );
}
