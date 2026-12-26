import { useEffect, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react';
import { Menu } from '@base-ui/react/menu';
import type { Person } from '@insight/engine';
import css from './bits.module.css';

const PATHS = {
  review: ['0 0 16 16', 'M2 9.5l2-6h8l2 6v3.5H2zM2 9.5h3.5l1 1.5h3l1-1.5H14'],
  waiting: ['0 0 16 16', 'M8 4.5V8l2.3 1.5M13.7 8A5.7 5.7 0 112.3 8a5.7 5.7 0 0111.4 0z'],
  merged: ['0 0 16 16', 'M6 3.8a1.6 1.6 0 11-3.2 0a1.6 1.6 0 013.2 0zM6 12.2a1.6 1.6 0 11-3.2 0a1.6 1.6 0 013.2 0zM13.2 9.4a1.6 1.6 0 11-3.2 0a1.6 1.6 0 013.2 0zM4.4 5.4v5.2M4.4 5.4c.3 2.5 2 4 5.6 4'],
  team: ['0 0 16 16', 'M8 5a2.2 2.2 0 11-4.4 0A2.2 2.2 0 018 5zM1.8 13c.2-2.7 1.7-4 4-4s3.8 1.3 4 4M10.5 3.1a2.2 2.2 0 010 3.9M11.8 9.4c1.4.5 2.2 1.7 2.4 3.6'],
  shield: ['0 0 16 16', 'M8 1.8l5 1.9v4c0 3-2 5.2-5 6.5-3-1.3-5-3.5-5-6.5v-4z'],
  filter: ['0 0 16 16', 'M2.5 4h11M4.5 8h7M6.5 12h3'],
  settings: ['0 0 16 16', 'M2 4.5h6.5M12.5 4.5H14M2 11.5h1.5M7.5 11.5H14M12.5 4.5a2 2 0 11-4 0a2 2 0 014 0zM7.5 11.5a2 2 0 11-4 0a2 2 0 014 0z'],
  search: ['0 0 16 16', 'M12 7A5 5 0 112 7a5 5 0 0110 0zM11 11l4 4'],
  approvals: ['0 0 14 14', 'M8 4.2a2.5 2.5 0 11-5 0a2.5 2.5 0 015 0zM1 12.2c.3-2.8 2-4.2 4.5-4.2 1 0 1.9.2 2.6.7M8.3 11l1.5 1.5 3-3.3'],
  pass: ['0 0 14 14', 'M12.5 7a5.5 5.5 0 11-11 0a5.5 5.5 0 0111 0zM4.5 7.2l1.8 1.8 3.2-3.7'],
  fail: ['0 0 14 14', 'M12.5 7a5.5 5.5 0 11-11 0a5.5 5.5 0 0111 0zM5 5l4 4M9 5l-4 4'],
  warn: ['0 0 14 14', 'M12.5 7a5.5 5.5 0 11-11 0a5.5 5.5 0 0111 0zM7 4v3.5M7 9.6v.3'],
  info: ['0 0 14 14', 'M12.5 7a5.5 5.5 0 11-11 0a5.5 5.5 0 0111 0zM7 6.5v3.2M7 4.1v.3'],
  run: ['0 0 14 14', 'M12.5 7a5.5 5.5 0 11-11 0a5.5 5.5 0 0111 0zM7 4v3l2 1.3'],
  walk: ['0 0 14 14', 'M4 3a1.5 1.5 0 11-3 0a1.5 1.5 0 013 0zM13 11a1.5 1.5 0 11-3 0a1.5 1.5 0 013 0zM4 3h5a2 2 0 010 4H5a2 2 0 000 4h5'],
  busy: ['0 0 14 14', 'M7 1.5a5.5 5.5 0 105.5 5.5'],
  back: ['0 0 18 18', 'M11 3L5 9l6 6'],
  check: ['0 0 14 14', 'M2.5 7.5l3 3 6-7'],
  minus: ['0 0 14 14', 'M3.5 7h7'],
  cross: ['0 0 14 14', 'M4 4l6 6M10 4l-6 6'],
  close: ['0 0 12 12', 'M2 2l8 8M10 2l-8 8'],
  plus: ['0 0 10 10', 'M5 1v8M1 5h8'],
  down: ['0 0 10 10', 'M2 3.5l3 3 3-3'],
  right: ['0 0 10 10', 'M3.5 2l3 3-3 3'],
  prev: ['0 0 12 12', 'M2 8l4-4 4 4'],
  next: ['0 0 12 12', 'M2 4l4 4 4-4'],
  arrowUp: ['0 0 10 10', 'M5 8.7V1.5M2 4.4l3-3 3 3'],
  arrowDown: ['0 0 10 10', 'M5 1.3v7.2M2 5.6l3 3 3-3'],
  columns: ['0 0 14 14', 'M1.5 2.5h11v9h-11zM5.2 2.5v9M8.8 2.5v9'],
  panel: ['0 0 14 14', 'M1.5 2.5h11v9h-11zM8.6 2.5v9'],
  unified: ['0 0 14 14', 'M2 3h10M2 7h10M2 11h10'],
  split: ['0 0 14 14', 'M1.5 2.5h11v9h-11zM7 2.5v9'],
  edit: ['0 0 14 14', 'M2 12l.7-3L9.5 2.2l2.3 2.3L5 11.3z'],
  comment: ['0 0 14 14', 'M2 2.5h10v7H6.5L4 12V9.5H2z'],
  unresolved: ['0 0 14 14', 'M2 2.5h10v7H6.5L4 12V9.5H2zM7 4.5v2M7 7.6v.3'],
  hidden: ['0 0 14 14', 'M2 2.5h10v7H6.5L4 12V9.5H2zM1.5 1l11 11.5'],
  folder: ['0 0 14 14', 'M1.5 3h4l1.5 1.5h5.5v7h-11z'],
  file: ['0 0 14 14', 'M3 1.5h5l3 3v8H3zM8 1.5v3h3'],
  revisions: ['0 0 14 14', 'M9 7a2 2 0 11-4 0a2 2 0 014 0zM7 5V1.5M7 9v3.5'],
  spark: ['0 0 14 14', 'M7 1.5l1.4 4.1L12.5 7 8.4 8.4 7 12.5 5.6 8.4 1.5 7l4.1-1.4z'],
  send: ['0 0 16 16', 'M8 14V3M3.5 7.5L8 3l4.5 4.5'],
  stop: ['0 0 16 16', 'M4.5 4.5h7v7h-7z'],
  dots: ['0 0 16 16', 'M4 8a1 1 0 11-2 0a1 1 0 012 0zM9 8a1 1 0 11-2 0a1 1 0 012 0zM14 8a1 1 0 11-2 0a1 1 0 012 0z'],
  undo: ['0 0 14 14', 'M5 2.5L2 5.5l3 3M2 5.5h6.5a3 3 0 010 6H6'],
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 14, width = 1.4, className, fill }: { name: IconName; size?: number; width?: number; className?: string | undefined; fill?: boolean }) {
  const [box, d] = PATHS[name];
  return (
    <svg width={size} height={size} viewBox={box} fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={width} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  );
}

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
export function Avatar({ person, size }: { person: Person; size: number }) {
  if (person.avatar) return <img className={css.avatar} src={person.avatar} width={size} height={size} alt="" draggable={false} />;
  return <span className={css.letters} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">{initials(person.name)}</span>;
}
export function AiMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="var(--hl)" /><path d="M12 6l1.6 4.4L18 12l-4.4 1.6L12 18l-1.6-4.4L6 12l4.4-1.6z" fill="var(--amber)" /></svg>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'quiet' };
export function Button({ kind, className = '', ...rest }: ButtonProps) {
  return <button type="button" className={`${css.btn} ${kind ? css[kind] : ''} ${className}`} {...rest} />;
}
export function Close({ label = 'Close', onClick }: { label?: string; onClick(): void }) {
  return <button type="button" className={css.x} aria-label={label} title="Close" onClick={onClick}><Icon name="close" size={11} width={1.6} /></button>;
}
export function Segments<T extends string>({ label, items, value, onPick }: { label: string; items: readonly (readonly [T, string])[]; value: T; onPick(v: T): void }) {
  return (
    <div className={css.seg} role="group" aria-label={label}>
      {items.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>)}
    </div>
  );
}
export function ChipTag({ name, value, onEdit, onDrop }: { name: string; value: string; onEdit?: () => void; onDrop(): void }) {
  const text = <><b>{name}:</b> <i>{value}</i></>;
  return (
    <span className={css.chip}>
      {onEdit ? <button type="button" title="Change this filter" onClick={onEdit}>{text}</button> : <span>{text}</span>}
      <button type="button" className={css.x} aria-label={`Remove ${name} ${value}`} onClick={onDrop}><Icon name="close" size={9} width={1.8} /></button>
    </span>
  );
}
export function SearchButton({ onClick, className = '' }: { onClick(): void; className?: string | undefined }) {
  return <button type="button" className={`${css.search} ${className}`} title="Search  ⌘J" onClick={onClick}><Icon name="search" size={13} width={1.6} /><span>Search, or type @ to filter</span><kbd>⌘J</kbd></button>;
}

