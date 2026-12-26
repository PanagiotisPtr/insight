import { existsSync } from 'node:fs';
import { z } from 'zod';
import { Suggestion } from '@insight/protocol';
import type { Boot, Comparison, Filter, LiveEvent, PullDetail, Snapshot } from './api-types.ts';
import { Bus } from './bus.ts';
import { Chat, MAIN_CONVERSATION } from './chat.ts';
import { Comparisons, Summaries } from './compare.ts';
import { openDb } from './db.ts';
import { FileLoader } from './files.ts';
import { Host } from './host.ts';
import { Meili } from './meili.ts';
import { Refresher } from './refresh.ts';
import { Reviews, UserError } from './reviews.ts';
import { Search } from './search.ts';
import { BUILT_IN_FILTERS, Store } from './store.ts';
import { Streams } from './streams.ts';
import { Walkthroughs } from './walkthroughs.ts';

export type EngineOptions = { dbFile: string; /** Saved views that a new database starts with. */ views?: { name: string; icon: string; filter: Filter }[]; search?: { binary: string; dir: string }; log?: (line: string) => void; /** How long a client may say nothing while it writes an answer, in ms. */ silence?: number };

const chips = z.array(z.object({ key: z.string(), value: z.string() })).max(50);
const filter = z.object({ chips, text: z.string().max(500) });
const sort = z.object({ by: z.enum(['title', 'status', 'reason', 'author', 'repo', 'approvals', 'checks', 'changes', 'walkthrough', 'updated']), down: z.boolean() });
const side = z.enum(['old', 'new']);
const line = z.number().int().positive();
const draft = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('comment'), path: z.string(), side, line: line.nullable(), body: z.string().max(65_000), lineText: z.string().optional(),
    suggestion: Suggestion.optional(), origin: z.object({ source: z.string(), annotationId: z.string() }).optional(),
  }),
  z.object({ type: z.literal('reply'), threadId: z.string(), parentId: z.string(), body: z.string().min(1).max(65_000) }),
  z.object({ type: z.literal('resolve'), threadId: z.string(), resolved: z.boolean() }),
]);
const place = z.enum(['left', 'right', 'bottom', 'hidden']);
const settings = z.object({
  accent: z.enum(['blue', 'mint', 'coral', 'white']), codeSize: z.enum(['small', 'medium', 'large']), density: z.enum(['compact', 'relaxed']),
  diffColors: z.enum(['green-red', 'blue-orange']), diffStyle: z.enum(['unified', 'split']),
  panels: z.object({ files: place, ai: place, threads: place, activity: place }), hiddenSources: z.array(z.string()),
}).partial().strict();
const chatContext = z.object({ path: z.string().optional(), side: side.optional(), line: line.optional(), quote: z.string().max(5000).optional() });

