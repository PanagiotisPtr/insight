import type { ClientInfo, Person, PullRequest, Thread } from '@insight/protocol';
import type { Approvals, ViewId } from './api-types.ts';

type Reviewer = ClientInfo['reviewer'];
export type Placement = {
  view: ViewId | null; mention: boolean; reason: string; snippet: string;
  /** Changes when something new asks for the reviewer. Compared with what they last saw. */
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

const DID = { approve: 'You approved', requestChanges: 'Changes requested', comment: 'You commented' } as const;
const SINCE = { approve: 'approved', requestChanges: 'asked for changes', comment: 'commented' } as const;

/**
 * Decides where a pull request belongs in the inbox, and why. Nobody moves one by hand:
 * it needs you until you reviewed its newest revision, then it waits for its author, and in the end it is merged.
 */
export function place(pull: PullRequest, threads: Thread[], me: Reviewer): Placement {
  const mine = pull.reviews.filter((r) => r.person.id === me.id).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  const request = pull.reviewRequests.find((r) => r.person === me.id || (r.team !== undefined && me.teams.includes(r.team)));
  const mention = lastMention(threads, me);
  const changed = mine !== undefined && mine.revision !== pull.revision;
  const involved = mine !== undefined || request !== undefined || (mention !== null && pull.author.id !== me.id);
  const did = mine && DID[mine.decision];

  if (pull.state !== 'open') {
    const verb = pull.state === 'merged' ? 'Merged' : 'Closed';
    return {
      view: involved && pull.state === 'merged' ? 'merged' : null, mention: false, wake: '', reviewed: null,
      reason: did ?? (request ? 'You did not review' : ''), snippet: pull.closedBy ? `${verb} by ${pull.closedBy.name}` : verb,
    };
  }
  const view: ViewId | null = mine && !changed ? 'waiting' : involved ? 'review' : null;
  const base = {
    view, mention: view !== null && mention !== null,
    wake: view === null ? '' : [view === 'review' ? pull.revision : '', request ? 'requested' : '', mention?.id ?? ''].join('|'),
    reviewed: changed && pull.revisions.some((r) => r.id === mine.revision) ? mine.revision : null,
  };
  if (view && mention && mention.at > (mine?.at ?? pull.createdAt)) return { ...base, reason: mention.reply ? 'Replied to you' : 'Mentioned you', snippet: `“${plain(mention.body)}”` };
  if (changed) return { ...base, reason: 'New revision', snippet: `New changes since you ${SINCE[mine.decision]}` };
  if (mine) return { ...base, reason: did!, snippet: plain(mine.summary) || plain(pull.summary) };
  if (request) return { ...base, reason: request.label ?? 'Review requested', snippet: request.reason ?? plain(pull.summary) };
  return { ...base, reason: '', snippet: plain(pull.summary) };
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
