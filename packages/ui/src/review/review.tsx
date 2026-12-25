import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Boot, Comparison, DraftData, Fresh, PanelPlace, Suggestion } from '@insight/engine';
import type { Nav, ReviewCommand, Target } from '../app.tsx';
import { agoIn, Back, bits, Button, ChoiceMenu, dialogOpen, Empty, Icon, SearchButton, Segments, namesOf, Spinner, typing, useClock, type Choice } from '../bits.tsx';
import { act, actNow, useComparison, usePatches, usePull, type Pair } from '../data.ts';
import { call } from '../engine.ts';
import { generate } from '../inbox.tsx';
import type { FileRef } from '../md.tsx';
import { CodeBones, TreeBones, useWait } from '../skeleton.tsx';
import { notify } from '../toasts.tsx';
import { CompareBar, RevisionMenu } from './compare.tsx';
import { Diff, step, type DiffHandle } from './diff.tsx';
import { useHeld } from './hold.ts';
import { HoverPop, useHover, wordsOf } from './hover.tsx';
import { countIn, findInLine, forgetTexts, hasSpot, linesOf, Matches, oldText, sameLine, sameRemoved, spotKey, textAt, warmTexts, wholeLines, type Line, type Match, type Spot } from './lines.ts';
import type { Mark, Marks } from './marks.ts';
import { dropDraft, isResolved, newDraft, NotesAt, RoomContext, type CommentDraft, type Placed, type Room } from './notes.tsx';
import { OpenFile } from './openfile.tsx';
import { ActivityPanel, AskPanel, ThreadsPanel } from './panels.tsx';
import css from './review.module.css';
import { Decide, myReview } from './submit.tsx';
import { Suggest } from './suggest.tsx';
import { sortFiles, Tree } from './tree.tsx';
import { PANELS, ReviewShape, type PanelId } from './waiting.tsx';

type Mode = 'unified' | 'split' | 'edit';
type Show = 'all' | 'unresolved' | 'none';
type Whole = { before: string | null; after: string | null };
type Find = { q: string; exact: boolean; all: boolean; at: number };
const NO_LINES: Line[] = [];
const isSuggestion = (d: { type: string }): d is CommentDraft & { suggestion: Suggestion } => { const c = d as CommentDraft; return c.type === 'comment' && !!c.suggestion && !c.origin && !c.body; };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Review({ id, target, visit, boot, nav, run }: { id: string; target: Target | undefined; visit: number; boot: Boot; nav: Nav; run: RefObject<((c: ReviewCommand) => void) | null> }) {
  useClock();
  const latest = usePull(id);
  const patchQuery = usePatches(id);
  const { settings } = boot;
  const [path, setPath] = useState<string | null>(target?.path ?? null);
  const sourceName = useCallback((s: string) => boot.sources.find((x) => x.id === s)?.name ?? s, [boot.sources]);
  const [pair, setPair] = useState<Pair | null>(null);
  const { view, news, show: showNews } = useHeld(latest.data, patchQuery.data, path, settings, sourceName);

  // A force push can remove a revision that is being compared.
  const known = latest.data?.pull.revisions;
  const lost = pair !== null && known !== undefined && !(known.some((r) => r.id === pair.base) && known.some((r) => r.id === pair.revision));
  useEffect(() => {
    if (!lost) return;
    setPair(null);
    notify({ tone: 'info', title: 'Showing all changes', text: 'A revision you were comparing is not part of the pull request any more.' });
  }, [lost]);
  const compared = useComparison(id, lost ? null : pair);
  const comparison = pair && !lost ? compared.data : undefined;
  const all = view?.detail.files;
  const files = useMemo(() => {
    if (!pair || lost) return sortFiles(all ?? []);
    const viewed = new Set(all?.flatMap((f) => (f.viewed ? [f.path] : [])));
    return sortFiles((comparison?.files ?? []).map((f) => ({ ...f, viewed: viewed.has(f.path) })));
  }, [all, pair, lost, comparison?.files]);
  const file = files.find((f) => f.path === path) ?? null;
  // Opens on the first file you have not seen yet.
  useEffect(() => { if (files.length && !file) setPath((files.find((f) => !f.viewed) ?? files[0]!).path); }, [files, file]);
  useEffect(() => { if (latest.data?.row.unread) void act('seen', { id }); }, [id, latest.data?.row.unread, latest.data?.pull.updatedAt]);

  // Shows what is stored right away, and asks the client what is new.
  useEffect(() => { void call('refresh', { id }).catch(() => {}); }, [id, visit]);

  const phase = useWait(!latest.data || !view);
  if (!latest.data || !view || phase !== 'ready') {
    const gone = latest.data === null || latest.error;
    const away = boot.client.state === 'offline' || boot.client.state === 'signedOut';
    if (!gone && (view || !(away || patchQuery.error))) return <ReviewShape on={phase === 'shape'} pull={latest.data?.pull} boot={boot} nav={nav} />;
    return (
      <div className={css.app}>
        <header className={bits.head}><Back label="Back to inbox" onClick={nav.back} /><h1 className={`${css.title} ${bits.grab}`}>{latest.data?.pull.title ?? ''}</h1></header>
        {gone ? <Empty title="This pull request cannot be opened"><span>{latest.error ? errorText(latest.error) : 'It is no longer available.'}</span><Button onClick={nav.back}>Back</Button></Empty>
          : away ? <Empty title="The code is not on this Mac yet"><span>Insight gets it as soon as the client is connected again.</span></Empty>
            : <Empty title="The changes could not be read"><span>{errorText(patchQuery.error)}</span><Button onClick={() => void patchQuery.refetch()}>Try again</Button></Empty>}
      </div>
    );
  }
  return <Open pair={lost ? null : pair} setPair={setPair} comparison={comparison} compareError={pair && compared.error} retryCompare={() => void compared.refetch()} id={id} target={target} visit={visit} boot={boot} nav={nav} run={run} view={view} news={news} showNews={showNews} files={files} path={file?.path ?? null} setPath={setPath} fresh={latest.data} freshPatches={patchQuery.data} />;
}

