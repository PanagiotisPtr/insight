import type { Activity, PullRequest, Side, Thread } from '@insight/protocol';
import type { Approvals } from './api-types.ts';
import { approvals } from './inbox.ts';

type Place = { revision: string; path?: string | undefined; side: Side; line: number | null };
type Spot = { path: string; side: Side; line: number };
/** Finds the line of one revision again in another. Null when it is not there, or when that code is not on this Mac. */
export type Follow = (from: string, at: Spot, to: string) => number | null;

/** When the next revision came. Until then, this one was the newest. */
export function until(pull: PullRequest, revision: string): number {
  const next = pull.revisions[pull.revisions.findIndex((r) => r.id === revision) + 1];
  return next ? Date.parse(next.createdAt) : Infinity;
}

/** Who had approved while this revision was the newest, or approved exactly this one later. */
export function approvalsThen(pull: PullRequest, revision: string): Approvals {
  const end = until(pull, revision);
  const known = new Set(pull.revisions.slice(0, pull.revisions.findIndex((r) => r.id === revision) + 1).map((r) => r.id));
  return approvals({ ...pull, revision, reviews: pull.reviews.filter((r) => r.revision === revision || (known.has(r.revision) && Date.parse(r.at) < end)) });
}

/** The threads that were there, with the comments they had and at the lines they were on. */
export function threadsThen(pull: PullRequest, threads: Thread[], revision: string, follow: Follow): Thread[] {
  const end = until(pull, revision);
  const order = new Map(pull.revisions.map((r, i) => [r.id, i]));
  const now = order.get(revision)!;
  return threads.flatMap((t): Thread[] => {
    const places = (t.places ?? []).filter((p) => order.has(p.revision)).sort((a, b) => order.get(a.revision)! - order.get(b.revision)!);
    const here = places.find((p) => p.revision === revision);
    // Someone can also write on an old revision after a newer one came. Then that is where it belongs.
    const comments = t.comments.filter((c, i) => Date.parse(c.createdAt) < end || (i === 0 && places[0]?.revision === revision));
    if (!comments.length || (places[0] && order.get(places[0].revision)! > now)) return [];
    const today: Place = { revision: pull.revision, side: t.side, line: t.line };
    // From where it was before, or from where it is today when that code is not on this Mac.
    const before = places.findLast((p) => order.get(p.revision)! < now);
    let at = here ?? before ?? today;
    let line = here ? here.line : null;
    if (!here) for (const from of before ? [before, today] : [today]) {
      const path = from.path ?? t.path;
      line = from.line && path !== null ? follow(from.revision, { path, side: from.side, line: from.line }, revision) : null;
      if (line !== null) { at = from; break; }
    }
    const resolved = t.resolved && (t.resolvedAt === undefined || Date.parse(t.resolvedAt) < end);
    return [{ ...t, path: at.path ?? t.path, side: at.side, line, resolved, comments }];
  });
}

export const activityThen = (pull: PullRequest, activity: Activity[], revision: string) => activity.filter((a) => Date.parse(a.at) < until(pull, revision));
