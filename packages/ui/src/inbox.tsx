import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Boot, Filter, SavedView, Sort, ViewId } from '@insight/engine';
import type { Nav } from './app.tsx';
import { Bar } from './bar.tsx';
import { ActionMenu, bits, Button, ChipTag, ChoiceMenu, dialogOpen, Empty, Icon, typing, useClock, type IconName } from './bits.tsx';
import { act, useInbox, warm, type Where } from './data.ts';
import { keep, recall } from './keep.ts';
import { Peek, PeekBones } from './peek.tsx';
import { Resizer, size } from './resize.tsx';
import { Bone, Shape, useWait } from './skeleton.tsx';
import { ColumnMenu, firstWay, Head, LABELS, Row, RowBones, STATUS, useLayout, type Wanted } from './table.tsx';
import css from './inbox.module.css';

export type Place = { view: ViewId; filter: Filter | null; selected: string | null };
const VIEWS: Record<ViewId, { short: string; empty: string }> = {
  review: { short: 'Review', empty: 'Nothing needs your review.' }, waiting: { short: 'Waiting', empty: 'Nothing is waiting for its author.' }, merged: { short: 'Merged', empty: 'Nothing has been merged yet.' },
};
const same = (a: Filter | null, b: Filter | null) => JSON.stringify(a) === JSON.stringify(b);
export const filterName = (f: Filter) => [...f.chips.map((c) => c.value), f.text].filter(Boolean).join(', ');
/** Where each list was scrolled to, for coming back from a review. */
const scrolled = new Map<string, number>();
const PAGE = 200;
const NEWEST: Sort = { by: 'updated', down: true };
/** The pointer has to rest on a row this long before the preview follows it. */
const REST_MS = 60;

