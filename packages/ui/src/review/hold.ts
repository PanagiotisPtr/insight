import { useState } from 'react';
import type { PullDetail, Settings, SourceAnnotation, Thread } from '@insight/engine';
import type { Patches } from '../data.ts';

/** What is on screen. It only changes when the reader does something, never because an update came in. */
export type View = { detail: PullDetail; patches: Patches; patchOf: Map<string, string | null> };
export type News = { who: string; what: string; action: string; push: boolean; first: { path: string; side: 'old' | 'new'; line: number } | null };
type Base = { detail: PullDetail; patches: Patches; patchOf: View['patchOf']; submission: string };

const noteKey = (a: SourceAnnotation) => `${a.source}\n${a.id}\n${a.revision}`;
const talk = (t: Thread) => `${t.resolved} ${t.line} ${t.comments.map((c) => `${c.id} ${c.body}`).join('\n')}`;
const sent = (d: PullDetail) => `${d.submission?.id} ${d.submission?.state}`;

export function useHeld(detail: PullDetail | undefined, patches: Patches | undefined, onScreen: (path: string) => boolean, settings: Settings, names: (source: string) => string) {
  const [base, setBase] = useState<Base | null>(null);
  const ready = detail?.files && patches && patches.revision === detail.pull.revision;
  const take = (): Base => ({ detail: detail!, patches: patches!, submission: sent(detail!), patchOf: base?.patches === patches ? base!.patchOf : new Map(patches!.files.map((f) => [f.path, f.patch])) });

  let now = base;
  // Your own review: nothing comes as a surprise.
  if (ready && (!base || (base.submission !== sent(detail) && base.detail.pull.revision === detail.pull.revision))) setBase(now = take());
  if (!detail || !now) return { view: null, news: null, show: () => {} };

  const show = () => { if (ready) setBase(take()); };
  if (detail.pull.revision !== now.detail.pull.revision) {
    const { threads, annotations } = now.detail;
    // Files whose code is the same keep the mark you give them now.
    const viewed = new Map(detail.files?.map((f) => [f.path, f.viewed]));
    const files = now.detail.files?.map((f) => ({ ...f, viewed: viewed.get(f.path) ?? f.viewed })) ?? null;
    const view: View = { detail: { ...detail, files, threads, annotations, pull: { ...detail.pull, revision: now.detail.pull.revision } }, patches: now.patches, patchOf: now.patchOf };
    const news: News | null = ready ? { who: detail.pull.author.name, what: 'pushed new changes', action: 'Show them', push: true, first: null } : null;
    return { view, news, show };
  }

  // What lands in a file that is not on screen moves nothing you are reading, so it is simply there.
  const waits = new Map<string, boolean>();
  const wait = (path: string) => { let w = waits.get(path); if (w === undefined) waits.set(path, w = onScreen(path)); return w; };
  let quiet = false;
  const added: { who: string; kind: 'note' | 'talk'; at: News['first'] }[] = [];
  const knownNotes = new Set(now.detail.annotations.map(noteKey));
  const annotations = detail.annotations.filter((a) => {
    if (knownNotes.has(noteKey(a)) || settings.hiddenSources.includes(a.source)) return true;
    if (!wait(a.path)) return quiet = true;
    added.push({ who: names(a.source), kind: 'note', at: { path: a.path, side: a.side, line: a.endLine } });
    return false;
  });
  const knownTalk = new Map(now.detail.threads.map((t) => [t.id, t]));
  const threads = detail.threads.flatMap((t) => {
    const old = knownTalk.get(t.id);
    if (old && talk(old) === talk(t)) return [t];
    if (!t.path || !wait(t.path)) { quiet = true; return [t]; }
    const last = t.comments.at(-1)!;
    added.push({ who: old && old.comments.length === t.comments.length ? 'Someone' : last.author.name, kind: 'talk', at: t.line ? { path: t.path, side: t.side, line: t.line } : null });
    return old ? [old] : [];
  });
  const view: View = { detail: { ...detail, annotations, threads }, patches: now.patches, patchOf: now.patchOf };
  // What was let through stays, also when its file comes on screen later.
  if (quiet) setBase({ ...now, detail: view.detail });
  if (!added.length) return { view, news: null, show };
  const who = [...new Set(added.map((a) => a.who))];
  const notes = added.every((a) => a.kind === 'note');
  const one = added.length === 1;
  const what = who.length > 1 ? `${added.length} updates`
    : notes ? `just added ${one ? '1 annotation' : `${added.length} annotations`}` : one ? 'just commented' : `just added ${added.length} comments`;
  return { view, news: { who: who.length > 1 ? '' : who[0]!, what, action: one ? 'Show it' : 'Show them', push: false, first: added[0]!.at } satisfies News, show };
}
