import { useEffect, useLayoutEffect, useReducer, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import type { AnswerState, Live } from '@insight/engine';
import { Icon } from './bits.tsx';
import { useAnswer } from './live.ts';
import { Md, type FileRef } from './md.tsx';
import css from './ai.module.css';

/** An answer that says nothing for this long has paused. */
const PAUSED_MS = 1000;
/** From here on it says how long it has been quiet. */
const LONG_MS = 10_000;

// Screen readers hear when an answer begins and ends, and not every word of it.
let said = '';
const hears = new Set<() => void>();
const say = (text: string) => { said = text; for (const f of hears) f(); };
export function Said() {
  const text = useSyncExternalStore((f) => { hears.add(f); return () => { hears.delete(f); }; }, () => said);
  return <div className="sr" role="status">{text}</div>;
}

const long = (ms: number) => { const s = Math.floor(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };

/** What the AI is doing while there are no new words. It keeps its line, so that nothing moves when it comes and goes. */
function Sign({ live, what }: { live: Live; what: string }) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const quiet = Math.max(0, Date.now() - live.heard);
  useEffect(() => {
    const next = quiet < PAUSED_MS && live.phase === 'writing' ? PAUSED_MS - quiet : quiet < LONG_MS ? LONG_MS - quiet : 1000 - (quiet % 1000);
    const t = setTimeout(again, next + 5);
    return () => clearTimeout(t);
  });
  const mode = live.phase !== 'writing' ? live.phase : quiet >= PAUSED_MS ? 'paused' : 'writing';
  return (
    <div className={css.sign} data-mode={mode} data-heard={live.heard} data-testid="ai-sign" aria-hidden={mode === 'writing' || undefined}>
      {mode === 'waiting' && <><i className={css.ring} /><span>Waiting for the {what}</span></>}
      {mode === 'thinking' && <><Icon name="spark" size={14} width={1.3} className={css.spark} /><span className={css.shine}>{live.status || 'Thinking'}</span></>}
      {mode === 'paused' && <><i className={css.dots}><b /><b /><b /></i><span>Waiting for more</span></>}
      {mode !== 'writing' && quiet >= LONG_MS && <time>{long(quiet)}</time>}
    </div>
  );
}

/** Text from the AI, in whatever state it is. The chat, a note, a walkthrough and a summary all use this. */
export function AiText({ what, state, text: stored, live: first, onRef, onRetry, blocked, children, className }: {
  what: 'answer' | 'walkthrough' | 'summary'; state: AnswerState; text: string; live: Live | undefined; onRef?: ((r: FileRef) => void) | undefined;
  onRetry(): void; blocked: boolean; /** More to do after it stopped or failed. */ children?: ReactNode; className?: string;
}) {
  const now = useAnswer(state === 'streaming' ? first?.key : undefined, (n) => n);
  const streaming = state === 'streaming';
  const text = streaming ? now?.text ?? stored : stored;
  const live = now?.live ?? first;
  const was = useRef(state);
  const arrived = useRef(streaming);
  arrived.current ||= streaming;
  useEffect(() => {
    if (streaming) say(`The AI is working on the ${what}`);
    else if (was.current === 'streaming') say(state === 'done' ? `The ${what} is finished` : state === 'stopped' ? 'Stopped' : `The ${what} did not arrive completely`);
    was.current = state;
  }, [state, streaming, what]);
  return (
    <div aria-busy={streaming}>
      {text && <Md text={text} onRef={onRef} live={arrived.current} growing={streaming} partial={state !== 'done'} {...(className === undefined ? {} : { className })} />}
      {streaming && live && <Sign live={live} what={what} />}
      {(state === 'failed' || state === 'stopped') && (
        <div className={css.end} data-tone={state === 'failed' ? 'bad' : undefined}>
          <Icon name={state === 'failed' ? 'warn' : 'stop'} size={14} width={1.5} fill={state === 'stopped'} />
          <span>{state === 'stopped' ? 'Stopped.' : text ? `The ${what} broke off here.` : `The ${what} did not arrive.`}</span>
          <button type="button" disabled={blocked} onClick={onRetry}>Try again</button>
          {children}
        </div>
      )}
    </div>
  );
}

/** Keeps the newest words in view while the reader is at the bottom, and only then. */
export function useFollow(box: RefObject<HTMLElement | null>, on = true) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !on) return;
    const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    // The bottom as it was on screen. Words can arrive between scrolling to it and hearing of that.
    let stuck = near(), last = el.scrollTop, end = el.scrollHeight - el.clientHeight;
    const pin = () => { if (stuck) { el.scrollTop = el.scrollHeight; last = el.scrollTop; } end = el.scrollHeight - el.clientHeight; };
    const scrolled = () => { if (near() || el.scrollTop > end - 24) stuck = true; else if (el.scrollTop < last - 1) stuck = false; last = el.scrollTop; };
    const sizes = new ResizeObserver(pin);
    const watch = () => { sizes.disconnect(); sizes.observe(el); for (const c of el.children) sizes.observe(c); };
    const children = new MutationObserver(watch);
    watch();
    children.observe(el, { childList: true });
    el.addEventListener('scroll', scrolled, { passive: true });
    return () => { sizes.disconnect(); children.disconnect(); el.removeEventListener('scroll', scrolled); };
  }, [box, on]);
}