export function Inbox({ boot, place, setPlace, nav, busy }: { boot: Boot | undefined; place: Place; setPlace: Dispatch<SetStateAction<Place>>; nav: Nav; busy: boolean }) {
  useClock();
  const where: Where = place.filter ? { filter: place.filter } : { view: place.view };
  const mixed = place.filter !== null;
  // Each list is sorted its own way: what waits longest may come first in one, and the newest in another.
  const [sorts, setSorts] = useState(() => recall<Record<string, Sort>>('sort', {}));
  const list = mixed ? 'filter' : place.view;
  const sort = sorts[list] ?? NEWEST;
  const [wanted, setWanted] = useState(() => recall<Wanted>('columns', {}));
  const [preview, setPreview] = useState(() => recall('preview', true));
  const key = JSON.stringify([where, sort]);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [key]);
  const { data, error } = useInbox(where, limit, sort);
  const rows = data?.rows ?? [];
  const saved = place.filter && boot?.saved.find((v) => same(v.filter, place.filter));

  // The selection follows its pull request. When that leaves the list, its neighbor takes over.
  const at = useRef(0);
  const found = rows.findIndex((r) => r.id === place.selected);
  const index = found >= 0 ? found : Math.min(at.current, Math.max(0, rows.length - 1));
  const current = rows[index];
  useEffect(() => { at.current = index; if (current && current.id !== place.selected) setPlace((p) => ({ ...p, selected: current.id })); }, [index, current, place.selected, setPlace]);
  useEffect(() => { if (found < 0 && place.selected === null) at.current = 0; }, [key, found, place.selected]);
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(() => warm(current.id), 80);
    return () => clearTimeout(t);
  }, [current?.id]);

  const scroll = useRef<HTMLDivElement>(null);
  const layout = useLayout(scroll, mixed, wanted);
  const height = (boot?.settings.density === 'relaxed' ? 48 : 40) + (layout.stacked ? 18 : 0);
  const table = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => height, overscan: 12, getItemKey: (i) => rows[i]!.id, initialOffset: () => scrolled.get(key) ?? 0 });
  useLayoutEffect(() => table.measure(), [height, table]);
  // New rows above must not push the rows you are looking at away.
  const anchor = useRef<{ key: string; id: string; offset: number } | null>(null);
  const ids = rows.map((r) => r.id).join('\n');
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scroll.current;
    if (!a || !el || a.key !== key || el.scrollTop < 4) return;
    const i = rows.findIndex((r) => r.id === a.id);
    if (i >= 0 && Math.abs(i * height + a.offset - el.scrollTop) > 1) el.scrollTop = i * height + a.offset;
  }, [ids]);
  const onScroll = () => {
    const el = scroll.current!;
    scrolled.set(key, el.scrollTop);
    const first = Math.floor(el.scrollTop / height);
    if (rows[first]) anchor.current = { key, id: rows[first].id, offset: el.scrollTop - first * height };
    if (data && rows.length < data.total && el.scrollTop + el.clientHeight * 4 > el.scrollHeight) setLimit((n) => Math.min(10_000, Math.max(n, rows.length * 2)));
  };
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scrolled.get(key) ?? 0; }, [key]);

  const rest = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const forget = useCallback(() => { if (rest.current) clearTimeout(rest.current.timer); rest.current = null; }, []);
  useEffect(() => forget, [forget]);
  const select = useCallback((id: string, now = false) => {
    const pick = () => { rest.current = null; setPlace((p) => (p.selected === id ? p : { ...p, selected: id })); };
    if (now) { forget(); return pick(); }
    if (rest.current?.id === id) return;
    forget();
    rest.current = { id, timer: setTimeout(pick, REST_MS) };
  }, [setPlace, forget]);
  useEffect(() => {
    if (busy) return;
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || dialogOpen() || !current) return;
      const on = e.target instanceof HTMLElement ? e.target : null;
      const to = e.key === 'j' || e.key === 'ArrowDown' ? index + 1 : e.key === 'k' || e.key === 'ArrowUp' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
      if (to !== null) {
        if (on?.closest('[role="menu"], [role="separator"]')) return;
        e.preventDefault();
        const next = Math.max(0, Math.min(rows.length - 1, to));
        select(rows[next]!.id, true);
        // The names of the columns cover the first row's height.
        const el = scroll.current!;
        const top = next * height, room = el.clientHeight - HEAD;
        if (top < el.scrollTop) el.scrollTop = top; else if (top + height > el.scrollTop + room) el.scrollTop = top + height - room;
        if ((document.activeElement as HTMLElement | null)?.closest('[data-row]')) requestAnimationFrame(() => scroll.current?.querySelector<HTMLElement>(`[data-on="true"] a`)?.focus({ preventScroll: true }));
      } else if (e.key === 'Enter' && !on?.closest('button, a')) nav.open(current.id);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  const waiting = !data || (rows.length === 0 && boot && (!boot.reviewer || (boot.client.syncing && boot.client.state !== 'offline')));
  const wait = useWait(!!waiting && !error && boot?.client.state !== 'offline');
  const starting = !!waiting || wait !== 'ready';
  const lost = starting && wait === 'ready';
  const setFilter = (f: Filter) => setPlace({ ...place, filter: f.chips.length || f.text ? f : null, selected: null });
  const onSort = (s: Sort) => { const next = { ...sorts, [list]: s }; keep('sort', next); setSorts(next); scrolled.delete(JSON.stringify([where, s])); if (scroll.current) scroll.current.scrollTop = 0; };
  const HEAD = layout.stacked ? 0 : 32;
  const name = place.filter ? (saved ? saved.name : 'Filtered') : STATUS[place.view];
  return (
    <div className={css.app}>
      <Bar nav={nav} search={() => nav.openSearch(place.filter ?? undefined)}><Status boot={boot} onClick={() => nav.go({ at: 'settings', section: 'client' })} /></Bar>
      <div className={css.main}>
        <Side boot={boot} place={place} setPlace={setPlace} nav={nav} />
        <main className={css.list}>
          <div className={css.top}>
            <h2>{name}</h2>
            <span className={css.sum}>{data && !starting ? <>{data.total.toLocaleString('en')}{data.unread > 0 && <i>{data.unread.toLocaleString('en')} new</i>}</> : ''}</span>
            {place.filter && <><Button kind="quiet" className={css.clear} onClick={() => setPlace({ ...place, filter: null, selected: null })}>Clear</Button>{!saved && <SaveView filter={place.filter} />}</>}
            {layout.stacked && <ChoiceMenu label="Sort" className={css.sort} value={sort.by} text={LABELS.find((c) => c.id === sort.by)?.label ?? ''} choices={LABELS.filter((c) => mixed || c.id !== 'status').map((c) => ({ value: c.id, label: c.label }))} onPick={(by) => onSort({ by, down: by === sort.by ? !sort.down : firstWay(by) })} />}
            <button type="button" className={bits.icon} aria-label="Filter" title="Filter  @" onClick={() => nav.openSearch({ chips: place.filter?.chips ?? [], text: `${place.filter?.text ?? ''} @`.trim() })}><Icon name="filter" size={15} width={1.3} /></button>
            {!layout.stacked && <ColumnMenu layout={layout} mixed={mixed} wanted={wanted} onChange={(w) => { keep('columns', w); setWanted(w); }} />}
            <button type="button" className={`${bits.icon} ${css.toggle}`} aria-label="Preview" aria-pressed={preview} title={preview ? 'Hide the preview' : 'Show the preview'} onClick={() => { keep('preview', !preview); setPreview(!preview); }}><Icon name="panel" width={1.3} /></button>
          </div>
          {place.filter && (
            <div className={css.chips}>
              {place.filter.chips.map((c, i) => <ChipTag key={`${c.key} ${c.value}`} name={`@${c.key}`} value={c.value} onDrop={() => setFilter({ ...place.filter!, chips: place.filter!.chips.filter((_, j) => j !== i) })} />)}
              {place.filter.text && <ChipTag name="text" value={place.filter.text} onDrop={() => setFilter({ ...place.filter!, text: '' })} />}
            </div>
          )}
          <div className={css.scroll} ref={scroll} onScroll={onScroll} onMouseLeave={forget} tabIndex={rows.length ? -1 : undefined} style={layout.style}>
            {lost ? <Lost boot={boot} error={error} nav={nav} /> : (
              <div role="table" aria-label={name} aria-rowcount={(data?.total ?? 0) + 1} aria-busy={starting}>
                {!layout.stacked && <Head layout={layout} sort={sort} onSort={onSort} />}
                <div role="rowgroup" style={{ height: rows.length * height, position: 'relative' }}>
                  {!starting && table.getVirtualItems().map((v) => rows[v.index] && <Row key={v.key} row={rows[v.index]!} on={v.index === index} top={v.index * height} index={v.index} layout={layout} select={select} nav={nav} />)}
                  {starting && <RowBones on={wait === 'shape'} layout={layout} height={height} />}
                </div>
                {!starting && !rows.length && <p className={css.none} role="status">{place.filter ? 'No pull requests match.' : VIEWS[place.view].empty}</p>}
              </div>
            )}
          </div>
        </main>
        {preview && !lost && (current || starting) && (
          <aside className={css.peek} style={{ width: size('preview') }} aria-label="Preview">
            {starting ? <PeekBones on={wait === 'shape'} whole /> : <Peek key={current!.id} row={current!} me={boot?.reviewer?.id} nav={nav} />}
            <Resizer name="preview" edge="left" label="Width of the preview" />
          </aside>
        )}
      </div>
    </div>
  );
}

