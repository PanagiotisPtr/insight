import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Boot, Filter, InboxRow, SavedView, ViewId } from '@insight/engine';
import type { Setup } from '@insight/mac/bridge';
import type { Nav } from './app.tsx';
import { ActionMenu, ago, Avatar, Button, ChipTag, dialogOpen, Empty, Icon, SearchButton, Spinner, typing, useClock, type IconName } from './bits.tsx';
import { Block, Bone, ProseBones, Shape, useWait } from './skeleton.tsx';
import { act, useInbox, usePreview, warm, type Where } from './data.ts';
import css from './inbox.module.css';

export type Place = { view: ViewId; filter: Filter | null; selected: string | null };
const VIEWS: Record<ViewId, { label: string; short: string }> = {
  review: { label: 'Needs your review', short: 'Review' }, mentions: { label: 'Mentions and replies', short: 'Mentions' },
  waiting: { label: 'Waiting on author', short: 'Waiting' }, done: { label: 'Done', short: 'Done' },
};
const same = (a: Filter | null, b: Filter | null) => JSON.stringify(a) === JSON.stringify(b);
export const filterName = (f: Filter) => [...f.chips.map((c) => c.value), f.text].filter(Boolean).join(', ');
/** Where each list was scrolled to, for coming back from a review. */
const scrolled = new Map<string, number>();
const PAGE = 200;

export function generate(id: string) { void act('generateWalkthrough', { id }); }

