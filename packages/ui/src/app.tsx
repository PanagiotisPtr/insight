import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Boot, Filter, Side, ViewId } from '@insight/engine';
import type { Command, Setup } from '@insight/mac/bridge';
import { cache, useBoot } from './data.ts';
import { dialogOpen, typing } from './bits.tsx';
import { mac } from './engine.ts';
import { Inbox, type Place } from './inbox.tsx';
import { Review } from './review/review.tsx';
import { Search } from './search.tsx';
import { Loading } from './skeleton.tsx';
import { Said } from './ai.tsx';
import { SettingsScreen } from './settings.tsx';
import { seen, Toasts } from './toasts.tsx';
import { Walkthrough } from './walkthrough.tsx';
import { Welcome } from './welcome.tsx';

export type Target = { path: string; line?: number; side?: Side };
type Pull = { at: 'review' | 'walkthrough'; id: string };
export type Screen =
  | { at: 'inbox' } | { at: 'settings'; section?: string; from?: Pull }
  | { at: 'review'; id: string; target?: Target; visit: number } | { at: 'walkthrough'; id: string };
/** What the review screen does with menu commands. */
export type ReviewCommand = Extract<Command['do'], 'file' | 'find' | 'findNext' | 'findPrevious' | 'unified' | 'split'>;

let visits = 0;
const reopen = (p: Pull): Screen => (p.at === 'review' ? { at: 'review', id: p.id, visit: ++visits } : { at: 'walkthrough', id: p.id });

export function App() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const load = useCallback(() => void mac.setup().then(setSetup), []);
  useEffect(() => { load(); mac.onReconnect(load); }, [load]);
  if (!setup) return null;
  if (!setup.mode) return <Welcome onDone={() => { cache.clear(); load(); }} />;
  return <Main key={`${setup.mode} ${setup.command}`} setup={setup} />;
}

function Main({ setup }: { setup: Setup }) {
  const boot = useBoot().data;
  const [screen, setScreen] = useState<Screen>({ at: 'inbox' });
  const [place, setPlace] = useState<Place>({ view: 'review', filter: null, selected: null });
  const [search, setSearch] = useState<{ filter: Filter } | null>(null);
  const run = useRef<((c: ReviewCommand) => void) | null>(null);

  // Back goes one level up, and never through where you happened to be: a pull request is in the dashboard, and so are the settings,
  // unless you opened them from a pull request. The path at the top of the screen says the same.
  const back = useCallback(() => setScreen((s) => (s.at === 'settings' && s.from ? reopen(s.from) : { at: 'inbox' })), []);
  const go = useCallback((next: Screen) => setScreen((s) => {
    if (next.at !== 'settings') return next;
    const from = s.at === 'settings' ? s.from : s.at === 'inbox' ? undefined : { at: s.at, id: s.id };
    return { ...next, ...(from ? { from } : {}) };
  }), []);
  const open = useCallback((id: string, target?: Target) => go({ at: 'review', id, visit: ++visits, ...(target ? { target } : {}) }), [go]);
  const show = useCallback((view: ViewId) => { setPlace({ view, filter: null, selected: null }); go({ at: 'inbox' }); }, [go]);
  const apply = useCallback((filter: Filter) => {
    setPlace((p) => ({ ...p, filter: filter.chips.length || filter.text ? filter : null, selected: null }));
    go({ at: 'inbox' });
  }, [go]);
  // On screen before the next key press, so that nothing you type gets lost.
  const openSearch = useCallback((filter?: Filter) => flushSync(() => setSearch({ filter: filter ?? { chips: [], text: '' } })), []);

  const latest = useRef({ screen, place });
  latest.current = { screen, place };
  useEffect(() => {
    mac.onCommand((c) => {
      const { screen, place } = latest.current;
      if (c.do === 'search') return setSearch((s) => s ?? { filter: (screen.at === 'inbox' && place.filter) || { chips: [], text: '' } });
      setSearch(null);
      if (c.do === 'settings') go({ at: 'settings' });
      else if (c.do === 'back') back();
      else if (c.do === 'view') show(c.view);
      else if (c.do === 'open') open(c.pullId);
      else run.current?.(c.do);
    });
    mac.onFullScreen((on) => { document.documentElement.dataset.full = String(on); });
  }, [go, back, show, open]);
  useEffect(() => {
    // In a text field, the same keys move the cursor to the start of the line.
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' || !e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.defaultPrevented || typing(e.target) || dialogOpen()) return;
      e.preventDefault();
      back();
    };
    // The back button of a mouse.
    const mouse = (e: MouseEvent) => { if (e.button === 3 && !dialogOpen()) { e.preventDefault(); back(); } };
    window.addEventListener('keydown', keys);
    window.addEventListener('mouseup', mouse);
    return () => { window.removeEventListener('keydown', keys); window.removeEventListener('mouseup', mouse); };
  }, [back]);

  useAppearance(boot);
  const looking = 'id' in screen ? screen.id : null;
  const reading = screen.at === 'review';
  useEffect(() => { seen(looking, reading); }, [looking, reading]);

  const nav = useMemo(() => ({ back, go, open, openSearch, show }), [back, go, open, openSearch, show]);
  return (
    <>
      {screen.at === 'inbox' && <Inbox boot={boot} place={place} setPlace={setPlace} nav={nav} busy={search !== null} />}
      {screen.at === 'review' && boot && <Review key={screen.id} id={screen.id} target={screen.target} visit={screen.visit} boot={boot} nav={nav} run={run} />}
      {screen.at === 'walkthrough' && boot && <Walkthrough key={screen.id} id={screen.id} boot={boot} nav={nav} />}
      {screen.at === 'settings' && boot && <SettingsScreen boot={boot} setup={setup} nav={nav} section={screen.section} from={screen.from?.id} />}
      {search && boot && <Search boot={boot} start={search.filter} onClose={() => setSearch(null)} onApply={apply} onOpen={open} />}
      <Loading />
      <Said />
      <Toasts onOpen={open} />
    </>
  );
}
export type Nav = { back(): void; go(s: Screen): void; open(id: string, target?: Target): void; openSearch(filter?: Filter): void; show(v: ViewId): void };

function useAppearance(boot: Boot | undefined) {
  const s = boot?.settings;
  useEffect(() => {
    if (!s) return;
    Object.assign(document.documentElement.dataset, { accent: s.accent, code: s.codeSize, density: s.density, diff: s.diffColors });
  }, [s]);
}
