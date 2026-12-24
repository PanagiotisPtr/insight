import { createHash } from 'node:crypto';
import type { Chip, Filter, InboxPage, SavedView, SearchHit, SearchRequest, SearchResponse } from './api-types.ts';
import type { Meili } from './meili.ts';
import { patchLines } from './patch.ts';
import type { Store } from './store.ts';

/** Raise this when the documents or settings change. The index is then rebuilt from SQLite. */
const INDEX_VERSION = '1';
const CHUNK_LINES = 40;
const HITS = 50;

type Doc = {
  id: string; pull: string; part: 'main' | 'talk' | 'code'; stamp: string;
  title?: string; text: string; names?: string; path?: string; line?: number | null; who?: string;
  /** Code only. The line number of each line of text, negative for the old side. */
  lines?: number[];
};

const key = (s: string) => createHash('sha1').update(s).digest('base64url');
/** The words inside code names, so "Delay" finds nextDelay and "attempts" finds MAX_ATTEMPTS. */
export const codeWords = (s: string) =>
  [...new Set((s.match(/[A-Za-z][A-Za-z0-9]*/g) ?? []).flatMap((w) => {
    const parts = w.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
    return parts.length > 1 ? parts : [];
  }))].join(' ');

/** Free text comes from Meilisearch. Filters and counts always come from SQLite. */
export class Search {
  /** Results may be different now. */
  onChange: () => void = () => {};
  private store: Store;
  private meili: Meili | null = null;
  private busy = false;
  private again = false;
  private log: (line: string) => void;

  constructor(store: Store, log: (line: string) => void = () => {}) {
    this.store = store;
    this.log = log;
  }

  /** Called every time Meilisearch starts, also after it crashed. */
  async use(meili: Meili) {
    this.meili = meili;
    if (this.store.meta('index_version') !== INDEX_VERSION || !(await this.hasIndex())) await this.rebuild();
    this.onChange();
    this.wake();
  }

  get available() { return this.meili?.ready ?? false; }

  private async hasIndex() {
    return this.meili!.call('GET', '/indexes/insight').then(() => true, () => false);
  }

  /** Everything in the index can be made again from SQLite. */
  async rebuild() {
    const m = this.meili!;
    this.store.setMeta('index_version', null);
    if (await this.hasIndex()) await m.write('DELETE', '/indexes/insight');
    await m.write('POST', '/indexes', { uid: 'insight', primaryKey: 'id' });
    await m.write('PATCH', '/indexes/insight/settings', {
      searchableAttributes: ['title', 'text', 'names', 'path', 'who'],
      filterableAttributes: ['pull', 'part', 'stamp'],
      distinctAttribute: 'pull',
      pagination: { maxTotalHits: 10_000 },
      typoTolerance: { minWordSizeForTypos: { oneTypo: 5, twoTypos: 9 } },
    });
    this.store.queueEverything();
    this.store.setMeta('index_version', INDEX_VERSION);
  }

  /** Indexes what is queued. Safe to call at any time. */
  wake() {
    if (this.busy) { this.again = true; return; }
    if (!this.available || this.store.meta('index_version') !== INDEX_VERSION) return;
    this.busy = true;
    void this.drain().catch((e) => {
      this.log(`Search indexing stopped: ${e instanceof Error ? e.message : e}`);
      setTimeout(() => this.wake(), 2000).unref();
    }).finally(() => {
      this.busy = false;
      if (this.again) { this.again = false; this.wake(); }
    });
  }

  private async drain() {
    for (;;) {
      const batch = this.store.indexBatch(40);
      if (!batch.length || !this.available) return;
      const docs: Doc[] = [];
      const stale: string[] = [];
      for (const { pull_id } of batch) {
        const made = this.documents(pull_id);
        docs.push(...made.docs);
        stale.push(`(pull = ${key(pull_id)} AND stamp != ${JSON.stringify(made.stamp)})`);
        await new Promise((r) => setImmediate(r));
      }
      if (docs.length) await this.meili!.write('POST', '/indexes/insight/documents', docs);
      // Old documents go last, so a pull request is never missing from search while it is updated.
      await this.meili!.write('POST', '/indexes/insight/documents/delete', { filter: stale.join(' OR ') });
      this.store.indexed(batch);
      this.onChange();
    }
  }