export function Inbox({ boot, setup, place, setPlace, nav, busy }: { boot: Boot | undefined; setup: Setup; place: Place; setPlace: Dispatch<SetStateAction<Place>>; nav: Nav; busy: boolean }) {
  useClock();
  const where: Where = place.filter ? { filter: place.filter } : { view: place.view };
  const key = JSON.stringify(where);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [key]);
  const { data, error } = useInbox(where, limit);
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
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => 85, overscan: 8, getItemKey: (i) => rows[i]!.id, initialOffset: () => scrolled.get(key) ?? 0 });
  // New rows above must not push the rows you are looking at away.
  const anchor = useRef<{ key: string; id: string; offset: number } | null>(null);
  const ids = rows.map((r) => r.id).join('\n');
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scroll.current;
    if (!a || !el || a.key !== key || el.scrollTop < 4) return;
    const i = rows.findIndex((r) => r.id === a.id);
    const top = i < 0 ? undefined : list.getOffsetForIndex(i, 'start')?.[0];
    if (top !== undefined && Math.abs(top + a.offset - el.scrollTop) > 1) el.scrollTop = top + a.offset;
  }, [ids]);
  const onScroll = () => {
    const el = scroll.current!;
    scrolled.set(key, el.scrollTop);
    const first = list.getVirtualItems().find((v) => v.end > el.scrollTop);
    if (first) anchor.current = { key, id: String(first.key), offset: el.scrollTop - first.start };
    if (data && rows.length < data.total && el.scrollTop + el.clientHeight * 4 > el.scrollHeight) setLimit((n) => Math.min(10_000, Math.max(n, rows.length * 2)));
  };
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scrolled.get(key) ?? 0; }, [key]);

  const select = useCallback((id: string) => setPlace((p) => (p.selected === id ? p : { ...p, selected: id })), [setPlace]);
  const finish = useCallback((r: InboxRow) => void act('setDone', { id: r.id, done: r.view !== 'done' }), []);
  useEffect(() => {
    if (busy) return;
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || dialogOpen() || !current) return;
      const to = e.key === 'j' || e.key === 'ArrowDown' ? index + 1 : e.key === 'k' || e.key === 'ArrowUp' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
      if (to !== null) {
        if ((e.target as HTMLElement).closest?.('[role="menu"]')) return;
        e.preventDefault();
        const next = rows[Math.max(0, Math.min(rows.length - 1, to))]!;
        select(next.id);
        list.scrollToIndex(rows.indexOf(next), { align: 'auto' });
        if ((document.activeElement as HTMLElement | null)?.closest('[data-row]')) requestAnimationFrame(() => scroll.current?.querySelector<HTMLElement>(`[data-on="true"] a`)?.focus({ preventScroll: true }));
      } else if (e.key === 'e') finish(current);
      else if (e.key === 'Enter' && !(e.target instanceof HTMLElement && e.target.closest('button, a'))) nav.open(current.id);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  const waiting = !data || (rows.length === 0 && boot && (!boot.reviewer || (boot.client.syncing && boot.client.state !== 'offline')));
  const wait = useWait(!!waiting && !error && boot?.client.state !== 'offline');
  const starting = !!waiting || wait !== 'ready';
  const party = data && !rows.length && !starting && !place.filter && place.view === 'review' && boot?.reviewer;
  const setFilter = (f: Filter) => setPlace({ ...place, filter: f.chips.length || f.text ? f : null, selected: null });
  return (
    <div className={css.app}>
      <header className={css.head}>
        <div className={css.brand}><Logo />Insight</div>
        <SearchButton className={css.find} onClick={() => nav.openSearch(place.filter ?? undefined)} />
        <Status boot={boot} onClick={() => nav.go({ at: 'settings', section: 'client' })} />
      </header>
      <div className={css.main}>
        <Side boot={boot} place={place} setPlace={setPlace} nav={nav} />
        <main className={css.list}>
          <div className={css.top}>
            <h1>{place.filter ? (saved ? saved.name : 'Filtered') : VIEWS[place.view].label}</h1>
            <span>{data && data.total > 0 ? `${data.unread} unread of ${data.total}` : ''}</span>
            {place.filter && <div><Button kind="quiet" style={{ color: 'var(--mid)' }} onClick={() => setPlace({ ...place, filter: null, selected: null })}>Clear</Button>{!saved && <SaveView filter={place.filter} />}</div>}
          </div>
          {place.filter && (
            <div className={css.chips}>
              {place.filter.chips.map((c, i) => <ChipTag key={`${c.key} ${c.value}`} name={`@${c.key}`} value={c.value} onDrop={() => setFilter({ ...place.filter!, chips: place.filter!.chips.filter((_, j) => j !== i) })} />)}
              {place.filter.text && <ChipTag name="text" value={place.filter.text} onDrop={() => setFilter({ ...place.filter!, text: '' })} />}
              <button type="button" className={css.addf} onClick={() => nav.openSearch({ chips: place.filter!.chips, text: `${place.filter!.text} @`.trim() })}><Icon name="plus" size={10} width={1.5} />Filter</button>
            </div>
          )}
          {(rows.length > 0 || (starting && wait !== 'ready')) && <div className={css.th} aria-hidden="true"><span>Pull request</span><span className={css.c1}>Approvals</span><span className={css.c2}>Checks</span><span className={css.c3}>Walkthrough</span><span className={css.c4}>Updated</span></div>}
          <div className={css.scroll} ref={scroll} onScroll={onScroll} tabIndex={rows.length ? -1 : undefined}>
            {rows.length > 0 && !starting && (
              <div role="list" aria-label="Pull requests" style={{ height: list.getTotalSize(), position: 'relative' }}>
                {list.getVirtualItems().map((v) => <Row key={v.key} row={rows[v.index]!} on={v.index === index} top={v.start} index={v.index} measure={list.measureElement} select={select} finish={finish} nav={nav} />)}
              </div>
            )}
            {starting && (wait === 'ready' ? <Starting boot={boot} error={error} nav={nav} /> : <RowBones on={wait === 'shape'} />)}
            {party && <Party />}
            {data && !rows.length && !starting && !party && <Empty>{place.filter ? 'No pull requests match. Remove a filter or pick another view.' : 'Nothing here right now.'}</Empty>}
          </div>
        </main>
        {starting && wait !== 'ready' ? <aside className={css.peek}><PeekBones on={wait === 'shape'} whole /></aside> : current && <Peek key={current.id} row={current} me={boot?.reviewer?.id} nav={nav} finish={finish} />}
      </div>
    </div>
  );
}

export const Logo = () => <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x=".75" y=".75" width="16.5" height="16.5" rx="4" stroke="var(--ink)" strokeWidth="1.5" /><path d="M5 6h5M5 12h8" stroke="var(--mid)" strokeWidth="1.5" /><path d="M5 9h8" stroke="var(--accent)" strokeWidth="1.5" /></svg>;

const STATES = { ok: ['good', 'Live updates on'], connecting: ['warn', 'Connecting'], degraded: ['warn', 'Updates are slow'], signedOut: ['bad', 'Signed out'], offline: ['bad', 'Client offline'] } as const;
export function Status({ boot, onClick }: { boot: Boot | undefined; onClick(): void }) {
  const c = boot?.client;
  const [tone, text] = STATES[c?.state ?? 'connecting'];
  const words = c?.state === 'ok' && c.syncing ? 'Getting pull requests' : text;
  return <button type="button" className={css.status} data-tone={tone} title={c?.message ?? words} aria-label={words} onClick={onClick}><i /><span className={css.live} role="status">{words}</span></button>;
}