function Open({ pair, setPair, comparison, compareError, retryCompare, id, target, visit, boot, nav, run, view, news, showNews, files, path, setPath, fresh, freshPatches }: {
  pair: Pair | null; setPair(p: Pair | null): void; comparison: Comparison | undefined; compareError: Error | null; retryCompare(): void;
  id: string; target: Target | undefined; visit: number; boot: Boot; nav: Nav; run: RefObject<((c: ReviewCommand) => void) | null>;
  view: NonNullable<ReturnType<typeof useHeld>['view']>; news: ReturnType<typeof useHeld>['news']; showNews(): void; files: ReturnType<typeof sortFiles>; path: string | null; setPath(p: string): void;
  fresh: NonNullable<ReturnType<typeof usePull>['data']>; freshPatches: ReturnType<typeof usePatches>['data'];
}) {
  const { detail, patchOf: allPatches } = view;
  const patchOf = useMemo(() => (pair ? new Map(comparison?.patches.map((p) => [p.path, p.patch])) : allPatches), [pair, comparison?.patches, allPatches]);
  const { settings, capabilities } = boot;
  const { pull } = detail;
  const revision = pair?.revision ?? pull.revision;
  /** Tells the whole change and every comparison apart. */
  const scope = pair ? `${pair.base}..${pair.revision}` : revision;
  /** Notes belong to the newest revision, so they only fit next to that code. */
  const newest = revision === pull.revision;
  const comparing = useWait(pair !== null && !comparison && !compareError);
  const me = boot.reviewer ?? { id: '', name: 'You' };
  const file = files.find((f) => f.path === path) ?? null;
  const patch = path ? patchOf.get(path) ?? null : null;

  const [edit, setEdit] = useState(false);
  const mode: Mode = edit ? 'edit' : settings.diffStyle;
  const [show, setShow] = useState<Show>('all');
  const [find, setFind] = useState<Find | null>(null);
  const [lastFind, setLastFind] = useState({ q: '', exact: false, all: false });
  const [opening, setOpening] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const [tabs, setTabs] = useState<Partial<Record<PanelPlace, PanelId>>>({});
  const [openChat, setOpenChat] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Room['replyTo']>(null);
  const [compose, setCompose] = useState<Room['compose']>(null);
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [glow, setGlow] = useState<{ from: Spot; to: number; stay?: boolean } | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [whole, setWhole] = useState<Map<string, Whole>>(new Map());
  /** Files that show every line, not just the changed parts. */
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<{ spot: Spot; word: number } | null>(null);
  const diff = useRef<DiffHandle>(null);
  const pane = useRef<HTMLDivElement>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const wide = useWide();

  const wholeKey = `${scope} ${path}`;
  const contents = path ? whole.get(wholeKey) ?? null : null;
  const full = opened.has(wholeKey) ? contents : null;
  const lines = useMemo(() => (patch === null ? NO_LINES : full?.after ? wholeLines(patch, full.after) : linesOf(patch)), [patch, full]);
  /** Gets the whole file, for lines the change does not include. */
  const load = useCallback(async (p: string): Promise<Whole> => {
    const f = files.find((x) => x.path === p);
    const get = (side: 'old' | 'new', name: string) => call('content', { id, path: name, side, revision }).then((r) => r.content);
    if (pair) {
      const after = f?.status === 'deleted' ? null : await get('new', p);
      const patch = patchOf.get(p);
      return { before: after !== null && patch != null && f?.status !== 'added' ? oldText(patch, after) : null, after };
    }
    const [before, after] = await Promise.all([f?.status === 'added' ? null : get('old', p), f?.status === 'deleted' ? null : get('new', p)]);
    return { before, after };
  }, [files, id, pair, revision, patchOf]);
  const fetchWhole = useCallback(async (p: string) => {
    const w = await load(p);
    setWhole((m) => new Map(m).set(`${scope} ${p}`, w));
  }, [load, scope]);
  const expand = useCallback(async (p: string) => { await fetchWhole(p); setOpened((s) => new Set(s).add(`${scope} ${p}`)); }, [fetchWhole, scope]);

  // ---- Going to a place ----

  /** Where to scroll as soon as that file is on screen. */
  const [goal, setGoal] = useState<{ path: string; spot: Spot; to: number; soft: boolean; n: number } | null>(null);
  const count = useRef(0);
  const goTo = useCallback((p: string, spot: Spot | null, to?: number, inComparison = false) => {
    const have = files.some((f) => f.path === p);
    // Places outside of a comparison are in the whole change.
    const leave = pair !== null && detail.files?.some((f) => f.path === p) === true && (!have || (!inComparison && spot !== null && (!newest || spot.side === 'old')));
    if (leave) setPair(null);
    else if (!have) { notify({ tone: 'info', title: 'Not in this pull request', text: `${p} is not one of the changed files.` }); return; }
    setDrawer(null);
    setEdit(false);
    setCompose(null);
    const same = p === path;
    if (!same) setPath(p);
    setGoal(spot && { path: p, spot, to: Math.max(to ?? spot.line, spot.line), soft: same, n: ++count.current });
  }, [files, path, setPath, pair, newest, detail.files, setPair]);
  const goRef = useCallback((r: FileRef) => goTo(r.path, r.from ? { side: 'new', line: r.from } : null, r.to), [goTo]);
  useEffect(() => {
    if (!goal || goal.path !== path || !file || comparing !== 'ready') return;
    if (!hasSpot(lines, goal.spot) && !full && capabilities.fileContent && patch !== null) {
      const { n } = goal;
      expand(goal.path).catch((e) => { setGoal((g) => (g?.n === n ? null : g)); notify({ tone: 'bad', title: 'That line could not be shown', text: errorText(e) }); });
      return;
    }
    if (hasSpot(lines, goal.spot)) {
      const { spot, to, soft } = goal;
      requestAnimationFrame(() => requestAnimationFrame(() => diff.current?.reveal(spot, soft ? 'smooth' : 'instant')));
      setGlow({ from: spot, to });
    }
    setGoal(null);
  }, [goal, path, file, lines, full, patch, capabilities.fileContent, expand, comparing]);
  useEffect(() => {
    if (!glow || glow.stay) return;
    const t = setTimeout(() => setGlow(null), 1800);
    return () => clearTimeout(t);
  }, [glow]);
  useEffect(() => { if (target) goTo(target.path, target.line ? { side: target.side ?? 'new', line: target.line } : null); }, [visit]);
  useEffect(() => { setCursor(null); setReplyTo(null); setCompose((c) => (c?.path === path ? c : null)); }, [path]);
  useEffect(() => { setCursor(null); setCompose(null); }, [scope]);

  // ---- Updates that wait ----

  const stale = fresh.pull.revision !== pull.revision;
  const anchor = useRef<{ side: Spot['side']; line: number; text: string; y: number } | null>(null);
  // The bar takes its room from the code that has scrolled past, so the lines on screen stay where they are.
  const bar = useRef<HTMLDivElement>(null);
  const told = news !== null && !edit;
  useLayoutEffect(() => {
    const code = diff.current?.scroller();
    const h = bar.current?.offsetHeight;
    if (!code || !h) return;
    const content = code.firstElementChild as HTMLElement | null;
    const below = content ? content.offsetTop + content.offsetHeight - code.offsetTop - code.scrollTop - code.clientHeight : h;
    if (below < h) code.style.setProperty('--room', `${h - below + 8}px`);
    code.scrollTop += h;
    return () => { code.scrollTop -= h; code.style.removeProperty('--room'); };
  }, [told, path]);
  /** Every choice shows the newest state of the pull request. */
  const compare = (p: Pair | null) => { setEdit(false); setGoal(null); if (stale) showNews(); setPair(p); };
  /** What the bar can show: the whole change again, or only what the push changed. */
  const pushed: Pair | null = news?.push && capabilities.compareRevisions && fresh.pull.revisions.some((r) => r.id === detail.pull.revision) ? { base: detail.pull.revision, revision: fresh.pull.revision } : null;
  const reveal = () => {
    if (news?.push && pair) return compare(newest ? { base: pair.base, revision: fresh.pull.revision } : pair);
    if (news?.push) {
      const top = diff.current?.top();
      const text = top ? textAt(lines, top) : undefined;
      const from = diff.current?.scroller()?.getBoundingClientRect().top;
      if (top && from !== undefined && text !== undefined) anchor.current = { side: top.side, line: top.line, y: from + top.offset, text };
    }
    if (show === 'none' && !news?.push) setShow('unresolved');
    const first = news?.first;
    showNews();
    if (first && path) requestAnimationFrame(() => {
      const el = diff.current?.lineElement(first);
      const box = pane.current?.getBoundingClientRect();
      const y = el?.getBoundingClientRect().top;
      if (!box || y === undefined || y < box.top || y > box.bottom - 120) diff.current?.reveal(first);
    });
  };
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (!a) return;
    const line = sameLine(lines, a.side, a.text, a.line);
    const back = () => {
      const from = diff.current?.scroller()?.getBoundingClientRect().top;
      if (line !== null && from !== undefined) diff.current?.restore({ side: a.side, line, offset: a.y - from });
    };
    back();
    requestAnimationFrame(back);
  }, [scope]);

  // ---- Notes ----

  const hiddenSources = settings.hiddenSources;
  const placed = useMemo(() => {
    const at = new Map<string, { spot: Spot; at: Placed }>();
    const outside: { spot: Spot; at: Placed }[] = [];
    if (show === 'none' || !path || !newest) return { at, outside };
    const wholePatch = pair && linesOf(allPatches.get(path) ?? '');
    const put = (where: Spot, add: (p: Placed) => void, onScreen = false) => {
      // Removed lines are counted from another start in a comparison.
      const line = wholePatch && where.side === 'old' && !onScreen ? sameRemoved(wholePatch, lines, where.line) : where.line;
      if (line === null) return;
      const spot = { side: where.side, line };
      const key = spotKey(spot);
      let e = at.get(key);
      if (!e) at.set(key, e = { spot, at: { threads: [], annotations: [], drafts: [] } });
      add(e.at);
    };
    for (const t of detail.threads) if (t.path === path && !(show === 'unresolved' && isResolved(detail, t) && !unfolded.has(t.id))) put({ side: t.side, line: t.line ?? 0 }, (p) => p.threads.push(t));
    for (const a of detail.annotations) if (a.path === path && !hiddenSources.includes(a.source)) put({ side: a.side, line: a.endLine }, (p) => p.annotations.push(a));
    for (const d of detail.drafts) {
      if (d.type !== 'comment' || d.path !== path) continue;
      // Drafts already moved to their place in the new version, but the old one is still on screen.
      const held = stale && d.line && d.lineText !== undefined ? sameLine(lines, d.side, d.lineText, d.line) : null;
      put({ side: d.side, line: held ?? (d.outdated ? 0 : d.line ?? 0) }, (p) => p.drafts.push(d), held !== null);
    }
    for (const [key, e] of [...at]) if (!hasSpot(lines, e.spot)) { at.delete(key); if (!pair) outside.push(e); }
    return { at, outside: outside.sort((a, b) => a.spot.line - b.spot.line) };
  }, [detail, path, show, hiddenSources, lines, stale, unfolded, pair, newest, allPatches]);
  const composing = compose && compose.path === path ? compose : null;
  const spots = useMemo(() => {
    const all = new Map([...placed.at].map(([k, e]) => [k, e.spot]));
    if (composing) all.set(spotKey(composing), { side: composing.side, line: composing.line });
    return [...all.values()].sort((a, b) => a.line - b.line);
  }, [placed, composing]);

  /** The place of a line of this screen in the whole change, which is where comments go. */
  const placeOf = useCallback((p: string, s: Spot): Spot | null => {
    if (!pair || s.side === 'new') return s;
    const kept = lines.find((l) => l.old === s.line && l.new !== null);
    if (kept) return { side: 'new', line: kept.new! };
    const line = sameRemoved(lines, linesOf(allPatches.get(p) ?? ''), s.line);
    return line === null ? null : { side: 'old', line };
  }, [pair, lines, allPatches]);
  const addComment = useCallback(async (c: Extract<DraftData, { type: 'comment' }>) => {
    const text = c.line === null ? undefined : textAt(linesOf((c.origin ? allPatches : patchOf).get(c.path) ?? ''), { side: c.side, line: c.line }) ?? (c.path === path && !(c.origin && c.side === 'old') ? textAt(lines, { side: c.side, line: c.line }) : undefined);
    // An annotation knows its place already. Your own words are on a line of this screen.
    const place = c.line === null || c.origin ? null : placeOf(c.path, { side: c.side, line: c.line });
    if (place) c = { ...c, side: place.side, line: place.line };
    let { line } = c;
    let { suggestion } = c;
    if (stale && line !== null && text !== undefined) {
      const next = freshPatches?.files.find((f) => f.path === c.path)?.patch;
      const moved = next ? sameLine(linesOf(next), c.side, text, line) : null;
      if (moved === null) { notify({ tone: 'warn', title: 'That line changed', text: 'Show the new changes first, then comment on them. Your text is kept.' }); return false; }
      if (suggestion) suggestion = { ...suggestion, startLine: suggestion.startLine + moved - line, endLine: suggestion.endLine + moved - line };
      line = moved;
    }
    if (show === 'none') setShow('unresolved');
    return newDraft(id, { ...c, line, ...(suggestion ? { suggestion } : {}), ...(text !== undefined ? { lineText: text } : {}) });
  }, [id, lines, patchOf, allPatches, path, stale, freshPatches, show, placeOf]);

  const room: Room = {
    id, boot, detail, me, openChat, setOpenChat, replyTo, setReplyTo, unfolded, compose, setCompose, addComment, go: goRef, now: Date.now(),
    unfold: (t, open) => setUnfolded((s) => { const n = new Set(s); if (open) n.add(t); else n.delete(t); return n; }),
  };
  const canComment = pull.state === 'open' && newest;
  const startComment = useCallback((s: Spot) => {
    hover.hide();
    const place = placeOf(path!, s);
    if (!place) { notify({ tone: 'info', title: 'You cannot comment on this line', text: `It was only in an earlier revision and never in ${pull.targetBranch}. Comment on a line next to it instead.` }); return; }
    setReplyTo(null);
    setCompose({ ...(place.side === 'new' ? place : s), path: path! });
  }, [path, placeOf, pull.targetBranch]);

  // ---- Find ----

  const q = find?.q ?? '';
  const matches = useMemo(() => new Matches(path ?? '', lines, q, find?.exact ?? false), [q, find?.exact, lines, path]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    if (!q) return m;
    for (const f of files) { const p = patchOf.get(f.path); const n = f.path === path ? matches.length : p ? countIn(p, q, find!.exact) : 0; if (n) m.set(f.path, n); }
    return m;
  }, [q, find?.exact, files, patchOf, matches, path]);
  const before = useMemo(() => { let n = 0; for (const f of files) { if (f.path === path) break; n += counts.get(f.path) ?? 0; } return n; }, [counts, files, path]);
  // Read every file before the first key press, and let go of the text afterwards.
  const finding = find !== null;
  useEffect(() => (finding ? warmTexts([...patchOf.values()].filter((p) => p !== null)) : forgetTexts()), [finding, patchOf]);
  const total = find?.all ? [...counts.values()].reduce((a, b) => a + b, 0) : matches.length;
  const current: Match | undefined = matches.get(Math.min(find?.at ?? 0, matches.length - 1));
  const jump = useRef<'first' | 'last' | null>(null);
  const seek = useCallback((m: Match | undefined, soft = true) => { if (m) diff.current?.reveal(m, soft ? 'smooth' : 'instant'); }, []);
  // The first match of a new search, or of the file that find moved on to.
  useEffect(() => {
    if (!find || !q) return;
    const last = jump.current === 'last';
    const moved = jump.current !== null;
    jump.current = null;
    const at = last ? matches.length - 1 : 0;
    setFind((f) => f && { ...f, at });
    const go = () => seek(matches.get(at), !moved);
    if (moved) requestAnimationFrame(() => requestAnimationFrame(go)); else go();
  }, [q, find?.exact, find?.all, path]);
  const next = useCallback((by: 1 | -1) => {
    if (!find) return;
    const at = Math.min(find.at, Math.max(0, matches.length - 1)) + by;
    if (at >= 0 && at < matches.length) { setFind({ ...find, at }); seek(matches.get(at)); return; }
    if (find.all && counts.size > (matches.length ? 1 : 0)) {
      const i = files.findIndex((f) => f.path === path);
      for (let k = 1; k <= files.length; k++) {
        const f = files[(i + by * k + files.length * 2) % files.length]!;
        if (counts.has(f.path) && f.path !== path) { jump.current = by > 0 ? 'first' : 'last'; setPath(f.path); return; }
      }
    }
    if (!matches.length) return;
    const round = (at + matches.length) % matches.length;
    setFind({ ...find, at: round });
    seek(matches.get(round));
  }, [find, matches, counts, files, path, seek, setPath]);
  const openFind = () => {
    // On screen before the next key press, so that nothing you type gets lost.
    flushSync(() => { setEdit(false); setFind((f) => f ?? { ...lastFind, at: 0 }); });
    findBox.current?.focus();
    findBox.current?.select();
  };
  const closeFind = () => { if (find) setLastFind({ q: find.q, exact: find.exact, all: find.all }); setFind(null); pane.current?.focus({ preventScroll: true }); };

  // ---- Hover ----

  const hover = useHover(capabilities.hover && boot.client.state !== 'offline' && (!stale || pair !== null), id, revision, path, pair?.base);
  const marks = useMemo((): Marks => {
    const m = new Map<string, Mark[]>();
    const put = (s: Spot, mark: Mark) => { const k = spotKey(s); const l = m.get(k); if (l) l.push(mark); else m.set(k, [mark]); };
    if (show !== 'none' && newest) {
      for (const a of detail.annotations) {
        if (a.path !== path || hiddenSources.includes(a.source) || a.startColumn === undefined || a.endColumn === undefined || a.stale) continue;
        if (pair && a.side === 'old') continue;
        for (let n = a.startLine; n <= a.endLine; n++) put({ side: a.side, line: n }, { start: n === a.startLine ? a.startColumn - 1 : 0, end: n === a.endLine ? a.endColumn - 1 : (textAt(lines, { side: a.side, line: n }) ?? '').length, name: 'note' });
      }
    }
    if (hover.shown) { const w = hover.shown.word; put(w, { start: w.start, end: w.end, name: 'word' }); }
    const words = hover.known.size ? new RegExp(`(?<![\\p{L}\\p{N}_$])(?:${[...hover.known].map((w) => w.replace(/\$/g, '\\$')).join('|')})(?![\\p{L}\\p{N}_$])`, 'gu') : null;
    if (!m.size && !words && !q) return null;
    return (spot, text) => [
      ...(words ? [...text.matchAll(words)].map((x): Mark => ({ start: x.index, end: x.index + x[0].length, name: 'known' })) : []),
      ...(m.get(spotKey(spot)) ?? []),
      ...(q ? findInLine(text, q, find!.exact).map(([start, end]): Mark => ({ start, end, name: current && current.side === spot.side && current.line === spot.line && current.start === start ? 'current' : 'match' })) : []),
    ];
  }, [detail.annotations, path, lines, show, hiddenSources, hover.known, hover.shown, q, find?.exact, pair, newest, current?.side, current?.line, current?.start]);

  // ---- Commands and keys ----

  const setStyle = (diffStyle: 'unified' | 'split') => { setEdit(false); if (settings.diffStyle !== diffStyle) void act('setSettings', { diffStyle }); };
  run.current = (c) => {
    if (c === 'file') flushSync(() => setOpening(true));
    else if (c === 'find') openFind();
    else if (c === 'findNext') { if (find) next(1); else openFind(); }
    else if (c === 'findPrevious') { if (find) next(-1); else openFind(); }
    else setStyle(c);
  };
  useEffect(() => () => { run.current = null; }, [run]);
  const pickFile = useCallback((p: string) => { setDrawer(null); setPath(p); setEdit(false); }, [setPath]);
  /** Only the newest code of a file in the whole change can be ticked. */
  const tickable = useMemo(() => (pair ? new Set(newest ? detail.files?.map((f) => f.path) : []) : null), [pair, newest, detail.files]);
  const setViewed = useCallback((p: string, viewed: boolean) => {
    if (tickable && !tickable.has(p)) return;
    if (viewed && stale && freshPatches?.files.find((f) => f.path === p)?.patch !== allPatches.get(p)) return notify({ tone: 'warn', title: 'That file just changed', text: 'Show the new changes before you mark it as viewed.' });
    void actNow(id, (d) => ({ ...d, files: d.files && d.files.map((f) => (f.path === p ? { ...f, viewed } : f)) }), 'setViewed', { id, path: p, viewed });
  }, [id, stale, freshPatches, allPatches, tickable]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || dialogOpen() || e.defaultPrevented) return;
      if (e.key === ']' || e.key === '[') { const i = files.findIndex((f) => f.path === path) + (e.key === ']' ? 1 : -1); if (files[i]) pickFile(files[i].path); }
      else if (e.key === 'v' && file) setViewed(file.path, !file.viewed);
      else if (e.key === 'Escape') { if (hover.shown) hover.hide(); else if (drawer) setDrawer(null); else if (find) closeFind(); }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  /** Arrow keys walk through the lines and words, and C comments. */
  const onPaneKey = (e: Key) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || (e.target as HTMLElement).closest('button, a, article')) return;
    const by = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0;
    if (by) {
      e.preventDefault();
      const top = cursor?.spot ?? diff.current?.top() ?? null;
      const spot = step(lines, top && { side: top.side, line: top.line }, cursor ? by : 0);
      hover.hide();
      if (spot) { setCursor({ spot, word: -1 }); keepVisible(diff.current, spot, pane.current); }
    } else if (cursor && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const el = diff.current?.lineElement(cursor.spot);
      const words = el ? wordsOf(el) : [];
      const word = Math.max(0, Math.min(words.length - 1, cursor.word + (e.key === 'ArrowRight' ? 1 : -1)));
      if (words[word]) { setCursor({ ...cursor, word }); hover.ask(words[word], 0); }
    } else if (cursor && canComment && (e.key === 'c' || e.key === 'Enter')) { e.preventDefault(); startComment(cursor.spot); }
  };

  // ---- Panels ----

  const badges = useMemo(() => {
    const m = new Map<string, number>();
    if (!newest) return m;
    const accepted = new Set(detail.drafts.map((d) => d.type === 'comment' && d.origin && `${d.origin.source}\n${d.origin.annotationId}`));
    for (const a of detail.annotations) if (!hiddenSources.includes(a.source) && !accepted.has(`${a.source}\n${a.id}`)) m.set(a.path, (m.get(a.path) ?? 0) + 1);
    return m;
  }, [detail.annotations, detail.drafts, hiddenSources, newest]);
  const order = useMemo(() => new Map(files.map((f, i) => [f.path, i])), [files]);
  const openThreads = detail.threads.filter((t) => !isResolved(detail, t)).length;
  const label = (p: PanelId) => ({ files: 'Files', ai: 'Ask AI', threads: openThreads ? `Threads ${openThreads}` : 'Threads', activity: 'Activity' })[p];
  const inPlace = (place: PanelPlace) => PANELS.filter((p) => settings.panels[p] === place);
  const body = (p: PanelId): ReactNode => {
    if (p === 'files') return comparing !== 'ready' ? <TreeBones on={comparing === 'shape'} /> : <Tree tickable={tickable} files={files} path={path} badges={q ? counts : badges} badgeName={q ? 'matches' : 'annotations'} onPick={pickFile} onViewed={setViewed} onOpenFile={() => setOpening(true)} />;
    if (p === 'ai') return <AskPanel id={id} detail={detail} boot={boot} path={path} go={goRef} />;
    if (p === 'threads') return <ThreadsPanel detail={detail} me={me} order={order} here={here} go={(t) => {
      setHere(t.thread ?? null);
      if (show === 'none' || (t.done && show === 'unresolved')) setShow(t.done ? 'all' : 'unresolved');
      if (t.thread) room.unfold(t.thread, true);
      if (t.path) goTo(t.path, t.line ? { side: t.side, line: t.line } : null);
    }} />;
    return <ActivityPanel detail={detail} go={goRef} />;
  };
  const dock = (place: 'left' | 'right' | 'bottom') => {
    const list = inPlace(place);
    if (!list.length) return null;
    const on = tabs[place] && list.includes(tabs[place]) ? tabs[place] : list[0]!;
    const drawerOnly = place === 'left' ? wide < 900 : place === 'right' ? wide < 1100 : false;
    const plain = list.length === 1 && on === 'files';
    return (
      <aside className={`${css[place]} ${drawer === place ? css.in : ''}`} aria-label={place === 'left' ? 'Left panel' : place === 'right' ? 'Side panel' : 'Bottom panel'} inert={drawerOnly && drawer !== place}>
        {!plain && <div className={css.tabs} role="group" aria-label="Panels">{list.map((p) => <button key={p} type="button" aria-pressed={p === on} onClick={() => setTabs({ ...tabs, [place]: p })}>{label(p)}</button>)}</div>}
        {body(on)}
      </aside>
    );
  };

  // ---- Header ----

  const mine = myReview(fresh, boot.reviewer?.id);
  const { outdated } = fresh.approvals;
  const late = outdated.length ? `${namesOf(outdated, me.id)} approved an earlier revision` : '';
  const status = `${mine ? `. You ${{ approve: 'approved', requestChanges: 'requested changes', comment: 'commented' }[mine.decision]} ${agoIn(mine.at)}` : ''}`;
  const modes: Choice<Mode>[] = [
    { value: 'unified', label: 'Unified', tip: 'One column', icon: 'unified' }, { value: 'split', label: 'Split', tip: 'Old and new side by side', icon: 'split' },
    { value: 'edit', label: 'Suggest edit', tip: capabilities.fileContent ? 'Edit the file and send it as a suggestion' : 'Your client does not send whole files', icon: 'edit', disabled: !capabilities.fileContent || !canComment || file?.status === 'deleted' },
  ];
  const shows: Choice<Show>[] = [
    { value: 'all', label: 'All comments', tip: 'Resolved ones are folded', icon: 'comment' }, { value: 'unresolved', label: 'Unresolved', tip: 'Hide resolved comments', icon: 'unresolved' }, { value: 'none', label: 'No comments', tip: 'Show only the code', icon: 'hidden' },
  ];
  const walk = fresh.row.walkthrough;
  const saved = detail.drafts.filter((d): d is CommentDraft & { suggestion: Suggestion } => isSuggestion(d) && d.path === path);
  const wholeError = useWholeForEdit(edit, path, contents, fetchWhole);
  const showLine = (n: number) => goTo(path!, { side: 'new', line: n });

  return (
    <RoomContext.Provider value={room}>
      <div className={css.app} ref={root}>
        <header className={`${bits.head} ${css.head}`}>
          <Back label="Back to inbox" onClick={nav.back} />
          <div className={`${css.name} ${bits.grab}`}>
            <h1 className={css.title} title={pull.title}>{pull.title}</h1>
            <div className={`${css.sub} cut`} title={`${pull.repo} #${pull.number} by ${pull.author.name}, from ${pull.sourceBranch} into ${pull.targetBranch}${status}${late && `. ${late}`}`}>{late && <><b>{late}.</b> </>}{pull.repo} #{pull.number} by {pull.author.name}{!late && <>, from <code>{pull.sourceBranch}</code> into <code>{pull.targetBranch}</code>{status}</>}</div>
          </div>
          <Age fresh={fresh.fresh} offline={boot.client.state === 'offline' || boot.client.state === 'signedOut'} again={() => void act('refresh', { id, again: true })} />
          <SearchButton className={css.srch} onClick={() => nav.openSearch()} />
          <div className={css.brk} />
          {walk === 'busy' ? <Button className={`${css.wk} ${css.tight}`} aria-label="Generating, watch it being written" title="Watch it being written" onClick={() => nav.go({ at: 'walkthrough', id })}><Spinner /><span className={css.lbl}>Generating</span></Button>
            : <Button className={`${css.wk} ${css.tight}`} aria-label={walk === 'ready' ? 'Walkthrough' : 'Generate walkthrough'} title={walk === 'ready' ? 'Walkthrough' : 'Generate a walkthrough'} onClick={() => (walk === 'ready' ? nav.go({ at: 'walkthrough', id }) : generate(id))}><Icon name="walk" size={13} width={1.5} /><span className={css.lbl}>Walkthrough</span></Button>}
          <ChoiceMenu label="View" choices={modes} value={mode} className={`${css.dd} ${css.tight}`} labelClass={css.lbl} onPick={(m) => { if (m === 'edit') { setFind(null); setCompose(null); setEdit(true); } else setStyle(m); }} />
          {(capabilities.compareRevisions || pair) && <RevisionMenu detail={fresh} me={boot.reviewer?.id} pair={pair} className={css.dd} labelClass={css.lbl} onPick={compare} />}
          <ChoiceMenu label="Comments" choices={shows} value={show} className={`${css.dd} ${css.tight}`} labelClass={css.lbl} onPick={(s) => { setShow(s); setReplyTo(null); }} />
          <Decide id={id} shown={pull.revision} detail={fresh} boot={boot} open={submitting} setOpen={setSubmitting} />
        </header>
        <div className={css.cols}>
          {drawer && <button type="button" className={css.scrim} aria-label="Close panel" onClick={() => setDrawer(null)} />}
          {dock('left')}
          <main className={css.diff}>
            {pair && <CompareBar key={scope} detail={fresh} boot={boot} pair={pair} data={comparison} onPick={compare} onRef={(r) => goTo(r.path, r.from ? { side: 'new', line: r.from } : null, r.to, true)} />}
            <div className={css.bar}>
              {inPlace('left').length > 0 && <button type="button" className={`${css.tgl} ${css.forLeft}`} aria-label={label(inPlace('left')[0]!)} onClick={() => setDrawer('left')}><Icon name="folder" width={1.2} /><span className={css.lbl}>{label(inPlace('left')[0]!)}</span></button>}
              <span className={`${css.path} cut`} title={file?.previousPath ? `Was ${file.previousPath}` : path ?? ''}>{path}</span>
              {file && <div className={css.barEnd}><span className={css.size}><b>+{file.additions}</b> <i>−{file.deletions}</i></span>
                <button type="button" className={css.mini} aria-label="Find in the diff ⌘F" title="Find in the diff" onClick={openFind}><Icon name="search" size={13} width={1.6} /><kbd>⌘F</kbd></button>
                {inPlace('right').length > 0 && <button type="button" className={`${css.tgl} ${css.forRight}`} aria-label="Ask AI, threads and activity" onClick={() => setDrawer('right')}><Icon name="spark" width={1.3} /><span className={css.lbl}>{label(inPlace('right')[0]!)}</span></button>}</div>}
            </div>
            {find && !edit && (
              <div className={css.find} role="search" aria-label="Find in the diff">
                <div className={css.findBox}><Icon name="search" size={13} width={1.6} />
                  <input ref={findBox} aria-label="Find" autoComplete="off" spellCheck={false} placeholder="Find in the diff" value={find.q} onChange={(e) => setFind({ ...find, q: e.target.value, at: 0 })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); next(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); closeFind(); } }} />
                  <button type="button" aria-pressed={find.exact} aria-label="Match case" title="Match case" onClick={() => setFind({ ...find, exact: !find.exact, at: 0 })}>Aa</button></div>
                <span className={css.found} role="status">{!q ? '' : matches.length ? `${((find.all ? before : 0) + Math.min(find.at, matches.length - 1) + 1).toLocaleString('en')} of ${total.toLocaleString('en')}` : counts.size ? `${[...counts.values()].reduce((a, b) => a + b, 0).toLocaleString('en')} in other files` : 'No matches'}</span>
                <div style={{ display: 'flex' }}><button type="button" className={css.arrow} aria-label="Previous match" title="Previous match  ⇧⌘G" onClick={() => next(-1)}><Icon name="prev" size={12} width={1.6} /></button><button type="button" className={css.arrow} aria-label="Next match" title="Next match  ⌘G" onClick={() => next(1)}><Icon name="next" size={12} width={1.6} /></button></div>
                <Segments label="Where to find" value={find.all ? 'all' : 'file'} items={[['file', 'This file'], ['all', 'All files']]} onPick={(v) => setFind({ ...find, all: v === 'all' })} />
                <button type="button" className={css.doneBtn} onClick={closeFind}>Done</button>
              </div>
            )}
            {news && !edit && (
              <div className={css.newsBar} ref={bar}>
                <button type="button" className={css.news} onClick={reveal}><span role="status">{news.who && <b>{news.who}</b>} {news.what}</span><span>{news.action}</span></button>
                {pushed && <button type="button" className={css.news} onClick={() => compare(pushed)}><span>Show what changed</span></button>}
              </div>
            )}
            {compareError ? <Empty title="These revisions could not be compared"><span>{errorText(compareError)}</span><div style={{ display: 'flex', gap: 8 }}><Button onClick={retryCompare}>Try again</Button><Button kind="quiet" onClick={() => compare(null)}>Show all changes</Button></div></Empty>
              : comparing !== 'ready' ? <CodeBones on={comparing === 'shape'} />
              : !file || !path ? <Empty>{pair ? `Nothing changed between these revisions, except for what may have come in from ${pull.targetBranch}.` : 'This pull request changes no files.'}</Empty>
              : edit ? (contents?.after != null
                ? <Suggest key={wholeKey} path={path} storageKey={`edit ${id} ${wholeKey}`} original={contents.after} saved={saved.map((d) => d.suggestion)} onSave={async (list) => {
                  for (const d of saved) if (!(await dropDraft(id, d.id))) return false;
                  for (const s of list) if (!(await addComment({ type: 'comment', path, side: 'new', line: s.endLine, body: '', suggestion: s }))) return false;
                  return true;
                }} />
                : wholeError ? <Empty title="The file could not be loaded"><span>{wholeError}</span><Button onClick={() => setEdit(false)}>Back to the diff</Button></Empty> : <CodeBones on />)
                : (
                  <div className={css.pane} ref={pane} tabIndex={0} role="region" aria-label={`Changes in ${path}. Use the arrow keys to move through the lines, and C to comment.`} onKeyDown={onPaneKey} onPointerLeave={hover.leave}>
                    {placed.outside.length > 0 && (
                      <div className={css.outside}>
                        {placed.outside.map((e) => <NotesAt key={spotKey(e.spot)} at={e.at} spot={e.spot} composing={false} where={e.spot.line ? <>On line {e.spot.line}, outside this change. {capabilities.fileContent && patch !== null && <button type="button" onClick={() => showLine(e.spot.line)}>Show the line</button>}</> : 'On this file'} />)}
                      </div>
                    )}
                    {patch === null ? <p className={css.plain}>{file.status === 'renamed' && !file.additions && !file.deletions ? `Renamed from ${file.previousPath}. Nothing else changed.` : 'This file is binary or too large to show.'}</p>
                      : <Diff ref={diff} pull={id} revision={scope} file={file} patch={patch} whole={full?.after != null ? full : null} settings={settings} split={mode === 'split'} wrap={wide < 1100 || mode === 'split'} notes={spots} marks={marks}
                        glow={glow ?? (cursor && { from: cursor.spot, to: cursor.spot.line })} onCompose={canComment ? startComment : null} onMove={hover.onMove} onScroll={hover.hide} load={capabilities.fileContent ? () => load(path) : null}
                        renderNotes={(s) => { const e = placed.at.get(spotKey(s)); const on = !!composing && composing.side === s.side && composing.line === s.line; if (!e && !on) return null; return <NotesAt at={e?.at ?? { threads: [], annotations: [], drafts: [] }} spot={s} composing={on} />; }} />}
                  </div>
                )}
            {dock('bottom')}
          </main>
          {dock('right')}
        </div>
        {hover.shown && <HoverPop shown={hover.shown} hidden={hiddenSources} onStay={hover.stay} onLeave={hover.leave} onRef={(r) => { hover.hide(); goRef(r); }} />}
        {opening && <OpenFile files={files} path={path} onClose={() => setOpening(false)} onPick={pickFile} />}
      </div>
    </RoomContext.Provider>
  );
}