  private documents(id: string): { docs: Doc[]; stamp: string } {
    const pull = this.store.pull(id);
    if (!pull) return { docs: [], stamp: 'gone' };
    const p = key(id);
    const patches = this.store.patches(id);
    const threads = this.store.threads(id);
    const stamp = key(JSON.stringify([patches?.revision, pull.title, pull.summary, pull.description, threads]));
    const base = { pull: p, stamp };
    const docs: Doc[] = [{
      ...base, id: `${p}-m`, part: 'main', title: pull.title, who: pull.author.name,
      text: `${pull.repo} #${pull.number} ${pull.sourceBranch}\n${pull.summary}\n${pull.description}`.slice(0, 100_000),
    }];
    for (const t of threads) {
      for (const c of t.comments) docs.push({ ...base, id: `${p}-t${key(c.id)}`, part: 'talk', text: c.body, who: c.author.name, line: t.line, ...(t.path ? { path: t.path } : {}) });
    }
    patches?.files.forEach((f, i) => {
      const push = (n: number, text: string[], lines: number[]) => {
        const body = text.join('\n');
        docs.push({ ...base, id: `${p}-c${i}-${n}`, part: 'code', path: f.path, text: body, lines, names: codeWords(`${f.path} ${body}`) });
      };
      let text: string[] = [];
      let lines: number[] = [];
      let n = 0;
      for (const l of f.patch ? patchLines(f.patch) : []) {
        if (l.kind === ' ') continue;
        text.push(l.text.slice(0, 500));
        lines.push(l.new ?? -l.old!);
        if (text.length === CHUNK_LINES) { push(n++, text, lines); text = []; lines = []; }
      }
      if (text.length || n === 0) push(n, text, lines);
    });
    return { docs, stamp };
  }

  async search(req: SearchRequest): Promise<SearchResponse> {
    const text = req.text.trim();
    if (req.pick) {
      const others = req.chips.filter((c) => c.key !== req.pick!.key);
      const ids = text ? await this.ids(others, text, 1000) : null;
      return { kind: 'values', values: this.store.facetValues(req.pick.key, req.pick.want, req.chips, ids) };
    }
    if (!text) {
      const page = this.store.filtered(req.chips, HITS);
      return { kind: 'pulls', hits: page.rows.map((row) => ({ row })), total: page.total };
    }
    const found = await this.find(req.chips, text, HITS, true);
    if (!found) {
      const ids = this.titleMatches(req.chips, text);
      return { kind: 'pulls', hits: this.store.rows(ids.slice(0, HITS)).map((row) => ({ row })), total: ids.length, textUnavailable: true };
    }
    const rows = new Map(this.store.rows(found.docs.map((d) => d.id)).map((r) => [r.id, r]));
    const words = text.toLowerCase().split(/\s+/);
    const hits = found.docs.flatMap((d): SearchHit[] => {
      const row = rows.get(d.id);
      return row ? [{ row, ...describe(d.doc, words) }] : [];
    });
    // Text search is behind for a moment after a start or a change. Titles fill the gap, and the answer says so.
    const late = this.late(req.chips, text, new Set(rows.keys()));
    const total = found.total + late.ids.length;
    hits.push(...this.store.rows(late.ids.slice(0, Math.max(0, HITS - hits.length))).map((row) => ({ row })));
    return { kind: 'pulls', hits, total, ...(late.waiting > 40 || (late.waiting && !total) ? { textUnavailable: true } : {}) };
  }