function Starting({ boot, error, nav }: { boot: Boot | undefined; error: Error | null; nav: Nav }) {
  if (error) return <Empty title="Your inbox could not be read"><span>{error.message}</span></Empty>;
  return <Empty title="The client is not running"><span>{boot?.client.message ?? 'Insight keeps trying to start it.'}</span><Button onClick={() => nav.go({ at: 'settings', section: 'client' })}>Client settings</Button></Empty>;
}
/** Rows with the measures of real ones. */
const RowBones = ({ on }: { on: boolean }) => (
  <Shape on={on}>
    {Array.from({ length: 12 }, (_, i) => (
      <div key={i} className={css.row} style={{ position: 'relative', cursor: 'default', background: 'none' }}>
        <Block w={28} h={28} round="50%" />
        <span className={css.body}><span className={css.who}><Bone w={150 + (i * 37) % 60} /></span><span className={css.name}><Bone w={`${46 + (i * 29) % 34}%`} /></span><span className={css.why}><Bone w={110} /><Bone w={`${20 + (i * 17) % 26}%`} /></span></span>
        <span className={css.vals}><span className={css.c1}><Bone w={34} /></span><span className={css.c2}><Bone w={44} /></span><span className={css.c3}><Bone w={50} /></span><span className={css.c4}><Bone w={36} /></span></span>
      </div>
    ))}
  </Shape>
);
const PeekBones = ({ on, whole = false }: { on: boolean; whole?: boolean }) => (
  <>
    {whole && <Shape on={on} className={css.first}><div className={css.by}><Block w={32} h={32} round="50%" /><div><div><Bone w={110} /></div><div><Bone w={140} /></div></div></div><h2><Bone w="85%" /></h2></Shape>}
    {whole && <Shape on={on} className={css.go}><Block w="calc(50% - 5px)" h={34} round={7} /><Block w="calc(50% - 5px)" h={34} round={7} /></Shape>}
    <Shape on={on} className={css.sec}><h3><Bone w={84} /></h3><div style={{ fontSize: 13.5, lineHeight: 1.5 }}><ProseBones on={on} n={4} /></div></Shape>
    <Shape on={on} className={`${css.sec} ${css.files}`}><h3><Bone w={130} /></h3>{[62, 48, 70, 55, 40].map((w) => <div key={w} className={css.file}><div><Bone w={`${w}%`} /><Bone w={50} /></div><Block w="100%" h={4} round={2} /></div>)}</Shape>
  </>
);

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
  const count = (id: ViewId) => boot?.views.find((v) => v.id === id);
  return (
    <nav className={css.side} aria-label="Views" ref={box}>
      <div className={css.views}>
        {(Object.keys(VIEWS) as ViewId[]).map((id) => (
          <button key={id} type="button" className={css.vw} aria-pressed={!place.filter && place.view === id} title={VIEWS[id].label} onClick={() => { setMore(false); setPlace({ view: id, filter: null, selected: null }); }}>
            <Icon name={id} size={15} /><span className={css.lbl}>{VIEWS[id].label}</span><span className={css.cnt}>{wait === 'ready' ? count(id)?.count : wait === 'shape' && <Shape><Bone w={16} /></Shape>}</span><span className={css.short} aria-hidden="true">{VIEWS[id].short}</span>
            {(count(id)?.unread ?? 0) > 0 && id !== 'done' && <span className={css.dot} />}
          </button>
        ))}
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
                    <Icon name={ICONS[v.icon] ?? 'filter'} size={15} /><span className={css.lbl}>{v.name}</span><span className={css.cnt}>{wait === 'ready' ? v.count : wait === 'shape' && <Shape><Bone w={16} /></Shape>}</span>{v.unread > 0 && <span className={css.dot} />}
                  </button>
                  <ActionMenu label={`Change ${v.name}`} className={css.dots} trigger={<Icon name="dots" fill />} items={[{ label: 'Rename', onPick: () => setTimeout(() => setRenaming(v.id)) }, { label: 'Remove', onPick: () => void act('removeView', { id: v.id }) }]} />
                </div>
              ))}
          </div>
        )}
        <button type="button" className={`${css.vw} ${css.set}`} title="Settings" aria-label="Settings" onClick={() => nav.go({ at: 'settings' })}><Icon name="settings" size={15} /><span className={css.lbl}>Settings</span></button>
      </div>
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
    <>
      <Button aria-expanded={name !== null} onClick={() => setName(filterName(filter).slice(0, 100))}>Save as view</Button>
      {name !== null && (
        <form className={css.save} ref={box} onKeyDown={(e) => { if (e.key === 'Escape') setName(null); }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act('addView', { name: name.trim(), filter }).then((ok) => ok && setName(null)); }}>
          <input aria-label="View name" autoFocus onFocus={(e) => e.target.select()} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <Button kind="main" type="submit" disabled={!name.trim()}>Save</Button>
        </form>
      )}
    </>
  );
}

