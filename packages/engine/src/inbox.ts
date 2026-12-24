import type { ClientInfo, PullRequest, Thread } from '@insight/protocol';
import type { ViewId } from './api-types.ts';

type Reviewer = ClientInfo['reviewer'];
export type Placement = {
  view: ViewId | null; mention: boolean; reason: string; snippet: string;
  /** Changes when something new asks for the reviewer. Compared with what they last saw, or last marked done. */
  wake: string;
};

const plain = (s: string) => s.replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim();

/** Decides where a pull request belongs in the inbox, and why. `done` is the wake value when it was marked done. */
export function place(pull: PullRequest, threads: Thread[], me: Reviewer, done: string | null): Placement {
  const mine = pull.reviews.filter((r) => r.person.id === me.id).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  const request = pull.reviewRequests.find((r) => r.person === me.id || (r.team !== undefined && me.teams.includes(r.team)));
  const mention = lastMention(threads, me);
  const changed = mine !== undefined && mine.revision !== pull.revision;

  const needsMe = request !== undefined || changed;
  const wake = [needsMe ? pull.revision : '', request ? 'requested' : '', mention?.id ?? ''].join('|');
  const base = { mention: mention !== null, wake };

  if (pull.state !== 'open') {
    const involved = mine !== undefined || request !== undefined || mention !== null || done !== null;
    const verb = pull.state === 'merged' ? 'Merged' : 'Closed';
    return {
      ...base, mention: false, view: involved ? 'done' : null,
      reason: mine?.decision === 'approve' ? 'Approved' : verb,
      snippet: pull.closedBy ? `${verb} by ${pull.closedBy.name}` : verb,
    };
  }
  if (done === wake) return { ...base, mention: false, view: 'done', reason: 'Done', snippet: 'You marked this done' };

  const view: ViewId | null = needsMe ? 'review' : mine ? 'waiting' : null;
  const latest = mine?.at ?? pull.createdAt;
  if (mention && (mention.at > latest || !needsMe && !mine)) {
    return { ...base, view, reason: mention.reply ? 'Replied to you' : 'Mentioned', snippet: `“${plain(mention.body)}”` };
  }
  if (changed) {
    const verb = { approve: 'approved', requestChanges: 'asked for changes', comment: 'commented' }[mine.decision];
    return { ...base, view, reason: 'Changed since review', snippet: `New changes since you ${verb}` };
  }
  if (request) return { ...base, view, reason: request.label ?? 'Review requested', snippet: request.reason ?? plain(pull.summary) };
  if (mine) {
    const text = { approve: 'You approved this', requestChanges: 'You asked for changes', comment: 'You commented' }[mine.decision];
    return { ...base, view, reason: 'Waiting on author', snippet: plain(mine.summary) || text };
  }
  return { ...base, view, reason: '', snippet: plain(pull.summary) };
}

/** The newest comment that names the reviewer, or answers one of theirs, and that they have not answered since. */
export function lastMention(threads: Thread[], me: Reviewer) {
  let best: { id: string; at: string; body: string; reply: boolean; author: string } | null = null;
  const names = [me.id, me.name].map((n) => n.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|');
  // "@sam" but not "@samantha" or "x@sam.example".
  const named = new RegExp(`(?<![\\p{L}\\p{N}_.-])@(?:${names})(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'iu');
  for (const t of threads) {
    const own = new Set(t.comments.filter((c) => c.author.id === me.id).map((c) => c.id));
    const lastOwn = t.comments.filter((c) => own.has(c.id)).map((c) => c.createdAt).sort().at(-1) ?? '';
    for (const c of t.comments) {
      if (c.author.id === me.id || c.createdAt < lastOwn) continue;
      const reply = c.parentId !== undefined && own.has(c.parentId);
      if (!reply && !named.test(c.body)) continue;
      if (!best || c.createdAt > best.at) best = { id: c.id, at: c.createdAt, body: c.body, reply, author: c.author.name };
    }
  }
  return best;
}