const STATES = { ok: ['good', 'Live'], connecting: ['warn', 'Connecting'], degraded: ['warn', 'Updates are slow'], signedOut: ['bad', 'Signed out'], offline: ['bad', 'Client offline'] } as const;
export function Status({ boot, onClick }: { boot: Boot | undefined; onClick(): void }) {
  const c = boot?.client;
  const [tone, text] = STATES[c?.state ?? 'connecting'];
  const words = c?.state === 'ok' && c.syncing ? 'Getting pull requests' : text;
  return <button type="button" className={css.status} data-tone={tone} title={c?.message ?? (words === 'Live' ? 'Updates arrive by themselves' : words)} aria-label={words === 'Live' ? 'Live updates on' : words} onClick={onClick}><i /><span className={css.live} role="status">{words}</span></button>;
}

function Lost({ boot, error, nav }: { boot: Boot | undefined; error: Error | null; nav: Nav }) {
  if (error) return <Empty title="Your pull requests could not be read"><span>{error.message}</span></Empty>;
  return <Empty title="The client is not running"><span>{boot?.client.message ?? 'Insight keeps trying to start it.'}</span><Button onClick={() => nav.go({ at: 'settings', section: 'client' })}>Client settings</Button></Empty>;
}

const ICONS: Record<string, IconName> = { team: 'team', shield: 'shield' };
function Side({ boot, place, setPlace, nav }: { boot: Boot | undefined; place: Place; setPlace(p: Place): void; nav: Nav }) {
  const [more, setMore] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!more) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMore(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMore(false); };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [more]);
  // Before the first pull requests arrive, a zero would be a guess.
  const wait = useWait(!boot || (!boot.reviewer && boot.client.state !== 'offline'));
  const count = (n: { count: number; unread: number } | undefined) => <span className={css.cnt} data-new={(n?.unread ?? 0) > 0}>{wait === 'ready' ? n?.count.toLocaleString('en') : wait === 'shape' && <Shape><Bone w={16} /></Shape>}</span>;
  return (
    <nav className={css.side} aria-label="Views" ref={box} style={{ '--w': size('side') } as object}>
      <div className={css.sideIn}>
        <div className={css.views}>
          {(Object.keys(VIEWS) as ViewId[]).map((id) => {
            const n = boot?.views.find((v) => v.id === id);
            return (
              <button key={id} type="button" className={css.vw} aria-pressed={!place.filter && place.view === id} title={STATUS[id]} onClick={() => { setMore(false); setPlace({ view: id, filter: null, selected: null }); }}>
                <Icon name={id} size={15} /><span className={css.lbl}>{STATUS[id]}</span>{count(n)}<span className={css.short} aria-hidden="true">{VIEWS[id].short}</span>
                {(n?.unread ?? 0) > 0 && <span className={css.dot} />}
              </button>
            );
          })}
        </div>
        <button type="button" className={css.more} aria-expanded={more} onClick={() => setMore(!more)}><Icon name="dots" size={15} fill />More</button>
        <div className={css.extra} data-open={more}>
          {!!boot?.saved.length && (
            <div className={css.views}>
              <div className={css.title}>Saved views</div>
              {boot.saved.map((v) => renaming === v.id
                ? <Rename key={v.id} view={v} onDone={() => setRenaming(null)} />
                : (
                  <div key={v.id} className={css.savedRow}>
                    <button type="button" className={css.vw} aria-pressed={same(v.filter, place.filter)} title={v.name} onClick={() => { setMore(false); setPlace({ ...place, filter: v.filter, selected: null }); }}>
                      <Icon name={ICONS[v.icon] ?? 'filter'} size={15} /><span className={css.lbl}>{v.name}</span>{count(v)}{v.unread > 0 && <span className={css.dot} />}
                    </button>
                    <ActionMenu label={`Change ${v.name}`} className={css.dots} trigger={<Icon name="dots" fill />} items={[{ label: 'Rename', onPick: () => setTimeout(() => setRenaming(v.id)) }, { label: 'Remove', onPick: () => void act('removeView', { id: v.id }) }]} />
                  </div>
                ))}
            </div>
          )}
          <button type="button" className={`${css.vw} ${css.set}`} title="Settings" aria-label="Settings" onClick={() => nav.go({ at: 'settings' })}><Icon name="settings" size={15} /><span className={css.lbl}>Settings</span></button>
        </div>
      </div>
      <Resizer name="side" edge="right" label="Width of the sidebar" />
    </nav>
  );
}