function Row({ row: r, on, top, index, measure, select, finish, nav }: { row: InboxRow; on: boolean; top: number; index: number; measure(el: Element | null): void; select(id: string): void; finish(r: InboxRow): void; nav: Nav }) {
  const { passed, failed, total } = r.checks;
  return (
    <div role="listitem" className={css.row} data-row data-index={index} ref={measure} data-on={on} data-unread={r.unread} aria-current={on} style={{ transform: `translateY(${top}px)` }}
      // Rows that scroll under a resting pointer must not take the selection.
      onMouseMove={(e) => { if (e.movementX || e.movementY) select(r.id); }}>
      <Avatar person={r.author} size={28} />
      <span className={css.body}>
        <span className={`${css.who} cut`}><b>{r.author.name}</b>{r.repo} #{r.number}</span>
        <a className={css.name} href="#open" onFocus={() => select(r.id)} onClick={(e) => { e.preventDefault(); nav.open(r.id); }} style={{ color: 'var(--ink)', textDecoration: 'none' }}>{r.title}</a>
        <span className={css.why}><span className={css.reason}>{r.reason}</span><span className={css.snip}>{r.snippet}</span><span className={css.size}><b>+{r.additions}</b> <i>−{r.deletions}</i></span></span>
      </span>
      <span className={css.vals}>
        <span className={`${css.c1} ${r.approvals.given >= r.approvals.needed ? css.good : ''}`} title={`${r.approvals.given} of ${r.approvals.needed} approvals`}><Icon name="approvals" size={13} />{r.approvals.given}/{r.approvals.needed}</span>
        <span className={`${css.c2} ${failed ? css.bad : passed === total ? css.good : ''}`} title={`${passed} of ${total} checks passed`}>{total > 0 && <><Icon name={failed ? 'fail' : passed === total ? 'pass' : 'run'} size={13} width={1.5} />{passed}/{total}</>}</span>
        <span className={css.c3}>
          {r.walkthrough === 'ready' && <button type="button" className={`${css.wt} ${css.ready}`} title="Walkthrough ready" onClick={() => nav.go({ at: 'walkthrough', id: r.id })}><Icon name="walk" size={13} width={1.5} />Ready</button>}
          {r.walkthrough === 'busy' && <button type="button" className={css.wt} title="Watch it being written" aria-label="Generating, watch it being written" onClick={() => nav.go({ at: 'walkthrough', id: r.id })}><Spinner />Writing</button>}
          {(r.walkthrough === 'none' || r.walkthrough === 'unsupported') && <button type="button" className={css.wt} title="No walkthrough yet" aria-label="Generate walkthrough" onClick={() => generate(r.id)}>Generate</button>}
        </span>
        <span className={css.c4}>
          <button type="button" className={css.tick} title={r.view === 'done' ? 'Move back to the inbox  E' : 'Mark as done  E'} aria-label={r.view === 'done' ? 'Move back to the inbox' : 'Mark as done'} onClick={() => finish(r)}><Icon name={r.view === 'done' ? 'undo' : 'check'} width={1.8} /></button>
          <span className={css.time}>{ago(r.updatedAt)}</span>
        </span>
      </span>
    </div>
  );
}

