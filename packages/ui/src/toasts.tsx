import { useSyncExternalStore } from 'react';
import type { Notice } from '@insight/engine';
import { Close, Icon } from './bits.tsx';
import css from './toasts.module.css';

const STAY = 6000;
let list: Notice[] = [];
let open = false;
let over = false;
let reading: string | null = null;
let state = { list, open };
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const readers = new Set<() => void>();
const changed = () => { state = { list, open }; for (const r of readers) r(); };

/** They close by themselves, but not under the pointer and not while the stack is open. */
function expire(id: string) {
  timers.set(id, setTimeout(() => (over || open || document.hidden ? expire(id) : drop(id)), STAY));
}
function drop(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  list = list.filter((n) => n.id !== id);
  if (!list.length) over = false;
  if (list.length < 2) open = false;
  changed();
}
export function notify(n: Omit<Notice, 'id'> & { id?: string }) {
  if (n.push && n.pullId === reading) return;
  const id = n.id ?? crypto.randomUUID();
  list = [...list.slice(-49), { ...n, id }];
  expire(id);
  changed();
}
/** The pull request that is open now, so what was said about it is no news. */
export function seen(pullId: string | null, review: boolean) {
  reading = review ? pullId : null;
  if (!pullId) return;
  for (const n of list) if (n.pullId === pullId) drop(n.id);
}
const clear = () => {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  list = [];
  open = over = false;
  changed();
};
const flip = () => { open = !open; changed(); };
const ICON = { good: 'pass', bad: 'fail', warn: 'warn', info: 'info' } as const;

export function Toasts({ onOpen }: { onOpen(pullId: string): void }) {
  const s = useSyncExternalStore((f) => { readers.add(f); return () => { readers.delete(f); }; }, () => state);
  const n = s.list.length;
  const behind = Math.min(2, n - 1);
  return (
    <section className={css.all} aria-label="Notifications" onMouseEnter={() => { over = true; }} onMouseLeave={() => { over = false; }} hidden={n === 0}>
      {s.open && <div className={css.bar}><span>{n} notifications</span><button type="button" className={`${css.act} ${css.dim}`} aria-expanded="true" onClick={flip}>Show less</button><button type="button" className={css.act} onClick={clear}>Close all</button></div>}
      {!s.open && behind > 0 && (
        <div className={css.behind} aria-hidden="true" style={{ height: behind * 7 }}>
          {Array.from({ length: behind }, (_, i) => <span key={i} style={{ left: (behind - i) * 9, right: (behind - i) * 9, top: i * 7, background: i === behind - 1 ? 'var(--panel)' : 'var(--sheet)' }} />)}
        </div>
      )}
      <div className={css.list} role="status">
        {(s.open ? s.list : s.list.slice(-1)).map((t) => (
          <div key={t.id} className={css.one}>
            <div className={css.in}>
              <Icon name={ICON[t.tone]} size={16} className={css[t.tone]} />
              {t.pullId
                ? <button type="button" className={css.words} onClick={() => { drop(t.id); onOpen(t.pullId!); }}><b>{t.title}</b><span>{t.text}</span></button>
                : <div className={css.words}><b>{t.title}</b><span>{t.text}</span></div>}
              <Close label={`Close ${t.title}`} onClick={() => drop(t.id)} />
            </div>
            {!s.open && n > 1 && <div className={css.foot}><button type="button" className={css.act} aria-expanded="false" onClick={flip}>Show {n - 1} more</button><button type="button" className={`${css.act} ${css.dim}`} onClick={clear}>Close all</button></div>}
          </div>
        ))}
      </div>
    </section>
  );
}