/** Says how old this is when it could not be refreshed. It has its own place in the header, so the code never moves. */
function Age({ fresh, offline, again }: { fresh: Fresh; offline: boolean; again(): void }) {
  const slow = useWait(fresh.state === 'checking' && !offline) === 'shape';
  const saved = fresh.at ? `Saved ${agoIn(fresh.at)}` : '';
  if (offline) return saved ? <div className={css.age} role="status">{saved}</div> : null;
  if (slow || fresh.state === 'checking') return slow ? <div className={css.age} title={saved}><Spinner size={12} />Refreshing</div> : null;
  if (fresh.state === 'ok') return null;
  return <div className={css.age} role="status" title={fresh.message}><span>Could not refresh. {saved}</span><button type="button" onClick={again}>Try again</button></div>;
}

function keepVisible(diff: DiffHandle | null, spot: Spot, pane: HTMLElement | null) {
  const line = diff?.lineElement(spot)?.getBoundingClientRect();
  const box = pane?.getBoundingClientRect();
  if (!line || !box || line.top < box.top + 40 || line.bottom > box.bottom - 40) diff?.reveal(spot, 'instant');
}

function useWide() {
  const [w, setW] = useState(innerWidth);
  useEffect(() => { const f = () => setW(innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return w;
}

function useWholeForEdit(edit: boolean, path: string | null, full: Whole | null, expand: (p: string) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!edit || !path || full) return;
    setError(null);
    expand(path).catch((e) => setError(errorText(e)));
  }, [edit, path, full, expand]);
  return error;
}