function Peek({ row, me, nav, finish }: { row: InboxRow; me: string | undefined; nav: Nav; finish(r: InboxRow): void }) {
  const p = usePreview(row.id).data;
  const wait = useWait(!p);
  const max = Math.max(1, ...(p?.files.map((f) => f.additions + f.deletions) ?? []));
  return (
    <aside className={css.peek} aria-label="Preview">
      <div className={css.first}>
        <div className={css.by}><Avatar person={row.author} size={32} /><div><b>{row.author.name}</b><span>{row.repo} #{row.number}</span></div></div>
        <h2>{row.title}</h2>
      </div>
      <div className={css.go}>
        <Button kind="main" onClick={() => nav.open(row.id)}>Open review</Button>
        {row.walkthrough === 'ready' ? <Button onClick={() => nav.go({ at: 'walkthrough', id: row.id })}>Start walkthrough</Button>
          : row.walkthrough === 'busy' ? <Button title="Watch it being written" onClick={() => nav.go({ at: 'walkthrough', id: row.id })}><Spinner />Generating</Button>
            : <Button onClick={() => generate(row.id)}>Generate walkthrough</Button>}
      </div>
      {wait !== 'ready' && <PeekBones on={wait === 'shape'} />}
      {p && wait === 'ready' && (
        <>
          {p.summary && <section className={css.sec}><h3>What it does</h3><p className="text">{p.summary}</p></section>}
          {p.approvals.needed > 0 && (
            <section className={css.sec} aria-label="Approvals">
              <h3>{p.approvals.given.length} of {p.approvals.needed} {p.approvals.needed === 1 ? 'approval' : 'approvals'}</h3>
              {p.approvals.given.map((a) => <div key={a.id} className={css.who2}><Avatar person={a} size={20} /><b>{a.id === me ? 'You' : a.name}</b><span className={css.good}>Approved</span></div>)}
              {p.approvals.outdated.map((a) => <div key={a.id} className={css.who2}><Avatar person={a} size={20} /><b>{a.id === me ? 'You' : a.name}</b><span>Approved an earlier revision</span></div>)}
            </section>
          )}
          {p.files.length > 0 && (
            <section className={`${css.sec} ${css.files}`}>
              <h3>Where the change is</h3>
              {p.files.map((f) => (
                <button key={f.path} type="button" className={css.file} title={f.path} onClick={() => nav.open(row.id, { path: f.path })}>
                  <div><span className="cut">{f.path}</span><span>{f.additions + f.deletions === 1 ? '1 line' : `${(f.additions + f.deletions).toLocaleString('en')} lines`}</span></div>
                  <div className={css.meter}><i style={{ width: `${f.additions / max * 100}%` }} /><b style={{ width: `${f.deletions / max * 100}%` }} /></div>
                </button>
              ))}
              {p.fileCount > p.files.length && <span className={css.rest}>And {(p.fileCount - p.files.length).toLocaleString('en')} more {p.fileCount - p.files.length === 1 ? 'file' : 'files'}</span>}
            </section>
          )}
          {p.details.length > 0 && <section className={css.sec} style={{ gap: 0 }}><h3 style={{ marginBottom: 6 }}>From your extensions</h3>{p.details.map((d) => <div key={d.label} className={css.det}><span>{d.label}</span><span data-tone={d.tone}>{d.value}</span></div>)}</section>}
        </>
      )}
      <Button kind="quiet" style={{ alignSelf: 'flex-start', marginLeft: -11, color: 'var(--mid)' }} onClick={() => finish(row)}>{row.view === 'done' ? 'Move back to the inbox' : 'Mark as done'}<kbd>E</kbd></Button>
    </aside>
  );
}

const rnd = (i: number, k: number) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
const COLORS = ['var(--accent)', 'var(--amber)', 'var(--addink)', 'var(--delink)', 'var(--kw)', 'var(--ink)'];
/** Confetti bursts from the middle, falls, and some of it settles on the floor. */
function Party() {
  const bits = useMemo(() => Array.from({ length: 110 }, (_, i) => {
    const r = (k: number) => rnd(i + 1, k), side = r(1) * 2 - 1, stay = i % 5 < 3, w = 5 + Math.round(r(2) * 4);
    return {
      width: w, height: i % 4 === 0 ? w : Math.round(w * 1.8), borderRadius: i % 4 === 0 ? '50%' : 1.5, background: COLORS[i % 6],
      '--x1': `${side * 30}cqw`, '--y1': `${-(8 + r(3) * 30)}cqh`, '--x2': `${side * 47}cqw`, '--y2': stay ? `calc(62cqh - ${Math.round(w * 1.3 + r(4) * r(4) * 26)}px)` : '66cqh',
      '--r1': `${Math.round((r(5) - .5) * 540)}deg`, '--r2': `${Math.round((r(6) - .5) * 1400)}deg`, '--o': stay ? .9 : 0, '--t': `${(1.9 + r(7) * 1.5).toFixed(2)}s`, '--w': `${(.15 + r(8) * .25).toFixed(2)}s`,
    } as CSSProperties;
  }), []);
  return (
    <div className={css.fest}>
      <div aria-hidden="true">{bits.map((b, i) => <span key={i} className={css.bit} style={b} />)}</div>
      <div className={css.cheer} role="status">
        <svg className={css.badge} width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="#0E2318" stroke="#25583B" strokeWidth="1.5" /><path d="M20.5 33l8 8 15.5-17" stroke="#5FD08F" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <h2>You’re all caught up</h2>
        <p>Nothing needs your review. New pull requests appear here as they come in.</p>
      </div>
    </div>
  );
}
