import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Menu } from '@base-ui/react/menu';
import type { InboxRow, Sort, SortKey, Status } from '@insight/engine';
import type { Nav } from './app.tsx';
import { ago, Avatar, bits, Icon, Ring, Spinner, type IconName } from './bits.tsx';
import { act } from './data.ts';
import { arrow, GRIP, GRIP_TIP, keepSizes, keptSize, showSize, useDrag } from './resize.tsx';
import { Block, Bone, Shape } from './skeleton.tsx';
import css from './table.module.css';

export const STATUS: Record<Status, string> = { review: 'Needs your review', waiting: 'Waiting for author', merged: 'Merged', closed: 'Closed', open: '' };
export const generate = (id: string) => void act('generateWalkthrough', { id });

type Column = {
  id: SortKey; label: string; width: number; min: number; bone: number;
  /** Which way the first click sorts. */
  down?: boolean;
  /** Where there is not enough room for every column, the lowest go first. */
  rank: number;
  cell(r: InboxRow, nav: Nav): ReactNode;
};
const COLUMNS: Column[] = [
  { id: 'status', label: 'Status', width: 150, min: 90, bone: 96, rank: 2, cell: (r) => STATUS[r.status] && <Dot tone={r.status}>{STATUS[r.status]}</Dot> },
  { id: 'reason', label: 'Reason', width: 148, min: 90, bone: 98, rank: 3, cell: (r) => r.reason && <Dot tone={toneOf(r.reason)} title={r.snippet ? `${r.reason}: ${r.snippet}` : r.reason}>{r.reason}</Dot> },
  { id: 'author', label: 'Author', width: 130, min: 72, bone: 84, rank: 6, cell: (r) => <><Avatar person={r.author} size={18} /><span className="cut">{r.author.name}</span></> },
  { id: 'repo', label: 'Repository', width: 126, min: 84, bone: 78, rank: 7, cell: (r) => <span className="cut">{r.repo}</span> },
  { id: 'approvals', label: 'Approvals', width: 94, min: 72, bone: 40, rank: 4, cell: (r) => <Approvals row={r} /> },
  { id: 'checks', label: 'Checks', width: 94, min: 72, bone: 44, rank: 5, cell: (r) => <Checks row={r} /> },
  { id: 'changes', label: 'Changes', width: 112, min: 80, bone: 62, down: true, rank: 9, cell: (r) => <span className={`${css.size} cut`}><b>+{r.additions.toLocaleString('en')}</b> <i>−{r.deletions.toLocaleString('en')}</i></span> },
  { id: 'walkthrough', label: 'Walkthrough', width: 112, min: 100, bone: 50, down: true, rank: 8, cell: (r, nav) => <Walk row={r} nav={nav} /> },
  { id: 'updated', label: 'Updated', width: 88, min: 72, bone: 44, down: true, rank: 1, cell: (r) => <span className="cut">{ago(r.updatedAt)}</span> },
];
const TITLE_MIN = 160;
/** Columns only show while the title has this much. */
const TITLE_ROOM = 300;
/** Below this, a row takes two lines and there are no columns. */
const STACK = 560;
export const LABELS = [{ id: 'title', label: 'Pull request' } as const, ...COLUMNS];
export const firstWay = (by: SortKey) => COLUMNS.find((c) => c.id === by)?.down ?? false;

/** Columns somebody turned on or off. The rest show while there is room. */
export type Wanted = Partial<Record<SortKey, boolean>>;
const chosen = (room: number, mixed: boolean, wanted: Wanted) => {
  // Making a column wider never hides another one, as long as there is any room for the title.
  let left = room - TITLE_ROOM, really = room - TITLE_MIN + 4;
  // Every row of one list has the same status, so only a mix of them shows it.
  const all = COLUMNS.filter((c) => wanted[c.id] !== false && (mixed || c.id !== 'status')).sort((a, b) => (wanted[a.id] ? 0 : a.rank) - (wanted[b.id] ? 0 : b.rank));
  const on = new Set<string>();
  for (const c of all) {
    const now = keptSize(`col-${c.id}`) ?? c.width;
    if (!wanted[c.id] && (c.width > left || now > really)) break;
    left -= c.width;
    really -= now;
    on.add(c.id);
  }
  return COLUMNS.filter((c) => on.has(c.id)).map((c) => c.id).join(' ');
};

export type Layout = { stacked: boolean; columns: Column[]; style: CSSProperties; refit(): void };
/** Which columns fit into the box, and how wide they are. */
export function useLayout(box: RefObject<HTMLElement | null>, mixed: boolean, wanted: Wanted): Layout {
  const [ids, setIds] = useState<string | null>(null);
  const measure = () => {
    const room = box.current?.clientWidth ?? 0;
    if (room) setIds(room < STACK ? null : chosen(room, mixed, wanted));
  };
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(measure, [mixed, wanted]);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => latest.current());
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [box]);
  const columns = ids === null ? [] : ids.split(' ').map((id) => COLUMNS.find((c) => c.id === id)!);
  return {
    stacked: ids === null, columns, refit: () => latest.current(),
    style: { '--cols': ['minmax(0, 1fr)', ...columns.map((c) => `var(--size-col-${c.id}, ${c.width}px)`)].join(' ') } as CSSProperties,
  };
}