export type Choice<T extends string> = { value: T; label: string; tip?: string; icon?: IconName; disabled?: boolean };
/** A button that shows the current choice and opens a menu to change it. */
export function ChoiceMenu<T extends string>({ label, choices, value, onPick, className, labelClass, text, align = 'end', note }: { text?: string; align?: 'start' | 'end'; note?: string | undefined; label: string; choices: Choice<T>[]; value: T; onPick(v: T): void; className?: string | undefined; labelClass?: string | undefined }) {
  const now = choices.find((c) => c.value === value) ?? choices[0]!;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={`${css.btn} ${className ?? ''}`} aria-label={`${label}: ${text ?? now.label}`} title={now.label}>
        {now.icon && <Icon name={now.icon} width={1.3} />}<span className={labelClass}>{text ?? now.label}</span><Icon name="down" size={9} width={1.5} className={labelClass} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={css.menuTop} align={align} sideOffset={6} collisionPadding={8}>
          <Menu.Popup className={css.menu} style={choices.some((c) => c.tip) ? undefined : { width: 'max(168px, var(--anchor-width))' }}>
            <Menu.RadioGroup value={value} onValueChange={(v) => onPick(v as T)}>
              {choices.map((c) => (
                <Menu.RadioItem key={c.value} value={c.value} className={css.item} closeOnClick disabled={c.disabled ?? false}>
                  {c.icon && <Icon name={c.icon} width={1.3} />}
                  <span style={{ flex: 1, minWidth: 0, opacity: c.disabled ? .6 : 1 }}><b>{c.label}</b>{c.tip && <small>{c.tip}</small>}</span>
                  <Icon name="check" size={13} width={1.8} className={`${css.tick} ${c.value === value ? '' : 'sr'}`} />
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {note && <p className={css.note}>{note}</p>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
export function ActionMenu({ trigger, label, className, items }: { trigger: ReactNode; label: string; className?: string | undefined; items: { label: string; onPick(): void }[] }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={className} aria-label={label} title={label}>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={css.menuTop} align="start" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className={css.menu} style={{ width: 160 }}>
            {items.map((i) => <Menu.Item key={i.label} className={css.item} onClick={i.onPick}><b>{i.label}</b></Menu.Item>)}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Marks parts of a text: [start, end) pairs in order. */
export function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    if (s < at) continue;
    out.push(text.slice(at, s), <mark key={s} className={css.mark}>{text.slice(s, e)}</mark>);
    at = e;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
export function wordRanges(text: string, query: string): [number, number][] {
  const low = text.toLowerCase();
  const out: [number, number][] = [];
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) out.push([i, i + w.length]);
  }
  return out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
}

export function Empty({ title, children }: { title?: string; children: ReactNode }) {
  return <div className={css.state} role="status">{title && <h2>{title}</h2>}{children}</div>;
}
/** How much of something is there, as a circle that fills. */
export function Ring({ part, tone = 'var(--addink)' }: { part: number; tone?: string }) {
  const around = 2 * Math.PI * 5.5;
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" fill="none" strokeWidth={1.4} aria-hidden="true"><circle cx="7" cy="7" r="5.5" stroke="var(--line2)" />
      {part > 0 && <circle cx="7" cy="7" r="5.5" stroke={tone} strokeLinecap="round" strokeDasharray={`${part * around} ${around}`} transform="rotate(-90 7 7)" />}</svg>
  );
}
export const Spinner = ({ size = 13 }: { size?: number }) => <Icon name="busy" size={size} width={1.6} className="spin" />;

// ---- Time ----

const tick = new Set<() => void>();
setInterval(() => { for (const t of tick) t(); }, 30_000);
let minute = Date.now();
setInterval(() => { minute = Date.now(); }, 30_000);
/** "Just now" in the middle of a sentence. */
export const agoIn = (iso: string | number) => ago(iso, true).replace(/^[JY]/, (c) => c.toLowerCase()).replace(/^(?=[A-Z])/, 'on ');
/** Names in a sentence, with you at the end. */
export const namesOf = (people: Person[], me: string | undefined) => {
  const all = [...people.filter((p) => p.id !== me).map((p) => p.name), ...(people.some((p) => p.id === me) ? ['you'] : [])];
  const text = all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0] ?? '';
  return text === 'you' ? 'You' : text;
};
/** Draws again as time passes. */
export function useClock() {
  return useSyncExternalStore((f) => { tick.add(f); return () => { tick.delete(f); }; }, () => minute);
}
export function ago(iso: string | number, long = false) {
  const at = new Date(iso);
  const now = new Date();
  const s = (now.getTime() - at.getTime()) / 1000;
  const tail = long ? ' ago' : '';
  if (s < 60) return long ? 'Just now' : 'Now';
  if (s < 3600) return `${Math.floor(s / 60)} min${tail}`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0 || s < 6 * 3600) return `${Math.floor(s / 3600)} h${tail}`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return at.toLocaleDateString('en', { weekday: long ? 'long' : 'short' });
  return at.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

// ---- Dialogs ----

let open = 0;
export const dialogOpen = () => open > 0;
/** Keeps the keyboard inside a dialog, and gives the focus back afterwards. */
export function useDialog(box: RefObject<HTMLElement | null>, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    open++;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); latest.current(); }
      if (e.key !== 'Tab' || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>('button:not([tabindex="-1"]):not(:disabled), input, textarea, a[href], [tabindex="0"]')];
      const first = all[0];
      const last = all.at(-1);
      if (!first || !last) return;
      const inside = box.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => {
      open--;
      window.removeEventListener('keydown', key);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [box]);
}
export const Veil = ({ onClose, children, top = 72 }: { onClose(): void; children: ReactNode; top?: number }) =>
  <div className={css.veil} style={{ paddingTop: top }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>{children}</div>;
export const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
export { css as bits };
