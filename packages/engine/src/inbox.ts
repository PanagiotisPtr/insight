import type { ClientInfo, Person, PullRequest, Thread } from '@insight/protocol';
import type { Approvals, ViewId } from './api-types.ts';

type Reviewer = ClientInfo['reviewer'];
export type Placement = {
  view: ViewId | null; mention: boolean; reason: string; snippet: string;
  /** Changes when something new asks for the reviewer. Compared with what they last saw, or last marked done. */
  wake: string;
  /** The revision of their last review, when there is something newer to compare it with. */
  reviewed: string | null;
};

const plain = (s: string) => s.replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim();

/**
 * An approval counts only for the revision it was given on. The newest decision of each person wins.
 * A comment is not a decision, so it does not take an approval back.
 */
export function approvals(pull: PullRequest): Approvals {
  const last = new Map<string, { approve: boolean; now: boolean; person: Person }>();
  for (const r of [...pull.reviews].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (r.decision !== 'comment') last.set(r.person.id, { approve: r.decision === 'approve', now: r.revision === pull.revision, person: r.person });
  }
  const yes = [...last.values()].filter((d) => d.approve);
  return { needed: pull.approvals.needed, given: yes.filter((d) => d.now).map((d) => d.person), outdated: yes.filter((d) => !d.now).map((d) => d.person) };
}

/** Decides where a pull request belongs in the inbox, and why. `done` is the wake value when it was marked done. */
export function place(pull: PullRequest, threads: Thread[], me: Reviewer, done: string | null): Placement {
  const mine = pull.reviews.filter((r) => r.person.id === me.id).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  const request = pull.reviewRequests.find((r) => r.person === me.id || (r.team !== undefined && me.teams.includes(r.team)));
  const mention = lastMention(threads, me);
  const changed = mine !== undefined && mine.revision !== pull.revision;

  const needsMe = request !== undefined || changed;
  const wake = [needsMe ? pull.revision : '', request ? 'requested' : '', mention?.id ?? ''].join('|');
  const reviewed = changed && pull.revisions.some((r) => r.id === mine.revision) ? mine.revision : null;
  const base = { mention: mention !== null, wake, reviewed };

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
    return { ...base, view, reason: mine.decision === 'approve' ? 'Changed since you approved' : 'Changed since review', snippet: `New changes since you ${verb}` };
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