function Rename({ view, onDone }: { view: SavedView; onDone(): void }) {
  const [name, setName] = useState(view.name);
  const over = useRef(false);
  const end = (keep: boolean) => {
    if (over.current) return;
    over.current = true;
    if (keep && name.trim() && name !== view.name) void act('renameView', { id: view.id, name: name.trim() });
    onDone();
  };
  return <input className={css.rename} aria-label="View name" autoFocus onFocus={(e) => e.target.select()} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} onBlur={() => end(true)} onKeyDown={(e) => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }} />;
}

function SaveView({ filter }: { filter: Filter }) {
  const [name, setName] = useState<string | null>(null);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (name === null) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setName(null); };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [name]);
  return (
    <div className={css.keep}>
      <Button aria-expanded={name !== null} onClick={() => setName(filterName(filter).slice(0, 100))}>Save as view</Button>
      {name !== null && (
        <form className={css.save} ref={box} onKeyDown={(e) => { if (e.key === 'Escape') setName(null); }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act('addView', { name: name.trim(), filter }).then((ok) => ok && setName(null)); }}>
          <input aria-label="View name" autoFocus onFocus={(e) => e.target.select()} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <Button kind="main" type="submit" disabled={!name.trim()}>Save</Button>
        </form>
      )}
    </div>
  );
}