/** The names of the columns. A click sorts, and the borders between them move. */
export function Head({ layout, sort, onSort }: { layout: Layout; sort: Sort; onSort(s: Sort): void }) {
  const all = [LABELS[0]!, ...layout.columns];
  return (
    <div className={`${css.head} ${css.grid}`} role="row">
      {all.map((c, i) => {
        const on = sort.by === c.id;
        const down = on ? sort.down : firstWay(c.id);
        return (
          <div key={c.id} role="columnheader" aria-label={c.label} className={css.hc} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}>
            <button type="button" onClick={() => onSort({ by: c.id, down: on ? !sort.down : down })} title={`Sort by ${c.label.toLowerCase()}`}><span className="cut">{c.label}</span><Icon name={down ? 'arrowDown' : 'arrowUp'} size={10} width={1.4} className={css.way} /></button>
            {i < all.length - 1 && <Border at={i} layout={layout} name={`${c.label} and ${all[i + 1]!.label}`} />}
          </div>
        );
      })}
    </div>
  );
}
/** The border after column `at`, 0 being the title. It stays under the pointer: one side grows, and the other side gives way, one column after another. */
function Border({ at, layout, name }: { at: number; layout: Layout; name: string }) {
  const { columns } = layout;
  const start = (el: HTMLElement) => {
    const from = [...el.closest('[role="row"]')!.children].map((c) => Math.round(c.getBoundingClientRect().width));
    const min = (i: number) => (i ? columns[i - 1]!.min : TITLE_MIN);
    let now = from;
    return {
      move(by: number) {
        now = [...from];
        const side = by > 0 ? [...now.keys()].filter((i) => i > at) : [...now.keys()].filter((i) => i <= at).reverse();
        let need = Math.abs(by);
        for (const i of side) {
          const give = Math.min(need, Math.max(0, now[i]! - min(i)));
          now[i]! -= give;
          need -= give;
        }
        now[by > 0 ? at : at + 1]! += Math.abs(by) - need;
        now.forEach((px, i) => { if (i) showSize(`col-${columns[i - 1]!.id}`, px); });
      },
      end() {
        const changed = now.flatMap((px, i) => (i && px !== from[i] ? [[`col-${columns[i - 1]!.id}`, px] as const] : []));
        if (changed.length) keepSizes(Object.fromEntries(changed));
        layout.refit();
      },
    };
  };
  const key = (e: KeyboardEvent<HTMLElement>) => { const by = arrow(e, false); if (by) { const d = start(e.currentTarget); d.move(by); d.end(); } };
  const reset = () => { keepSizes(Object.fromEntries([at, at + 1].filter(Boolean).map((i) => [`col-${columns[i - 1]!.id}`, null]))); layout.refit(); };
  return <div className={GRIP} data-edge="right" role="separator" tabIndex={-1} aria-orientation="vertical" aria-label={`Border between ${name}`} aria-valuenow={at ? Math.round(keptSize(`col-${columns[at - 1]!.id}`) ?? columns[at - 1]!.width) : 0} title={GRIP_TIP} {...useDrag(false, start)} onKeyDown={key} onDoubleClick={reset} />;
}

type RowProps = { row: InboxRow; on: boolean; top: number; index: number; layout: Layout; select(id: string, now?: boolean): void; nav: Nav };
export function Row({ row: r, on, top, index, layout, select, nav }: RowProps) {
  const title = (
    <>
      <a className={css.name} href="#open" onFocus={() => select(r.id, true)} onClick={(e) => { e.preventDefault(); nav.open(r.id); }}>{r.title}</a>
      <span className={css.num}>#{r.number}</span>
    </>
  );
  return (
    <div role="row" aria-rowindex={index + 2} className={`${css.row} ${layout.stacked ? css.stack : css.grid}`} data-row data-on={on} data-unread={r.unread} aria-current={on} style={{ transform: `translateY(${top}px)` }}
      // Rows that scroll under a resting pointer must not take the selection, and neither do those you only pass on the way to the preview.
      onMouseMove={(e) => { if (e.movementX || e.movementY) select(r.id); }}>
      {r.unread && <i className={css.unread} title="New for you" />}
      {layout.stacked ? (
        <>
          <span role="cell" className={css.first}>{title}<span className={css.when}>{ago(r.updatedAt)}</span></span>
          <span role="cell" className={css.second}><Avatar person={r.author} size={16} /><span className="cut">{r.author.name}</span><span className={css.gap} />{r.reason && <Dot tone={toneOf(r.reason)}>{r.reason}</Dot>}<Approvals row={r} /><Checks row={r} /></span>
        </>
      ) : (
        <>
          <span role="cell" className={css.first}>{title}</span>
          {layout.columns.map((c) => <span key={c.id} role="cell" className={css.cell}>{c.cell(r, nav)}</span>)}
        </>
      )}
      {r.unread && <span className="sr">New for you</span>}
    </div>
  );
}

