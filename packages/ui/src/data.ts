import { keepPreviousData, notifyManager, QueryClient, useQuery } from '@tanstack/react-query';
import type { ActionInput, ActionName, ActionResult, Comparison, Filter, PullDetail, Sort, Summary, ViewId } from '@insight/engine';
import { call, onEvents, onFresh } from './engine.ts';
import { add, seed } from './live.ts';
import { notify } from './toasts.tsx';

// Shows changes before the next frame is drawn, so that a click never flickers back.
notifyManager.setScheduler(queueMicrotask);

/** Data is always right until an event says that it changed. */
export const cache = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, gcTime: 120_000, retry: 1, retryDelay: 200, networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false } },
});

export const useBoot = () => useQuery({ queryKey: ['boot'], queryFn: () => call('boot') });
export type Where = { view: ViewId } | { filter: Filter };
export const useInbox = (where: Where, limit: number, sort: Sort) => useQuery({
  queryKey: ['inbox', where, limit, sort], queryFn: () => call('inbox', { ...where, limit, sort }),
  // The same list in another order, or with more rows, may show the old ones meanwhile. Another list may not.
  placeholderData: (old, q) => (q && JSON.stringify(q.queryKey[1]) === JSON.stringify(where) ? keepPreviousData(old) : undefined),
});
export const usePreview = (id: string | undefined) => useQuery({ queryKey: ['preview', id], queryFn: () => call('preview', { id: id! }), enabled: id !== undefined });
const pullQuery = (id: string) => ({ queryKey: ['pull', id], queryFn: () => call('pull', { id }).then((d) => { for (const m of d.messages) seed(m.id, m.text, m.live); seed(`walkthrough ${id}`, d.attempt?.markdown ?? '', d.attempt?.live); return d; }) });
const patchQuery = (id: string) => ({ queryKey: ['patches', id], queryFn: () => call('patches', { id }), gcTime: 60_000, structuralSharing: false as const });
export const usePull = (id: string) => useQuery(pullQuery(id));
export const usePatches = (id: string) => useQuery(patchQuery(id));
const seedSummary = (id: string, base: string, revision: string, s: Summary | null) => seed(`summary ${id} ${base} ${revision}`, s?.markdown ?? '', s?.live);
/** Two revisions to compare, or without a base one revision as it was then. */
export type Pair = { base: string | null; revision: string };
export const useComparison = (id: string, pair: Pair | null) => useQuery({
  queryKey: ['comparison', id, pair?.base, pair?.revision], queryFn: () => call('comparison', { id, base: pair!.base!, revision: pair!.revision }).then((c) => { seedSummary(id, c.base, c.revision, c.summary); return c; }), enabled: pair !== null && pair.base !== null, gcTime: 60_000, structuralSharing: false as const, retry: false,
});
/** An earlier revision. Its code never changes, but comments on it can still be answered. */
export const useSnapshot = (id: string, revision: string | null) => useQuery({
  queryKey: ['snapshot', id, revision], queryFn: () => call('snapshot', { id, revision: revision! }), enabled: revision !== null, gcTime: 60_000, structuralSharing: false as const,
});
export type Patches = ActionResult<'patches'>;
/** Has a pull request ready before it is opened. */
export const warm = (id: string) => { void cache.prefetchQuery(pullQuery(id)); void cache.prefetchQuery(patchQuery(id)); };

const refresh = (...queryKey: unknown[]) => void cache.invalidateQueries({ queryKey });
onEvents((events) => {
  const done = new Set<string>();
  const once = (...key: string[]) => { const k = key.join(' '); if (!done.has(k)) { done.add(k); refresh(...key); } };
  for (const e of events) {
    if (e.type === 'boot') once('boot');
    else if (e.type === 'inbox') { once('inbox'); once('boot'); once('search'); }
    else if (e.type === 'search') {
      once('search');
      void cache.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'inbox' && !!(q.queryKey[1] as { filter?: Filter }).filter?.text });
    } else if (e.type === 'pull') {
      once('pull', e.id);
      once('preview', e.id);
      once('snapshot', e.id);
      if (e.what === 'files') once('patches', e.id);
    } else if (e.type === 'notice') {
      // The open submit panel says it already, right above the button to try again.
      if (!(e.notice.submission && document.querySelector(`[data-submit="${CSS.escape(e.notice.pullId ?? '')}"]`))) notify(e.notice);
    } else if (e.type === 'summary') {
      seedSummary(e.pullId, e.base, e.revision, e.summary);
      cache.setQueryData<Comparison>(['comparison', e.pullId, e.base, e.revision], (c) => c && ({ ...c, summary: e.summary }));
    } else if (!add(e)) {
      // Some words are missing. A read that is under way already brings them.
      void cache.invalidateQueries({ queryKey: [e.live.key.startsWith('summary ') ? 'comparison' : 'pull', e.pullId] }, { cancelRefetch: false });
    }
  }
});
onFresh(() => refresh());

const explain = (e: Error) => notify({ tone: 'bad', title: 'That didn’t work', text: e.message });
/** Runs an action and says so when it fails. Returns whether it worked. */
export const act = <N extends ActionName>(name: N, input: ActionInput<N>): Promise<boolean> =>
  (call as (name: N, input: unknown) => Promise<unknown>)(name, input).then(() => true, (e: Error) => { explain(e); return false; });
/** Shows the result of an action on one pull request before the engine has answered. */
export function actNow<N extends ActionName>(id: string, change: (d: PullDetail) => PullDetail, name: N, input: ActionInput<N>) {
  // A read that is already under way would bring the old state back.
  void cache.cancelQueries({ queryKey: ['pull', id] });
  cache.setQueryData<PullDetail>(['pull', id], (d) => d && change(d));
  return act(name, input).then((ok) => { refresh('pull', id); return ok; });
}
