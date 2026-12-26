import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Boot, Comparison, DraftData, FileInfo, Fresh, PanelPlace, Snapshot, Suggestion } from '@insight/engine';
import type { Nav, ReviewCommand, Target } from '../app.tsx';
import { PullBar } from '../bar.tsx';
import { agoIn, Button, ChoiceMenu, dialogOpen, Empty, Icon, namesOf, Spinner, typing, useClock, type Choice } from '../bits.tsx';
import { act, actNow, useComparison, useSnapshot, usePatches, usePull, type Pair } from '../data.ts';
import { call } from '../engine.ts';
import type { FileRef } from '../md.tsx';
import { Resizer } from '../resize.tsx';
import { CodeBones, TreeBones, useWait } from '../skeleton.tsx';
import { notify } from '../toasts.tsx';
import { CompareBar, PastBar, RevisionMenu } from './compare.tsx';
import { Diff, HEAD, step, type DiffHandle, type Entry, type Place } from './diff.tsx';
import { FileHead } from './filehead.tsx';
import files_ from './files.module.css';
import { FindBar, useFind } from './find.tsx';
import { useHeld } from './hold.ts';
import { HoverPop, useHover, wordsOf } from './hover.tsx';
import { findInLine, hasSpot, linesOf, oldText, sameLine, sameRemoved, spotKey, textAt, wholePatch, type Line, type Spot } from './lines.ts';
import type { Mark, Marks } from './marks.ts';
import { dropDraft, newDraft, NotesAt, RoomContext, type CommentDraft, type Room } from './notes.tsx';
import { OpenFile } from './openfile.tsx';
import { ActivityPanel, AskPanel, ThreadsPanel } from './panels.tsx';
import { byLine, isResolved, placeNotes } from './place.ts';
import css from './review.module.css';
import { Decide, myReview } from './submit.tsx';
import { forgetEdit, setBusy, Suggest, suggestionsFrom } from './suggest.tsx';
import { Top } from './top.ts';
import { sortFiles, Tree } from './tree.tsx';
import { PANELS, ReviewShape, type PanelId } from './waiting.tsx';

type Mode = 'unified' | 'split';
type Show = 'all' | 'unresolved' | 'none';
type Whole = { before: string | null; after: string | null };
const NO_LINES: Line[] = [];
const NOTHING = { threads: [], annotations: [], drafts: [] };
const isSuggestion = (d: { type: string }): d is CommentDraft & { suggestion: Suggestion } => { const c = d as CommentDraft; return c.type === 'comment' && !!c.suggestion && !c.origin && !c.body; };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const having = <T,>(s: Set<T>, x: T, on = true) => { if (s.has(x) === on) return s; const n = new Set(s); if (on) n.add(x); else n.delete(x); return n; };
/** Files folded or opened by hand, for as long as the app runs. */
const folding = new Map<string, Map<string, boolean>>();

export function Review({ id, target, visit, boot, nav, run }: { id: string; target: Target | undefined; visit: number; boot: Boot; nav: Nav; run: RefObject<((c: ReviewCommand) => void) | null> }) {
  useClock();
  const latest = usePull(id);
  const patchQuery = usePatches(id);
  const { settings } = boot;
  const [top] = useState(() => new Top());
  const diff = useRef<DiffHandle>(null);
  const sourceName = useCallback((s: string) => boot.sources.find((x) => x.id === s)?.name ?? s, [boot.sources]);
  const [pair, setPair] = useState<Pair | null>(null);
  const { view, news, show: showNews } = useHeld(latest.data, patchQuery.data, (p) => diff.current?.onScreen(p) ?? false, settings, sourceName);

  // A force push can remove a revision that is being compared.
  const known = latest.data?.pull.revisions;
  const lost = pair !== null && known !== undefined && !((pair.base === null || known.some((r) => r.id === pair.base)) && known.some((r) => r.id === pair.revision));
  useEffect(() => {
    if (!lost) return;
    setPair(null);
    notify({ tone: 'info', title: 'Showing the latest revision', text: 'The revision you were looking at is not part of the pull request any more.' });
  }, [lost]);
  const old = pair && !lost && pair.base === null ? pair.revision : null;
  const compared = useComparison(id, lost ? null : pair);
  const snapshot = useSnapshot(id, old);
  const comparison = pair && !lost ? compared.data : undefined;
  const all = view?.detail.files;
  const files = useMemo(() => {
    if (old) return sortFiles(snapshot.data?.files ?? []);
    if (!pair || lost) return sortFiles(all ?? []);
    const viewed = new Set(all?.flatMap((f) => (f.viewed ? [f.path] : [])));
    return sortFiles((comparison?.files ?? []).map((f) => ({ ...f, viewed: viewed.has(f.path) })));
  }, [all, pair, lost, old, snapshot.data?.files, comparison?.files]);
  /** The pull request as it was: nothing from later, and nothing of yours that is not sent. */
  const then = useMemo((): typeof view => {
    const now = view?.detail;
    if (!old || !now) return null;
    const s = snapshot.data;
    return {
      ...view, patchOf: new Map(s?.patches.map((p) => [p.path, p.patch])),
      detail: { ...now, pull: { ...now.pull, revision: old }, files: s?.files ?? [], threads: s?.threads ?? [], activity: s?.activity ?? [], approvals: s?.approvals ?? now.approvals, annotations: [], drafts: [] },
    };
  }, [old, view, snapshot.data]);
  useEffect(() => { if (latest.data?.row.unread) void act('seen', { id }); }, [id, latest.data?.row.unread, latest.data?.pull.updatedAt]);

  // Shows what is stored right away, and asks the client what is new.
  useEffect(() => { void call('refresh', { id }).catch(() => {}); }, [id, visit]);

  const phase = useWait(!latest.data || !view);
  if (!latest.data || !view || phase !== 'ready') {
    const gone = latest.data === null || latest.error;
    const away = boot.client.state === 'offline' || boot.client.state === 'signedOut';
    if (!gone && (view || !(away || patchQuery.error))) return <ReviewShape id={id} on={phase === 'shape'} pull={latest.data?.pull} boot={boot} nav={nav} />;
    return (
      <div className={css.app}>
        <PullBar nav={nav} id={id} tab="review" detail={latest.data ?? undefined} />
        {gone ? <Empty title="This pull request cannot be opened"><span>{latest.error ? errorText(latest.error) : 'It is no longer available.'}</span><Button onClick={nav.back}>Back</Button></Empty>
          : away ? <Empty title="The code is not on this Mac yet"><span>Insight gets it as soon as the client is connected again.</span></Empty>
            : <Empty title="The changes could not be read"><span>{errorText(patchQuery.error)}</span><Button onClick={() => void patchQuery.refetch()}>Try again</Button></Empty>}
      </div>
    );
  }
  const asked = old ? snapshot : compared;
  return <Open pair={lost || old ? null : pair} past={old} snapshot={snapshot.data} held={view.detail.pull.revision} setPair={setPair} comparison={comparison} compareError={pair && asked.error} retryCompare={() => void asked.refetch()} id={id} target={target} visit={visit} boot={boot} nav={nav} run={run} view={then ?? view} news={old ? null : news} showNews={showNews} files={files} top={top} diff={diff} fresh={latest.data} freshPatches={patchQuery.data} />;
}