/** Rows with the measures of real ones. */
export const RowBones = ({ on, layout, height }: { on: boolean; layout: Layout; height: number }) => (
  <Shape on={on}>
    {Array.from({ length: 14 }, (_, i) => (
      <div key={i} className={`${css.row} ${layout.stacked ? css.stack : css.grid}`} style={{ transform: `translateY(${i * height}px)`, cursor: 'default', background: 'none' }}>
        <span className={css.first}><Bone w={`${38 + (i * 29) % 38}%`} /></span>
        {layout.stacked ? <span className={css.second}><Block w={16} h={16} round="50%" /><Bone w={80 + (i * 37) % 40} /></span>
          : layout.columns.map((c) => <span key={c.id} className={css.cell}>{c.id === 'author' && <Block w={18} h={18} round="50%" />}<Bone w={c.bone} /></span>)}
      </div>
    ))}
  </Shape>
);

/** Turns columns on and off. One that did not fit gets its place, and another gives way. */
export function ColumnMenu({ layout, mixed, wanted, onChange }: { layout: Layout; mixed: boolean; wanted: Wanted; onChange(w: Wanted): void }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={bits.icon} aria-label="Columns" title="Columns"><Icon name="columns" width={1.3} /></Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={bits.menuTop} align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className={bits.menu} style={{ width: 200 }}>
            {COLUMNS.filter((c) => mixed || c.id !== 'status').map((c) => {
              const on = layout.columns.includes(c);
              return <Menu.CheckboxItem key={c.id} className={bits.item} checked={on} onCheckedChange={(v) => onChange({ ...wanted, [c.id]: v })} closeOnClick={false}><b style={{ flex: 1 }}>{c.label}</b><Icon name="check" size={13} width={1.8} className={`${bits.tick} ${on ? '' : 'sr'}`} /></Menu.CheckboxItem>;
            })}
            <Menu.Separator className={bits.rule} />
            <Menu.Item className={bits.item} onClick={() => { keepSizes(Object.fromEntries(COLUMNS.map((c) => [`col-${c.id}`, null]))); onChange({}); }}><b>Reset columns</b></Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

// ---- What the cells show ----

const TONES: [RegExp, string][] = [[/^(Replied to|Mentioned) you$/, 'accent'], [/^New revision$/, 'amber'], [/^You approved$/, 'good'], [/^Changes requested$/, 'bad']];
const toneOf = (reason: string) => TONES.find(([r]) => r.test(reason))?.[1] ?? 'plain';
export const Dot = ({ tone, title, children }: { tone: string; title?: string; children: ReactNode }) => <span className={css.dot} data-tone={tone} title={title}><i /><span className="cut">{children}</span></span>;
export const Why = ({ row }: { row: InboxRow }) => <Dot tone={toneOf(row.reason)}>{row.reason}</Dot>;

function Approvals({ row: { approvals: { given, needed } } }: { row: InboxRow }) {
  if (!needed && !given) return null;
  const all = given >= needed;
  return <span className={css.num2} title={`${given} of ${needed} approvals`} data-tone={all ? 'good' : undefined}>{all ? <Icon name="pass" size={14} width={1.3} /> : <Ring part={given / needed} />}{given}/{needed}</span>;
}
function Checks({ row: { checks: { passed, failed, total } } }: { row: InboxRow }) {
  if (!total) return null;
  const all = passed === total;
  const icon: IconName | null = failed ? 'fail' : all ? 'pass' : null;
  return <span className={css.num2} data-tone={failed ? 'bad' : all ? 'good' : undefined} title={`${passed} of ${total} checks passed${failed ? `, ${failed} failed` : all ? '' : ', the rest still run'}`}>{icon ? <Icon name={icon} size={14} width={1.3} /> : <Ring part={passed / total} tone="var(--amber)" />}{passed}/{total}</span>;
}
function Walk({ row: r, nav }: { row: InboxRow; nav: Nav }) {
  const see = () => nav.go({ at: 'walkthrough', id: r.id });
  if (r.walkthrough === 'ready') return <button type="button" className={css.walk} data-ready onClick={see}><Icon name="walk" size={13} />Ready</button>;
  if (r.walkthrough === 'busy') return <button type="button" className={css.walk} title="Watch it being written" onClick={see}><Spinner />Writing</button>;
  return <button type="button" className={css.walk} aria-label="Generate walkthrough" onClick={() => generate(r.id)}><Icon name="spark" size={13} width={1.3} />Generate</button>;
}