  /** The inbox, filtered by a view that may include text. */
  async inbox(filter: Filter, limit: number): Promise<InboxPage> {
    const text = filter.text.trim();
    if (!text) return this.store.filtered(filter.chips, limit);
    const ids = await this.ids(filter.chips, text, 1000);
    const rows = this.store.rows(ids).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { rows: rows.slice(0, limit), total: rows.length, unread: rows.filter((r) => r.unread).length };
  }

  /** Saved views, with counts for the ones that include text too. */
  async savedViews(): Promise<SavedView[]> {
    return Promise.all(this.store.savedViews().map(async (v) => {
      if (!v.filter.text.trim()) return v;
      const page = await this.inbox(v.filter, 0);
      return { ...v, count: page.total, unread: page.unread };
    }));
  }

  private async ids(chips: Chip[], text: string, limit: number) {
    const found = (await this.find(chips, text, limit, false))?.docs.map((d) => d.id);
    return found ? [...found, ...this.late(chips, text, new Set(found)).ids] : this.titleMatches(chips, text);
  }

  private late(chips: Chip[], text: string, found: Set<string>) {
    const waiting = this.store.waitingForIndex();
    return { waiting: waiting.size, ids: waiting.size ? this.titleMatches(chips, text, (id) => waiting.has(id) && !found.has(id)) : [] };
  }

  /** Used only while Meilisearch is starting, behind or down. */
  private titleMatches(chips: Chip[], text: string, among: (id: string) => boolean = () => true) {
    const words = text.toLowerCase().split(/\s+/);
    return this.store.matchingIds(chips).filter(among).filter((id) => {
      const p = this.store.pull(id)!;
      const hay = `${p.title} ${p.author.name} ${p.repo} #${p.number}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }

  private async find(chips: Chip[], text: string, limit: number, full: boolean) {
    if (!this.available || this.store.meta('index_version') !== INDEX_VERSION) return null;
    const ids = this.store.matchingIds(chips);
    const byKey = new Map(ids.map((id) => [key(id), id]));
    if (!ids.length) return { docs: [], total: 0 };
    try {
      const r = await this.meili!.call<{ hits: Doc[]; estimatedTotalHits: number }>('POST', '/indexes/insight/search', {
        q: text, limit, matchingStrategy: 'all',
        attributesToRetrieve: full ? ['pull', 'part', 'text', 'path', 'line', 'who', 'lines'] : ['pull'],
        ...(chips.length ? { filter: `pull IN [${[...byKey.keys()].join(',')}]` } : {}),
      }, 3000); // Titles are better than waiting any longer.
      return { docs: r.hits.flatMap((doc) => { const id = byKey.get(doc.pull); return id ? [{ id, doc }] : []; }), total: r.estimatedTotalHits };
    } catch (e) {
      this.log(`Search failed: ${e instanceof Error ? e.message : e}`);
      return null;
    }
  }
}

/** Finds the line that explains why a pull request matched. */
function describe(doc: Doc, words: string[]): Pick<SearchHit, 'found'> {
  if (doc.part === 'main') return {};
  if (doc.part === 'talk') {
    return { found: { kind: 'comment', text: doc.text.replace(/\s+/g, ' ').slice(0, 200), label: doc.who ?? '', ...(doc.path ? { path: doc.path } : {}), ...(doc.line ? { line: doc.line } : {}) } };
  }
  const score = (t: string) => { const l = t.toLowerCase(); return words.reduce((n, w) => n + (l.includes(w) ? w.length : 0), 0); };
  let best = 0;
  let bestScore = 0;
  const lines = doc.text.split('\n');
  lines.forEach((l, i) => { const s = score(l); if (s > bestScore) { best = i; bestScore = s; } });
  const name = doc.path!.split('/').pop()!;
  const n = doc.lines?.[best];
  if (!bestScore || n === undefined) return { found: { kind: 'text', text: doc.path!, label: '', path: doc.path! } };
  return { found: { kind: 'code', text: lines[best]!.trim().slice(0, 200), label: `${name}:${Math.abs(n)}`, path: doc.path!, line: Math.abs(n), side: n < 0 ? 'old' : 'new' } };
}