/** Builds everything except the window. Tests use this too. */
export function createEngine(options: EngineOptions) {
  const log = options.log ?? (() => {});
  const isNew = !existsSync(options.dbFile);
  const db = openDb(options.dbFile);
  const bus = new Bus();
  const store = new Store(db, bus);
  if (isNew) for (const v of options.views ?? []) store.addView(v.name, v.filter, v.icon);
  const host = new Host(store, bus, log);
  const files = new FileLoader(store, host, bus, log);
  const search = new Search(store, log);
  const streams = new Streams(host, bus, options.silence);
  const chat = new Chat(store, streams);
  const walkthroughs = new Walkthroughs(store, streams, bus);
  const reviews = new Reviews(store, host, bus, log);
  const compare = new Comparisons(store, host, log);
  const summaries = new Summaries(store, streams, bus);
  const refresher = new Refresher(store, host);
  let stopSearch = async () => {};

  host.onChange = () => { files.wake(); compare.wake(); search.wake(); };
  host.onReady = () => { refresher.forget(); files.wake(); compare.wake(); reviews.checkUnknown(); };
  files.onLoaded = () => search.wake();
  if (options.search) {
    const meili = new Meili(options.search.binary, options.search.dir, log);
    meili.onReady = () => void search.use(meili).catch((e: Error) => log(`Search could not start: ${e.message}`));
    void meili.start();
    stopSearch = () => meili.stop();
  }

  const pullOf = (id: string) => {
    const pull = store.pull(id);
    if (!pull) throw new UserError('This pull request is not here any more.');
    return pull;
  };
  const id = z.string().min(1);
  const pair = z.object({ id, base: id, revision: id });
  const revisionOf = (pullId: string, revision: string) => {
    if (!pullOf(pullId).revisions.some((r) => r.id === revision)) throw new UserError('This revision is not part of the pull request any more.');
    return revision;
  };
  const refresh = () => bus.emit({ type: 'boot' });
  // Counts of views that include text depend on the index.
  search.onChange = () => { bus.emit({ type: 'search' }); if (store.savedViews().some((v) => v.filter.text)) { refresh(); bus.emit({ type: 'inbox' }); } };
  /** Checks the input, then runs. This list is everything the window can ask for. */
  const action = <I extends z.ZodType, O>(input: I, run: (input: z.output<I>, signal: AbortSignal) => O | Promise<O>) => ({ input, run });
  const none = z.undefined();

  const api = {
    boot: action(none, async (): Promise<Boot> => {
      const info = store.clientInfo();
      return {
        client: host.connection, reviewer: info?.reviewer ?? null, clientName: info?.client.name ?? null, capabilities: host.capabilities,
        sources: info?.sources ?? [], settings: store.settings(), views: store.viewCounts(), saved: await search.savedViews(),
        filters: [...BUILT_IN_FILTERS, ...(info?.fields ?? []).filter((f) => !BUILT_IN_FILTERS.some((b) => b.key === f.key))],
      };
    }),
    inbox: action(z.object({ view: z.enum(['review', 'waiting', 'merged']).optional(), filter: filter.optional(), sort: sort.optional(), limit: z.number().int().max(10_000) }),
      (q) => (q.filter ? search.inbox(q.filter, q.limit, q.sort) : store.inbox(q.view ?? 'review', q.limit, q.sort))),
    search: action(filter.extend({ pick: z.object({ key: z.string(), want: z.string() }).optional() }), (q) => search.search(q)),
    preview: action(z.object({ id }), (q) => { pullOf(q.id); void files.ensure(q.id); return store.preview(q.id)!; }),
    pull: action(z.object({ id }), (q): PullDetail => {
      pullOf(q.id);
      void files.ensure(q.id);
      const d = store.detail(q.id)!;
      return { ...d, fresh: refresher.state(q.id), messages: chat.live(d.messages), attempt: walkthroughs.attempt(q.id) };
    }),
    /** Asks the client for the newest state. "again" is for when the reviewer asks for it. */
    refresh: action(z.object({ id, again: z.boolean().optional() }), (q) => { void refresher.run(pullOf(q.id).id, q.again); }),
    comparison: action(pair, async (q): Promise<Comparison> => {
      revisionOf(q.id, q.base); revisionOf(q.id, q.revision);
      if (q.base === q.revision) throw new UserError('Pick two different revisions.');
      const have = store.comparison(q.id, q.base, q.revision);
      if (!have && !host.capabilities.compareRevisions) throw new UserError('Your client cannot compare revisions.');
      if (!have && !host.online) throw new UserError('This comparison was not downloaded before the client went offline.');
      const c = have ?? await compare.get(q.id, q.base, q.revision);
      if (!c) throw new UserError('This revision is not part of the pull request any more.');
      return { ...c, summary: summaries.get(q.id, q.base, q.revision) };
    }),
    /** The pull request as it was while an earlier revision was the newest. */
    snapshot: action(z.object({ id, revision: id }), async (q): Promise<Snapshot> => {
      revisionOf(q.id, q.revision);
      const have = store.comparison(q.id, '', q.revision) !== null;
      if (!have && !host.capabilities.compareRevisions) throw new UserError('Your client only has the latest revision.');
      if (!have && !host.online) throw new UserError('This revision was not downloaded before the client went offline.');
      if (!have) await compare.get(q.id, '', q.revision);
      const s = store.snapshot(q.id, q.revision);
      if (!s) throw new UserError('This revision is not part of the pull request any more.');
      return s;
    }),
    summarize: action(pair, (q) => {
      const pull = pullOf(q.id);
      revisionOf(q.id, q.base); revisionOf(q.id, q.revision);
      if (!host.capabilities.revisionSummary) {
        bus.notice({ tone: 'warn', title: 'Not supported', text: `Your client cannot summarize changes in ${pull.repo}.` });
        return;
      }
      if (!host.online) throw new UserError('You can ask for a summary when the client is back.');
      void summaries.write(q.id, q.base, q.revision);
    }),
    stopSummary: action(pair, (q) => { summaries.stop(q.id, q.base, q.revision); }),
    patches: action(z.object({ id }), async (q) => {
      pullOf(q.id);
      await files.ensure(q.id);
      const p = store.patches(q.id);
      if (!p) throw new UserError(host.online ? files.why.get(q.id) ?? 'The files could not be loaded.' : 'These files were not downloaded before the client went offline.');
      return p;
    }),
    seen: action(z.object({ id }), (q) => { if (store.markSeen(q.id)) { bus.emit({ type: 'inbox' }); refresh(); } }),
    setViewed: action(z.object({ id, path: z.string(), viewed: z.boolean() }), (q) => { store.setViewed(pullOf(q.id).id, q.path, q.viewed); store.changed([q.id]); }),
    dismiss: action(z.object({ id, source: z.string(), annotationId: z.string(), dismissed: z.boolean() }), (q) => {
      store.dismiss(pullOf(q.id).id, q.source, q.annotationId, q.dismissed);
      store.changed([q.id]);
    }),
    addDraft: action(z.object({ id, draft }), (q) => { const made = store.addDraft(pullOf(q.id).id, q.draft); store.changed([q.id]); return { id: made }; }),
    updateDraft: action(z.object({ draftId: id, body: z.string().max(65_000).optional(), suggestion: Suggestion.optional() }), ({ draftId, ...patch }) => {
      const owner = store.draftOwner(draftId);
      if (!owner) throw new UserError('This draft is gone.');
      store.updateDraft(draftId, patch);
      store.changed([owner]);
    }),
    removeDraft: action(z.object({ draftId: id }), (q) => { const owner = store.draftOwner(q.draftId); store.removeDraft(q.draftId); if (owner) store.changed([owner]); }),
    setReview: action(z.object({ id, approving: z.boolean().optional(), /** The revision the reviewer is looking at. */ revision: id.optional(), decision: z.enum(['comment', 'requestChanges']).optional(), summary: z.string().max(65_000).optional() }), ({ id, revision, ...patch }) => {
      if (patch.approving && revision !== undefined && pullOf(id).revision !== revision) throw new UserError('There are new changes. Show them before you approve.');
      store.setReview(pullOf(id).id, patch);
      store.changed([id]);
    }),
    submit: action(z.object({ id, approving: z.boolean().optional() }), async (q) => { await reviews.submit(pullOf(q.id).id, q.approving); return store.detail(q.id)?.submission ?? null; }),
    ask: action(z.object({ id, conversation: z.string().max(200).default(MAIN_CONVERSATION), text: z.string().trim().min(1).max(20_000), context: chatContext.default({}) }), (q) => {
      chat.send(pullOf(q.id).id, q.conversation, q.text, q.context);
    }),
    askAgain: action(z.object({ id, messageId: id, context: chatContext.default({}) }), (q) => { chat.retry(pullOf(q.id).id, q.messageId, q.context); }),
    stopAnswer: action(z.object({ messageId: id }), (q) => { streams.stop(q.messageId); }),
    generateWalkthrough: action(z.object({ id }), (q) => {
      const pull = pullOf(q.id);
      if (!pull.walkthroughs || !host.capabilities.walkthroughGenerate) {
        bus.notice({ tone: 'warn', title: 'Not supported', text: `Walkthroughs aren’t available for ${pull.repo}.` });
        return;
      }
      void walkthroughs.write(pull.id);
    }),
    stopWalkthrough: action(z.object({ id }), (q) => { walkthroughs.stop(q.id); }),
    /** Forgets one that did not finish, so that the finished one shows again. */
    dropAttempt: action(z.object({ id }), (q) => { walkthroughs.drop(q.id); }),
    content: action(z.object({ id, path: z.string(), side, revision: id.optional() }), ({ id, revision, ...q }, signal) => {
      const pull = pullOf(id);
      return host.request('file/content', { pullRequest: pull.id, revision: revision ?? pull.revision, ...q }, signal);
    }),
    hover: action(z.object({ id, path: z.string(), side, line, column: line, text: z.string(), revision: id.optional() }), ({ id, revision, ...q }, signal) => {
      const pull = pullOf(id);
      return host.capabilities.hover ? host.request('hover/get', { pullRequest: pull.id, revision: revision ?? pull.revision, ...q }, signal) : null;
    }),
    addView: action(z.object({ name: z.string().trim().min(1).max(100), filter }), (q) => { const made = store.addView(q.name, q.filter); refresh(); return { id: made }; }),
    renameView: action(z.object({ id, name: z.string().trim().min(1).max(100) }), (q) => { store.renameView(q.id, q.name); refresh(); }),
    removeView: action(z.object({ id }), (q) => { store.removeView(q.id); refresh(); }),
    setSettings: action(settings, (q) => { store.setSettings(q); refresh(); }),
    resetSettings: action(none, () => { store.resetSettings(); refresh(); }),
  };

  return {
    api, store, host, search, files, bus, reviews,
    /** Runs one action by name. Everything that arrives from the window goes through here. */
    async call(name: string, input: unknown, signal: AbortSignal = new AbortController().signal): Promise<unknown> {
      if (!Object.hasOwn(api, name)) throw new UserError('Unknown action.');
      const a = api[name as keyof typeof api] as { input: z.ZodType; run(input: unknown, signal: AbortSignal): unknown };
      return a.run(a.input.parse(input), signal);
    },
    async close() {
      await Promise.all([host.stop(), stopSearch()]);
      // Answers and reviews that were cut off write down how they ended first.
      await new Promise((r) => setImmediate(r));
      db.close();
    },
  };
}
export { UserError };
export type Engine = ReturnType<typeof createEngine>;
type Api = Engine['api'];
export type ActionName = keyof Api;
export type ActionInput<N extends ActionName> = z.input<Api[N]['input']>;
export type ActionResult<N extends ActionName> = Awaited<ReturnType<Api[N]['run']>>;
export type { LiveEvent };
