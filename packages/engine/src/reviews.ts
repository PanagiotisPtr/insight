import { randomUUID } from 'node:crypto';
import { ErrorCode, RpcError, type HostParams, type ReviewItem, type SubmitResult } from '@insight/protocol';
import type { Draft } from './api-types.ts';
import type { Bus } from './bus.ts';
import type { Host } from './host.ts';
import type { Store } from './store.ts';

export class UserError extends Error {}
type Submit = HostParams<'review/submit'>;

const item = (d: Draft): ReviewItem => {
  if (d.type === 'comment') {
    return {
      type: 'comment', id: d.id, path: d.path, side: d.side, body: d.body,
      // The old line number would point at unrelated code.
      line: d.outdated ? null : d.line,
      ...(d.suggestion && !d.outdated ? { suggestion: d.suggestion } : {}),
    };
  }
  if (d.type === 'reply') return { type: 'reply', id: d.id, threadId: d.threadId, parentId: d.parentId, body: d.body };
  return { type: 'resolve', id: d.id, threadId: d.threadId, resolved: d.resolved };
};

/** Submits reviews, and finds out what happened when the answer is lost. */
export class Reviews {
  private store: Store;
  private host: Host;
  private bus: Bus;
  private checking = new Set<string>();
  private log: (line: string) => void;

  constructor(store: Store, host: Host, bus: Bus, log: (line: string) => void = () => {}) {
    this.log = log;
    this.store = store;
    this.host = host;
    this.bus = bus;
  }

  /** "approving" is what the reviewer saw when they pressed Submit. */
  async submit(pullId: string, approving?: boolean) {
    const detail = this.store.detail(pullId);
    if (!detail) throw new UserError('This pull request is gone.');
    if (detail.submission?.state === 'sending' || detail.submission?.state === 'unknown') throw new UserError('Your last submission is still being checked.');
    if (!this.host.online) throw new UserError('Insight is offline. Your drafts are saved.');
    const { review, drafts, pull } = detail;
    if (pull.state !== 'open') throw new UserError(`This pull request is already ${pull.state}.`);
    // A new revision can arrive in the moment before the click.
    if (approving && !review.approving) throw new UserError('New changes arrived and took your approval back. Look at them, then approve again.');
    const decision = review.approving ? 'approve' : review.decision;
    if (decision === 'comment' && !drafts.length && !review.summary.trim()) throw new UserError('Add a comment or a summary, or approve.');
    const payload: Submit = {
      submissionId: randomUUID(), pullRequest: pullId, revision: pull.revision, decision, summary: review.summary.trim(), items: drafts.map(item),
    };
    this.store.createSubmission(payload.submissionId, pullId, payload);
    this.store.changed([pullId]);
    try {
      await this.host.requestChanges('review/submit', payload, (result) => this.finish(payload, result));
    } catch (e) {
      const lost = e instanceof RpcError && (e.code === ErrorCode.timeout || e.code === ErrorCode.disconnected);
      if (lost) {
        this.store.setSubmission(payload.submissionId, 'unknown', 'Insight lost the connection while sending. Checking what was posted.');
        this.store.changed([pullId]);
        void this.check(payload.submissionId, pullId);
      } else {
        this.finish(payload, { status: 'rejected', message: e instanceof Error ? e.message : 'The review was not posted.', decisionPosted: false, failed: [], changes: [] });
      }
    }
  }

  /** Call after every connect. */
  checkUnknown() {
    for (const s of this.store.unknownSubmissions()) void this.check(s.id, s.pull_id);
  }

  private async check(id: string, pullId: string) {
    if (this.checking.has(id)) return;
    this.checking.add(id);
    try {
      while (this.host.online) {
        const payload = this.store.submissionPayload<Submit>(id)!;
        const state = await this.host.requestChanges('review/status', { submissionId: id }, ({ state, result }) => {
          if (state !== 'finished' || !result) return state;
          this.finish(payload, result);
          return 'done';
        });
        if (state === 'done') return;
        if (state === 'unknown') {
          return this.finish(payload, { status: 'rejected', message: 'The review never arrived. Nothing was posted, so you can submit it again.', decisionPosted: false, failed: [], changes: [] });
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch { /* The next connect checks again. */ } finally {
      this.checking.delete(id);
      this.store.changed([pullId]);
    }
  }

  private finish(payload: Submit, result: SubmitResult) {
    const end = (r: SubmitResult) => this.store.finishSubmission(payload.submissionId, payload.pullRequest, payload.items.map((i) => i.id), r);
    let before;
    try {
      before = end(result);
    } catch (e) {
      // What was posted is posted, also when the changes that came with it cannot be used.
      this.log(`The changes of a submitted review were refused: ${e instanceof Error ? e.message : e}`);
      before = end({ ...result, changes: [] });
    }
    this.store.changed([payload.pullRequest, ...before.keys()]);
    this.host.onChange(before.keys());
    const pullId = payload.pullRequest;
    const now = this.store.pull(pullId);
    const title = now?.title ?? '';
    const late = payload.decision === 'approve' && result.status !== 'rejected' && result.decisionPosted && now !== null && now.revision !== payload.revision;
    if (late) this.bus.notice({ tone: 'warn', title: 'Approve again', text: `New changes arrived while your approval was being sent, so it does not count for them: ${title}`, pullId });
    else if (result.status === 'accepted') this.bus.notice({ tone: 'good', title: payload.decision === 'approve' ? 'Approved' : 'Review submitted', text: title, pullId });
    else if (result.status === 'partial') this.bus.notice({ tone: 'warn', submission: true, title: 'Part of your review was not posted', text: result.message ?? title, pullId });
    else this.bus.notice({ tone: 'bad', submission: true, title: 'Your review was not posted', text: result.message ?? 'Your drafts are still here.', pullId });
  }
}