function Open({ pair, past, snapshot, held, setPair, comparison, compareError, retryCompare, id, target, visit, boot, nav, run, view, news, showNews, files, top, diff, fresh, freshPatches }: {
  pair: Pair | null; /** An earlier revision, shown as it was. */ past: string | null; snapshot: Snapshot | undefined; /** The newest revision that was shown so far. */ held: string; setPair(p: Pair | null): void; comparison: Comparison | undefined; compareError: Error | null; retryCompare(): void;
  id: string; target: Target | undefined; visit: number; boot: Boot; nav: Nav; run: RefObject<((c: ReviewCommand) => void) | null>;
  view: NonNullable<ReturnType<typeof useHeld>['view']>; news: ReturnType<typeof useHeld>['news']; showNews(): void; files: FileInfo[]; top: Top; diff: RefObject<DiffHandle | null>;
  fresh: NonNullable<ReturnType<typeof usePull>['data']>; freshPatches: ReturnType<typeof usePatches>['data'];
}) {
  const { detail, patchOf: allPatches } = view;
  const patchOf = useMemo(() => (pair ? new Map(comparison?.patches.map((p) => [p.path, p.patch])) : allPatches), [pair, comparison?.patches, allPatches]);
  const { settings, capabilities } = boot;
  const { pull } = detail;
  const revision = pair?.revision ?? pull.revision;
  /** Tells the whole change and every comparison apart. */
  const scope = past ? `at ${past}` : pair ? `${pair.base}..${pair.revision}` : 'all';
  /** Notes belong to the newest revision, so they only fit next to that code. */
  const newest = revision === pull.revision;
  const canComment = pull.state === 'open' && newest && !past;
  const comparing = useWait((past ? !snapshot : pair !== null && !comparison) && !compareError);
  const me = boot.reviewer ?? { id: '', name: 'You' };

  const [show, setShow] = useState<Show>('all');
  const [opening, setOpening] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const [tabs, setTabs] = useState<Partial<Record<PanelPlace, PanelId>>>({});
  const [openChat, setOpenChat] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Room['replyTo']>(null);
  const [compose, setCompose] = useState<Room['compose']>(null);
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [glow, setGlow] = useState<{ path: string; from: Spot; to: number } | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ at: Place; word: number } | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const wide = useWide();

  // ---- What each file shows ----

  const [folds, setFolds] = useState(() => folding.get(id) ?? new Map<string, boolean>());
  useEffect(() => { folding.set(id, folds); }, [id, folds]);
  /** What you folded in an earlier revision has nothing to do with the newest one. */
  const foldKey = useCallback((p: string) => (past ? `${past}\n${p}` : p), [past]);
  const isFolded = (f: FileInfo) => folds.get(foldKey(f.path)) ?? f.viewed;
  const fold = useCallback((p: string, on: boolean) => setFolds((m) => (m.get(foldKey(p)) === on ? m : new Map(m).set(foldKey(p), on))), [foldKey]);
  /** The text of whole files, once something needed it. */
  const [whole, setWhole] = useState<Map<string, Whole>>(new Map());
  /** Files that show every line, not just the changed parts. */
  const [opened, setOpened] = useState<Set<string>>(new Set());
  /** Deleted files whose old code you asked for. */
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Map<string, string>>(new Map());
  const key = useCallback((p: string) => `${scope} ${revision} ${p}`, [scope, revision]);
  const editId = (p: string) => `${id} ${revision} ${p}`;

  const wholes = useRef(new Map<string, { patch: string; after: string; text: string }>());
  /** The patch on screen. An opened file has every line in it. */
  const patchFor = useCallback((p: string): string | null => {
    const patch = patchOf.get(p) ?? null;
    const after = opened.has(key(p)) ? whole.get(key(p))?.after : null;
    if (patch === null || after == null) return patch;
    let w = wholes.current.get(p);
    if (w?.patch !== patch || w.after !== after) wholes.current.set(p, w = { patch, after, text: wholePatch(patch, after) });
    return w.text;
  }, [patchOf, opened, whole, key]);
  const linesFor = useCallback((p: string) => { const patch = patchFor(p); return patch === null ? NO_LINES : linesOf(patch); }, [patchFor]);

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
  const fetchWhole = useCallback(async (p: string) => { const w = await load(p); setWhole((m) => new Map(m).set(key(p), w)); }, [load, key]);
  const expand = useCallback(async (p: string) => { await fetchWhole(p); setOpened((s) => having(s, key(p))); }, [fetchWhole, key]);
  const toggleWhole = (p: string) => {
    if (opened.has(key(p))) return setOpened((s) => having(s, key(p), false));
    fold(p, false);
    expand(p).catch((e) => notify({ tone: 'bad', title: 'The file could not be loaded', text: errorText(e) }));
  };

  // ---- Going to a place ----

  /** Where to scroll as soon as that place is there. */
  const [goal, setGoal] = useState<{ path: string; spot: Spot | null; glow: number | null; how: 'smooth' | 'instant' } | null>(null);
  const unveil = useCallback((p: string) => { fold(p, false); setAsked((s) => having(s, p)); setEditing((s) => having(s, p, false)); }, [fold]);
  const goTo = useCallback((p: string, spot: Spot | null, to?: number, inComparison = false) => {
    const have = files.some((f) => f.path === p);
    // Places outside of a comparison are in the whole change.
    const leave = pair !== null && detail.files?.some((f) => f.path === p) === true && (!have || (!inComparison && spot !== null && (!newest || spot.side === 'old')));
    if (leave) setPair(null);
    else if (!have) { notify({ tone: 'info', title: past ? 'Not in this revision' : 'Not in this pull request', text: past ? `${p} was not changed yet.` : `${p} is not one of the changed files.` }); return; }
    setDrawer(null);
    setCompose(null);
    setCursor(null);
    if (spot) unveil(p); else fold(p, false);
    setGoal({ path: p, spot, glow: spot && Math.max(to ?? spot.line, spot.line), how: leave ? 'instant' : 'smooth' });
  }, [files, pair, past, newest, detail.files, setPair, unveil, fold]);
  const goRef = useCallback((r: FileRef) => goTo(r.path, r.from ? { side: 'new', line: r.from } : null, r.to), [goTo]);
  useLayoutEffect(() => {
    if (!goal || comparing !== 'ready' || !diff.current || !files.some((f) => f.path === goal.path)) return;
    const { path, spot, how } = goal;
    const patch = patchFor(path);
    if (!spot || patch === null) { diff.current.showFile(path); setGoal(null); return; }
    if (hasSpot(linesFor(path), spot)) {
      diff.current.reveal({ path, ...spot }, how);
      if (goal.glow !== null) setGlow({ path, from: spot, to: goal.glow });
      setGoal(null);
    } else if (!opened.has(key(path)) && capabilities.fileContent) {
      expand(path).catch((e) => { setGoal((g) => (g === goal ? null : g)); notify({ tone: 'bad', title: 'That line could not be shown', text: errorText(e) }); });
    } else { diff.current.showFile(path); setGoal(null); }
  }, [goal, comparing, files, patchFor, linesFor, opened, key, capabilities.fileContent, expand]);
  useEffect(() => {
    if (!glow) return;
    const t = setTimeout(() => setGlow(null), 1800);
    return () => clearTimeout(t);
  }, [glow]);
  useEffect(() => { if (target) goTo(target.path, target.line ? { side: target.side ?? 'new', line: target.line } : null); }, [visit]);
  useEffect(() => { setCursor(null); setCompose(null); setReplyTo(null); }, [scope, revision]);

  // ---- Updates that wait ----

  const stale = !past && fresh.pull.revision !== pull.revision;
  const anchor = useRef<(Place & { text: string; offset: number }) | null>(null);
  /** Every choice shows the newest state of the pull request. */
  const compare = (p: Pair | null) => { setGoal(null); if (fresh.pull.revision !== held) showNews(); setPair(p); };
  /** What the bar can show: the whole change again, or only what the push changed. */
  const pushed: Pair | null = news?.push && capabilities.compareRevisions && fresh.pull.revisions.some((r) => r.id === detail.pull.revision) ? { base: detail.pull.revision, revision: fresh.pull.revision } : null;
  const reveal = () => {
    if (news?.push) {
      const at = diff.current?.top();
      const text = at ? textAt(linesFor(at.path), at) : undefined;
      if (at && text !== undefined) anchor.current = { ...at, text };
      // A file with new code is not one you have folded away.
      const next = new Map(freshPatches?.files.map((f) => [f.path, f.patch]));
      setFolds((m) => new Map([...m].filter(([p]) => next.get(p) === allPatches.get(p))));
      if (pair) return compare(newest ? { base: pair.base, revision: fresh.pull.revision } : pair);
    }
    if (show === 'none' && !news?.push) setShow('unresolved');
    const first = news?.first;
    showNews();
    if (first) requestAnimationFrame(() => {
      const y = diff.current?.lineElement(first)?.getBoundingClientRect().top;
      const box = pane.current?.getBoundingClientRect();
      if (!box || y === undefined || y < box.top + HEAD || y > box.bottom - 120) diff.current?.reveal(first);
    });
  };
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (!a) return;
    const line = sameLine(linesFor(a.path), a.side, a.text, a.line);
    if (line !== null) diff.current?.restore({ ...a, line });
  }, [scope, revision]);

  // ---- Notes ----

  const { hiddenSources } = settings;
  const notes = useMemo(() => (show === 'none' || !newest ? null : placeNotes({ detail, unresolved: show === 'unresolved', unfolded, hidden: hiddenSources, linesFor, whole: pair && allPatches, compared: pair !== null, stale })),
    [detail, show, hiddenSources, linesFor, stale, unfolded, pair, newest, allPatches]);
  const entries = useMemo(() => files.map((file): Entry => {
    const p = file.path;
    const n = notes?.get(p);
    const edit = editing.has(p);
    const lead = edit || !!n?.outside.length;
    const patch = edit || (file.status === 'deleted' && !asked.has(p) && !n) ? null : patchFor(p);
    const spots = n?.spots ?? [];
    const own = compose?.path === p && !spots.some((s) => spotKey(s) === spotKey(compose)) ? [...spots, { side: compose.side, line: compose.line }].sort(byLine) : spots;
    return { file, patch, whole: file.status === 'added' || file.status === 'deleted' || opened.has(key(p)), folded: !edit && isFolded(file), lead, notes: own };
  }), [files, notes, patchFor, compose, folds, editing, asked, opened, key]);

  /** The place of a line of this screen in the whole change, which is where comments go. */
  const wholePlace = useCallback((at: Place): Spot | null => {
    if (!pair || at.side === 'new') return at;
    const lines = linesFor(at.path);
    const kept = lines.find((l) => l.old === at.line && l.new !== null);
    if (kept) return { side: 'new', line: kept.new! };
    const line = sameRemoved(lines, linesOf(allPatches.get(at.path) ?? ''), at.line);
    return line === null ? null : { side: 'old', line };
  }, [pair, linesFor, allPatches]);
  const addComment = useCallback(async (c: Extract<DraftData, { type: 'comment' }>) => {
    const text = c.line === null ? undefined : textAt(linesOf((c.origin ? allPatches : patchOf).get(c.path) ?? ''), { side: c.side, line: c.line }) ?? (c.origin && c.side === 'old' ? undefined : textAt(linesFor(c.path), { side: c.side, line: c.line }));
    // An annotation knows its place already. Your own words are on a line of this screen.
    const place = c.line === null || c.origin ? null : wholePlace({ path: c.path, side: c.side, line: c.line });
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
  }, [id, linesFor, patchOf, allPatches, stale, freshPatches, show, wholePlace]);

  const room: Room = {
    id, boot, detail, past: past !== null, me, openChat, setOpenChat, replyTo, setReplyTo, unfolded, compose, setCompose, addComment, go: goRef, now: Date.now(),
    unfold: (t, open) => setUnfolded((s) => having(s, t, open)),
  };
  const startComment = useCallback((at: Place) => {
    hover.hide();
    const place = wholePlace(at);
    if (!place) { notify({ tone: 'info', title: 'You cannot comment on this line', text: `It was only in an earlier revision and never in ${pull.targetBranch}. Comment on a line next to it instead.` }); return; }
    setReplyTo(null);
    setCompose({ ...(place.side === 'new' ? place : at), path: at.path });
  }, [wholePlace, pull.targetBranch]);

  // ---- Suggesting an edit ----

  const startEdit = (p: string) => {
    fold(p, false);
    setCompose(null);
    setEditing((s) => having(s, p));
    setFailed((m) => { const n = new Map(m); n.delete(p); return n; });
    setGoal({ path: p, spot: null, glow: null, how: 'instant' });
    // Its text makes the file as long as it is, and only then can it reach the top.
    if (!whole.has(key(p))) fetchWhole(p).then(() => setGoal({ path: p, spot: null, glow: null, how: 'instant' }), (e) => setFailed((m) => new Map(m).set(p, errorText(e))));
  };
  const stopEdit = (p: string) => setEditing((s) => having(s, p, false));
  const savedEdits = (p: string) => detail.drafts.filter((d): d is CommentDraft & { suggestion: Suggestion } => isSuggestion(d) && d.path === p);
  const saveEdit = async (p: string, text: string) => {
    const original = whole.get(key(p))?.after;
    if (original == null) return;
    setBusy(editId(p), true);
    const list = suggestionsFrom(original, text);
    let ok = true;
    for (const d of savedEdits(p)) ok &&= await dropDraft(id, d.id);
    for (const s of list) ok &&= await addComment({ type: 'comment', path: p, side: 'new', line: s.endLine, body: '', suggestion: s });
    if (!ok) return setBusy(editId(p), false);
    forgetEdit(editId(p));
    stopEdit(p);
    const first = list[0];
    if (first) goTo(p, { side: 'new', line: first.startLine }, first.endLine);
  };

  // ---- Find ----

  const find = useFind({ files, patchOf: patchFor, linesFor, reading: () => diff.current?.top() ?? null, go: (m) => { unveil(m.path); setGoal({ path: m.path, spot: { side: m.side, line: m.line }, glow: null, how: 'smooth' }); } });
  const { q, exact, current } = find;
  const closeFind = () => { find.close(); pane.current?.focus({ preventScroll: true }); };

  // ---- Hover ----

  const hover = useHover(capabilities.hover && boot.client.state !== 'offline' && (!stale || pair !== null), id, revision, pair?.base ?? undefined);
  const marks = useMemo((): Marks => {
    const m = new Map<string, Mark[]>();
    const put = (path: string, s: Spot, mark: Mark) => { const k = `${path}\n${spotKey(s)}`; const l = m.get(k); if (l) l.push(mark); else m.set(k, [mark]); };
    if (show !== 'none' && newest) {
      for (const a of detail.annotations) {
        if (hiddenSources.includes(a.source) || a.startColumn === undefined || a.endColumn === undefined || a.stale) continue;
        if (pair && a.side === 'old') continue;
        for (let n = a.startLine; n <= a.endLine; n++) put(a.path, { side: a.side, line: n }, { start: n === a.startLine ? a.startColumn - 1 : 0, end: n === a.endLine ? a.endColumn - 1 : Infinity, name: 'note' });
      }
    }
    if (hover.shown) { const w = hover.shown.word; put(w.path, w, { start: w.start, end: w.end, name: 'word' }); }
    if (!m.size && !hover.known.size && !q) return null;
    return (path) => {
      const known = hover.known.get(path);
      const words = known ? new RegExp(`(?<![\\p{L}\\p{N}_$])(?:${[...known].map((w) => w.replace(/\$/g, '\\$')).join('|')})(?![\\p{L}\\p{N}_$])`, 'gu') : null;
      const now = current?.path === path ? current : null;
      return (spot, text) => [
        ...(words ? [...text.matchAll(words)].map((x): Mark => ({ start: x.index, end: x.index + x[0].length, name: 'known' })) : []),
        ...(m.get(`${path}\n${spotKey(spot)}`) ?? []).map((k) => (k.end > text.length ? { ...k, end: text.length } : k)),
        ...(q ? findInLine(text, q, exact).map(([start, end]): Mark => ({ start, end, name: now && now.side === spot.side && now.line === spot.line && now.start === start ? 'current' : 'match' })) : []),
      ];
    };
  }, [detail.annotations, show, hiddenSources, hover.known, hover.shown, q, exact, pair, newest, current]);

  // ---- Commands and keys ----

  const setStyle = (diffStyle: Mode) => { if (settings.diffStyle !== diffStyle) void act('setSettings', { diffStyle }); };
  run.current = (c) => {
    if (c === 'file') flushSync(() => setOpening(true));
    else if (c === 'find') find.show();
    else if (c === 'findNext') find.next(1);
    else if (c === 'findPrevious') find.next(-1);
    else setStyle(c);
  };
  useEffect(() => () => { run.current = null; }, [run]);
  const pickFile = useCallback((p: string) => goTo(p, null), [goTo]);
  /** Only the newest code of a file in the whole change can be ticked. */
  const tickable = useMemo(() => (past ? new Set<string>() : pair ? new Set(newest ? detail.files?.map((f) => f.path) : []) : null), [past, pair, newest, detail.files]);
  const setViewed = useCallback((p: string, viewed: boolean) => {
    if (tickable && !tickable.has(p)) return;
    if (viewed && stale && freshPatches?.files.find((f) => f.path === p)?.patch !== allPatches.get(p)) return notify({ tone: 'warn', title: 'That file just changed', text: 'Show the new changes before you mark it as viewed.' });
    void actNow(id, (d) => ({ ...d, files: d.files && d.files.map((f) => (f.path === p ? { ...f, viewed } : f)) }), 'setViewed', { id, path: p, viewed });
    fold(p, viewed);
    if (!viewed || top.path !== p) return;
    // The next file you have not seen comes up in its place.
    const at = files.findIndex((f) => f.path === p);
    const next = files.find((f, i) => i > at && !f.viewed) ?? files[at + 1];
    if (next) setGoal({ path: next.path, spot: null, glow: null, how: 'instant' });
  }, [id, stale, freshPatches, allPatches, tickable, files, top, fold]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || dialogOpen() || e.defaultPrevented) return;
      const at = files.findIndex((f) => f.path === top.path);
      if (e.key === ']' || e.key === '[') { const f = files[at + (e.key === ']' ? 1 : -1)]; if (f) { setCursor(null); diff.current?.showFile(f.path); } }
      else if (e.key === 'v' && files[at]) setViewed(files[at].path, !files[at].viewed);
      else if (e.key === 'Escape') { if (hover.shown) hover.hide(); else if (drawer) setDrawer(null); else if (find.open) closeFind(); }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  /** The next line for the cursor, also in the next file. */
  const nextLine = (from: Place | null, by: number): Place | null => {
    if (from) { const s = step(linesFor(from.path), from, by); if (s) return { path: from.path, ...s }; }
    let i = from ? entries.findIndex((e) => e.file.path === from.path) + by : 0;
    for (; entries[i]; i += by) {
      const { file, folded, patch } = entries[i]!;
      const lines = folded || patch === null ? NO_LINES : linesFor(file.path);
      const l = by < 0 ? lines.at(-1) : lines[0];
      if (l) return { path: file.path, ...(l.new === null ? { side: 'old', line: l.old! } : { side: 'new', line: l.new }) };
    }
    return from;
  };
  /** Arrow keys walk through the lines and words, and C comments. */
  const onPaneKey = (e: Key) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || (e.target as HTMLElement).closest('button, a, article, input')) return;
    const by = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0;
    const page = e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey) ? 1 : e.key === 'PageUp' || e.key === ' ' ? -1 : 0;
    if (by) {
      e.preventDefault();
      hover.hide();
      const at = cursor ? nextLine(cursor.at, by) : diff.current?.top() ?? nextLine(null, 1);
      if (at) { top.pin(at.path); setCursor({ at: { path: at.path, side: at.side, line: at.line }, word: -1 }); keepVisible(diff.current, at, pane.current); }
    } else if (page) {
      e.preventDefault();
      const el = diff.current?.scroller();
      top.loose();
      el?.scrollBy({ top: page * (el.clientHeight - HEAD * 2) });
    } else if (cursor && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const el = diff.current?.lineElement(cursor.at);
      const words = el ? wordsOf(el, cursor.at.path) : [];
      const word = Math.max(0, Math.min(words.length - 1, cursor.word + (e.key === 'ArrowRight' ? 1 : -1)));
      if (words[word]) { setCursor({ ...cursor, word }); hover.ask(words[word], 0); }
    } else if (cursor && canComment && (e.key === 'c' || e.key === 'Enter')) { e.preventDefault(); startComment(cursor.at); }
  };

  // ---- Panels ----

  const badges = useMemo(() => {
    const m = new Map<string, number>();
    if (!newest) return m;
    const accepted = new Set(detail.drafts.map((d) => d.type === 'comment' && d.origin && `${d.origin.source}\n${d.origin.annotationId}`));
    for (const a of detail.annotations) if (!hiddenSources.includes(a.source) && !accepted.has(`${a.source}\n${a.id}`)) m.set(a.path, (m.get(a.path) ?? 0) + 1);
    return m;
  }, [detail.annotations, detail.drafts, hiddenSources, newest]);
  /** What people wrote in each file, with the place of the first of it. */
  const talk = useMemo(() => {
    const m = new Map<string, { n: number; first: Spot | null }>();
    const put = (path: string | null, side: Spot['side'], line: number | null) => {
      if (!path) return;
      const t = m.get(path) ?? { n: 0, first: null };
      m.set(path, { n: t.n + 1, first: line !== null && (!t.first || line < t.first.line) ? { side, line } : t.first });
    };
    if (!newest) return m;
    for (const t of detail.threads) put(t.path, t.side, t.line);
    for (const d of detail.drafts) if (d.type === 'comment') put(d.path, d.side, d.outdated ? null : d.line);
    return m;
  }, [detail.threads, detail.drafts, newest]);
  const order = useMemo(() => new Map(files.map((f, i) => [f.path, i])), [files]);
  const openThreads = detail.threads.filter((t) => !isResolved(detail, t)).length;
  const label = (p: PanelId) => ({ files: 'Files', ai: 'Ask AI', threads: openThreads ? `Threads ${openThreads}` : 'Threads', activity: 'Activity' })[p];
  const inPlace = (place: PanelPlace) => PANELS.filter((p) => settings.panels[p] === place);
  const body = (p: PanelId): ReactNode => {
    if (p === 'files') return comparing !== 'ready' ? <TreeBones on={comparing === 'shape'} /> : <Tree tickable={tickable} files={files} top={top} badges={q ? find.counts : badges} badgeName={q ? 'matches' : 'annotations'} onPick={pickFile} onViewed={setViewed} onOpenFile={() => setOpening(true)} onFind={find.show} />;
    if (p === 'ai') return <AskPanel id={id} detail={detail} boot={boot} top={top} go={goRef} />;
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
        <div className={css.hold}>
        {!plain && <div className={css.tabs} role="group" aria-label="Panels">{list.map((p) => <button key={p} type="button" aria-pressed={p === on} onClick={() => setTabs({ ...tabs, [place]: p })}>{label(p)}</button>)}</div>}
        {body(on)}
        </div>
        {place === 'left' ? <Resizer name="files" edge="right" label="Width of the left panel" /> : place === 'right' ? <Resizer name="panel" edge="left" label="Width of the side panel" /> : <Resizer name="bottom" edge="top" label="Height of the bottom panel" />}
      </aside>
    );
  };

  // ---- Header ----

  const { outdated } = fresh.approvals;
  const late = outdated.length && !past ? `${namesOf(outdated, me.id)} approved an earlier revision` : '';
  const modes: Choice<Mode>[] = [
    { value: 'unified', label: 'Unified', tip: 'One column', icon: 'unified' }, { value: 'split', label: 'Split', tip: 'Old and new side by side', icon: 'split' },
  ];
  const shows: Choice<Show>[] = [
    { value: 'all', label: 'All comments', tip: 'Resolved ones are folded', icon: 'comment' }, { value: 'unresolved', label: 'Unresolved', tip: 'Hide resolved comments', icon: 'unresolved' }, { value: 'none', label: 'No comments', tip: 'Show only the code', icon: 'hidden' },
  ];
  // ---- Files ----

  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const renderHead = (p: string) => {
    const file = byPath.get(p);
    if (!file) return null;
    const t = talk.get(p);
    const readable = patchOf.get(p) != null;
    return (
      <FileHead file={file} folded={!editing.has(p) && isFolded(file)} comments={t?.n ?? 0} editing={editing.has(p) ? editId(p) : null}
        onViewed={tickable && !tickable.has(p) ? null : (v) => setViewed(p, v)} offViewed={past || !newest ? 'You can only tick files in the latest revision' : undefined} onFold={() => fold(p, !isFolded(file))} onComments={() => { if (show === 'none') setShow('all'); if (t?.first) goTo(p, t.first); else { fold(p, false); setGoal({ path: p, spot: null, glow: null, how: 'smooth' }); } }}
        onDone={(text) => { if (text === null) stopEdit(p); else void saveEdit(p, text); }}
        items={[
          ...(capabilities.fileContent && canComment && !pair && readable && file.status !== 'deleted' ? [{ label: 'Suggest an edit', onPick: () => startEdit(p) }] : []),
          { label: 'Copy path', onPick: () => { void navigator.clipboard.writeText(p); notify({ tone: 'good', title: 'Copied', text: p }); } },
          ...(capabilities.fileContent && readable && file.status !== 'deleted' && file.status !== 'added' ? [{ label: opened.has(key(p)) ? 'Show only the changes' : 'Open whole file', onPick: () => toggleWhole(p) }] : []),
        ]} />
    );
  };
  const renderLead = (p: string) => {
    const file = byPath.get(p);
    if (!file) return null;
    if (editing.has(p)) {
      const text = whole.get(key(p))?.after;
      return <div className={files_.lead}>{text != null ? <Suggest key={editId(p)} id={editId(p)} path={p} original={text} saved={savedEdits(p).map((d) => d.suggestion)} />
        : failed.has(p) ? <p className={files_.plain}>The file could not be loaded. {failed.get(p)} <button type="button" onClick={() => startEdit(p)}>Try again</button></p> : <p className={files_.plain}>Loading the file</p>}</div>;
    }
    const readable = patchOf.get(p) != null;
    const n = notes?.get(p);
    const said = file.status === 'renamed' && !file.additions && !file.deletions ? 'The file only moved. Nothing in it changed.'
      : !readable ? (file.status === 'deleted' ? 'This file was deleted.' : 'This file is binary or too large to show.')
        : file.status === 'deleted' && !asked.has(p) && !n ? <>This file was deleted. <button type="button" onClick={() => setAsked((s) => having(s, p))}>Show what was in it</button></> : null;
    return (
      <div className={files_.lead}>
        {said && <p className={files_.plain}>{said}</p>}
        {n?.outside.map((e) => <NotesAt key={spotKey(e.spot)} at={e.at} spot={e.spot} composing={false} where={e.spot.line ? <>On line {e.spot.line}, outside this change. {capabilities.fileContent && readable && <button type="button" onClick={() => goTo(p, { side: 'new', line: e.spot.line })}>Show the line</button>}</> : 'On this file'} />)}
      </div>
    );
  };
  const renderNotes = (at: Place) => {
    const e = notes?.get(at.path)?.at.get(spotKey(at));
    const on = compose !== null && compose.path === at.path && compose.side === at.side && compose.line === at.line;
    return e || on ? <NotesAt at={e?.at ?? NOTHING} spot={at} composing={on} /> : null;
  };

  return (
    <RoomContext.Provider value={room}>
      <div className={css.app}>
        <PullBar nav={nav} id={id} tab="review" detail={fresh} note={late ? <><Icon name="warn" /><span className="cut" title={late}>{late}</span></> : undefined}
          actions={<Decide nav={nav} id={id} shown={pull.revision} off={past ? 'Go to the latest revision to review it' : undefined} detail={fresh} boot={boot} open={submitting} setOpen={setSubmitting} />}>
          <Age fresh={fresh.fresh} offline={boot.client.state === 'offline' || boot.client.state === 'signedOut'} again={() => void act('refresh', { id, again: true })} />
          {fresh.pull.revisions.length > 0 && <RevisionMenu detail={fresh} shown={pull.revision} me={boot.reviewer?.id} pair={past ? { base: null, revision: past } : pair} canCompare={capabilities.compareRevisions} className={css.dd} labelClass={css.lbl} onPick={compare} />}
          <ChoiceMenu label="View" choices={modes} value={settings.diffStyle} className={`${css.dd} ${css.tight}`} labelClass={css.lbl} onPick={setStyle} />
          <ChoiceMenu label="Comments" choices={shows} value={show} className={`${css.dd} ${css.tight}`} labelClass={css.lbl} onPick={(s) => { setShow(s); setReplyTo(null); }} />
        </PullBar>
        <div className={css.cols}>
          {drawer && <button type="button" className={css.scrim} aria-label="Close panel" onClick={() => setDrawer(null)} />}
          {dock('left')}
          <main className={css.diff}>
            {past && <PastBar detail={fresh} me={me.id} revision={past} past={snapshot} onLatest={() => compare(null)} />}
            {pair?.base && <CompareBar key={scope} detail={fresh} boot={boot} pair={{ base: pair.base, revision: pair.revision }} data={comparison} onPick={compare} onRef={(r) => goTo(r.path, r.from ? { side: 'new', line: r.from } : null, r.to, true)} />}
            <div className={css.bar}>
              {inPlace('left').length > 0 && <button type="button" className={`${css.tgl} ${css.forLeft}`} aria-label={label(inPlace('left')[0]!)} onClick={() => setDrawer('left')}><Icon name="folder" width={1.2} />{label(inPlace('left')[0]!)}</button>}
              <span style={{ flex: 1 }} />
              <button type="button" className={css.mini} aria-label="Find in the diff ⌘F" title="Find in all files" onClick={find.show}><Icon name="search" size={13} width={1.6} /></button>
              {inPlace('right').length > 0 && <button type="button" className={`${css.tgl} ${css.forRight}`} aria-label="Ask AI, threads and activity" onClick={() => setDrawer('right')}><Icon name="spark" width={1.3} />{label(inPlace('right')[0]!)}</button>}
            </div>
            <div className={css.over}>
              {find.open && <FindBar find={find} onClose={closeFind} />}
              {news && (
                <div className={css.newsBar} data-news>
                  <button type="button" className={css.news} onClick={reveal}><span role="status">{news.who && <b>{news.who}</b>} {news.what}</span><span>{news.action}</span></button>
                  {pushed && <button type="button" className={css.news} onClick={() => compare(pushed)}><span>Show what changed</span></button>}
                </div>
              )}
              {compareError ? <Empty title={past ? 'This revision could not be opened' : 'These revisions could not be compared'}><span>{errorText(compareError)}</span><div style={{ display: 'flex', gap: 8 }}><Button onClick={retryCompare}>Try again</Button><Button kind="quiet" onClick={() => compare(null)}>Go to the latest</Button></div></Empty>
                : comparing !== 'ready' ? <CodeBones on={comparing === 'shape'} />
                : !files.length ? <Empty>{pair ? `Nothing changed between these revisions, except for what may have come in from ${pull.targetBranch}.` : past ? 'This revision changed no files.' : 'This pull request changes no files.'}</Empty>
                : (
                  <div className={css.pane} ref={pane} tabIndex={0} role="region" aria-label="Changes in all files. Use the arrow keys to move through the lines, and C to comment." onKeyDown={onPaneKey} onPointerLeave={hover.leave}>
                    <Diff key={scope} ref={diff} pull={id} scope={scope} entries={entries} settings={settings} split={settings.diffStyle === 'split'} top={top} marks={marks} glow={glow ?? (cursor && { path: cursor.at.path, from: cursor.at, to: cursor.at.line })}
                      onCompose={canComment ? startComment : null} onMove={hover.onMove} onScroll={hover.hide} load={capabilities.fileContent ? load : null} renderHead={renderHead} renderLead={renderLead} renderNotes={renderNotes} />
                  </div>
                )}
            </div>
            {dock('bottom')}
          </main>
          {dock('right')}
        </div>
        {hover.shown && <HoverPop shown={hover.shown} hidden={hiddenSources} onStay={hover.stay} onLeave={hover.leave} onRef={(r) => { hover.hide(); goRef(r); }} />}
        {opening && <OpenFile files={files} path={top.path} onClose={() => setOpening(false)} onPick={pickFile} />}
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

function keepVisible(diff: DiffHandle | null, at: Place, pane: HTMLElement | null) {
  const line = diff?.lineElement(at)?.getBoundingClientRect();
  const box = pane?.getBoundingClientRect();
  if (!line || !box || line.bottom < box.top || line.top > box.bottom) return diff?.reveal(at, 'instant');
  // As little as it takes, so the page does not jump under the reader.
  const by = Math.min(0, Math.round(line.top - box.top - HEAD)) || Math.max(0, line.bottom - box.bottom + 40);
  if (by) diff!.scroller()?.scrollBy({ top: by, behavior: 'instant' });
}

function useWide() {
  const [w, setW] = useState(innerWidth);
  useEffect(() => { const f = () => setW(innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return w;
}
