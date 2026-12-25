import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, useLayoutEffect } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Boot, Chip, Filter, SearchHit, SearchRequest } from '@insight/engine';
import type { Target } from './app.tsx';
import { Avatar, Button, ChipTag, Close, Icon, Marked, useDialog, Veil, wordRanges } from './bits.tsx';
import { call } from './engine.ts';
import { Block, Bone, Shape, useWait } from './skeleton.tsx';
import css from './search.module.css';

const STATUS = { review: 'Needs your review', mentions: 'Mentions and replies', waiting: 'Waiting on author', done: 'Done' };
const many = (n: number) => (n === 1 ? '1 pull request' : `${n.toLocaleString('en')} pull requests`);
type Item = { id: string; go(): void; className: string | undefined; body: ReactNode };

/**
 * One list, one step at a time. "@" lists the filters, "@package" lists the packages, and Enter adds the highlighted one.
 * After that the list is the matching pull requests. Enter opens the highlighted one, and Command Enter filters the inbox.
 */
export function Search({ boot, start, onClose, onApply, onOpen }: { boot: Boot; start: Filter; onClose(): void; onApply(f: Filter): void; onOpen(id: string, target?: Target): void }) {
  const [chips, setChips] = useState<Chip[]>(start.chips);
  const [q, setQ] = useState(start.text);
  const [selected, setSelected] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Enter came before the results it was meant for. It waits, and so does everything typed after it. */
  const waiting = useRef<('pick' | 'apply' | 'back' | { typed: string })[]>([]);
  /** Counts what the queue did, so that its next step waits until the last one is on screen. */
  const [step, setStep] = useState(0);
  const steps = useRef(0);
  useDialog(box, onClose);

  const keys = boot.filters;
  const tag = new RegExp(`(^|\\s)@(${keys.map((k) => k.key).join('|')})(?:[:\\s]\\s*(.*))?$`, 'i').exec(q);
  const part = tag ? null : /(^|\s)@(\S*)$/.exec(q);
  const key = tag?.[2]!.toLowerCase();
  const want = (tag?.[3] ?? '').trim();
  const text = (tag ? q.slice(0, tag.index) : part ? q.slice(0, part.index) : q).trim();
  const before = text ? `${text} ` : '';
  const choosing = !key && (part !== null || (!text && !chips.length));

  const request: SearchRequest = { chips, text, ...(key ? { pick: { key, want } } : {}) };
  const answer = useQuery({ queryKey: ['search', request], queryFn: ({ signal }) => call('search', request, signal), enabled: !choosing, placeholderData: keepPreviousData, gcTime: 20_000 });
  const data = answer.data;
  const values = key && data?.kind === 'values' ? data.values : null;
  const pulls = !key && !choosing && data?.kind === 'pulls' ? data : null;
  /** What is on screen belongs to what was typed. */
  const fresh = choosing || (!answer.isPlaceholderData && !answer.isPending && (key ? values !== null : pulls !== null));

  const wait = useWait(!fresh && !answer.error && !items0(values, pulls));
  const update = (c: Chip[], text: string) => { setChips(c); setQ(text); setSelected(0); waiting.current = []; input.current?.focus(); };
  const drop = (c: Chip) => chips.filter((x) => x !== c);
  const items: Item[] = choosing
    ? keys.filter((k) => k.key.startsWith((part?.[2] ?? '').toLowerCase())).map((k) => ({
      id: k.key, go: () => update(chips, `${before}@${k.key} `), className: css.opt, body: <><span className={css.key}>@{k.key}</span><span className={`${css.dim} cut`}>{k.description || k.label}</span></>,
    }))
    : values?.map((v) => ({
      id: v.value, go: () => update([...chips, { key: key!, value: v.value }], before), className: `${css.opt} ${css.val}`,
      body: <>{v.avatar && <Avatar person={v.avatar} size={20} />}<span className="cut"><Marked text={v.value} ranges={want ? wordRanges(v.value, want).slice(0, 1) : []} /></span><span className={css.dim}>{many(v.count)}</span></>,
    }))
      ?? pulls?.hits.map((h) => ({ id: h.row.id, go: () => { onClose(); onOpen(h.row.id, target(h)); }, className: `${css.opt} ${css.pr}`, body: <Hit hit={h} text={text} /> })) ?? [];
  const at = Math.min(selected, Math.max(0, items.length - 1));
  const canApply = !key && !choosing && (pulls?.total ?? 0) > 0;
  /** Nothing yet, but there may be something in a moment. */
  const later = !items.length && pulls?.textUnavailable === true;
  const apply = () => { onClose(); onApply({ chips, text }); };

  useEffect(() => {
    const [what, ...rest] = waiting.current;
    if (!what || step !== steps.current || ((what === 'pick' || what === 'apply') && (!fresh || later))) return;
    waiting.current = [];
    setStep(++steps.current);
    if (typeof what === 'object') { setQ(q + what.typed); setSelected(0); waiting.current = rest; }
    else if (what === 'back') { if (q) setQ(q.slice(0, -1)); else update(chips.slice(0, -1), ''); waiting.current = rest; }
    else if (what === 'apply' && canApply) apply();
    else if (what === 'pick' && items[at]) { items[at].go(); waiting.current = rest; }
    else waiting.current = rest.filter((r) => typeof r === 'object' || r === 'back'); // Nothing to pick, but what was typed after it still counts.
  });
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at, data]);
  // Leave the typed text alone, and put the cursor after it.
  useLayoutEffect(() => { const i = input.current!; i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    // Without an answer in sight, typing goes on as usual and replaces what was waiting.
    const stuck = answer.isError || (fresh && later);
    const queued = step !== steps.current || (waiting.current.length > 0 && !stuck);
    if (queued && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const last = waiting.current.at(-1);
      if (typeof last === 'object') last.typed += e.key; else waiting.current.push({ typed: e.key });
      return;
    }
    if (queued && e.key === 'Backspace') { e.preventDefault(); waiting.current.push('back'); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
      e.preventDefault();
      setSelected((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter' && e.metaKey) {
      e.preventDefault();
      if (queued) waiting.current.push('apply');
      else if (key || choosing) return;
      else if (!fresh || later) waiting.current = ['apply'];
      else if (canApply) apply();
    } else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && (key || choosing) && items.length)) {
      e.preventDefault();
      if (queued) waiting.current.push('pick'); else if (fresh) items[at]?.go(); else waiting.current = ['pick'];
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (key || part) update(chips, before); else onClose();
    } else if (e.key === 'Backspace' && !q) update(chips.slice(0, -1), '');
  };

  const label = keys.find((k) => k.key === key)?.label;
  return (
    <Veil onClose={onClose}>
      <div className={css.box} role="dialog" aria-modal="true" aria-label="Search pull requests" ref={box}>
        <div className={css.top}>
          <Icon name="search" size={16} width={1.6} />
          {chips.map((c) => <ChipTag key={`${c.key} ${c.value}`} name={`@${c.key}`} value={c.value} onEdit={() => update(drop(c), `${before}@${c.key} `)} onDrop={() => update(drop(c), q)} />)}
          <input ref={input} id="search" role="combobox" aria-expanded="true" aria-controls="search-list" aria-activedescendant={items[at] ? `search-${at}` : undefined} aria-label="Search pull requests" autoComplete="off" spellCheck={false}
            placeholder={chips.length ? 'Add another @filter, or search text' : 'Search pull requests, or type @ to filter'} value={q} data-tag={!!(key || part)} maxLength={400}
            onChange={(e) => { setQ(e.target.value); setSelected(0); waiting.current = []; }} onKeyDown={onKey} />
          <Close label="Close search" onClick={onClose} />
        </div>
        <div className={css.list} ref={list}>
          {choosing && items.length > 0 && <div className={css.head}>Filter by</div>}
          {values && items.length > 0 && <div className={css.head}>{label}</div>}
          {pulls && items.length > 0 && <div className={css.head} role="status">{many(pulls.total)}{pulls.textUnavailable ? '. Text search is catching up, so there may be more.' : ''}</div>}
          <div role="listbox" id="search-list" aria-label="Results" aria-busy={!fresh}>
            {items.map((it, i) => (
              <div key={it.id} id={`search-${i}`} role="option" aria-selected={i === at} className={it.className} onClick={it.go} onMouseMove={(e) => { if ((e.movementX || e.movementY) && i !== at) setSelected(i); }}>{it.body}</div>
            ))}
          </div>
          {wait !== 'ready' && !items.length && <Shape on={wait === 'shape'}>{[0, 1, 2, 3, 4].map((i) => <div key={i} className={`${css.opt} ${key ? css.val : css.pr}`}>{!key && <Block w={26} h={26} round="50%" />}<span><b><Bone w={`${34 + (i * 23) % 40}%`} /></b>{!key && <small><Bone w={180} /></small>}</span></div>)}</Shape>}
          {fresh && !items.length && wait === 'ready' && <p className={css.none} role="status">{key ? `Nothing matches “${want}”.` : choosing ? 'There is no filter with that name.' : pulls?.textUnavailable ? 'Text search is catching up. Nothing found so far.' : 'No pull requests match. Remove a filter or try other words.'}</p>}
          {answer.error && !choosing && <p className={css.none} role="alert">{answer.error.message}</p>}
        </div>
        {(items.length > 0 || canApply) && <div className={css.foot}>
          {items.length > 0 && <><span><b>↑ ↓</b> move</span><span><b>Enter</b> {key ? 'add filter' : choosing ? 'choose' : 'open'}</span></>}
          {canApply && <Button style={{ background: 'transparent', color: 'var(--ink)' }} onClick={apply}>Apply View <span style={{ color: 'var(--mid)', fontWeight: 400 }}>⌘ Enter</span></Button>}
        </div>}
      </div>
    </Veil>
  );
}

const items0 = (values: unknown[] | null, pulls: { hits: unknown[] } | null) => (values?.length ?? pulls?.hits.length ?? 0) > 0;
const target = (h: SearchHit): Target | undefined => (h.found?.path ? { path: h.found.path, ...(h.found.line ? { line: h.found.line } : {}), ...(h.found.side ? { side: h.found.side } : {}) } : undefined);
function Hit({ hit: { row, found }, text }: { hit: SearchHit; text: string }) {
  return (
    <>
      <Avatar person={row.author} size={26} />
      <span style={{ minWidth: 0 }}>
        <b className="cut"><Marked text={row.title} ranges={wordRanges(row.title, text)} /></b>
        <small className="cut">{row.repo} #{row.number} by {row.author.name}</small>
        {found && <span className={css.found}>{found.label && <span>{found.label}</span>}<span className={`cut ${found.kind === 'comment' ? '' : css.code}`}><Marked text={found.text} ranges={wordRanges(found.text, text)} /></span></span>}
      </span>
      <span className={css.st}>{row.view ? STATUS[row.view] : ''}</span>
    </>
  );
}
