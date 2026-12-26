import { useEffect, useRef, useState } from 'react';
import type { Boot, PullDetail } from '@insight/engine';
import type { Nav } from '../app.tsx';
import { Button, Close, namesOf, Icon, Segments, Spinner } from '../bits.tsx';
import { act, actNow } from '../data.ts';
import css from './review.module.css';
import { useText } from './text.ts';

export const myReview = (d: PullDetail, me: string | undefined) => d.pull.reviews.findLast((r) => r.person.id === me);

export function Decide({ nav, id, shown, off, detail, boot, open, setOpen }: { nav: Nav; id: string; /** The revision on screen. */ shown: string; /** Why nothing can be decided here. */ off?: string | undefined; detail: PullDetail; boot: Boot; open: boolean; setOpen(o: boolean): void }) {
  const { review, drafts, pull, submission, approvals } = detail;
  const box = useRef<HTMLDivElement>(null);
  const me = boot.reviewer?.id;
  const approved = approvals.given.some((p) => p.id === me);
  const again = !approved && (review.cleared || approvals.outdated.some((p) => p.id === me));
  const on = review.approving;
  const sending = submission?.state === 'sending' || submission?.state === 'unknown';
  const asking = !on && review.decision === 'requestChanges';
  const [summary, setSummary] = useText(`summary ${id}`, review.summary);
  const [failed, setFailed] = useState<string | null>(null);
  const set = (patch: Partial<PullDetail['review']>) => actNow(id, (d) => ({ ...d, review: { ...d.review, ...patch } }), 'setReview', { id, ...patch, ...(patch.approving ? { revision: shown } : {}) });

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setOpen(false); box.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus(); } };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open, setOpen]);
  // A posted review takes its summary with it. The panel closes when that happened while it was open.
  const last = useRef(submission);
  useEffect(() => {
    const was = last.current;
    last.current = submission;
    if (!submission || (was?.id === submission.id && was.state === submission.state)) return;
    if (submission.state !== 'accepted') return;
    setSummary('');
    setOpen(false);
    // This one is finished, so on to the next.
    nav.go({ at: 'inbox' });
  }, [submission]);

  const n = drafts.length;
  const offline = boot.client.state === 'offline' || boot.client.state === 'connecting' || boot.client.state === 'signedOut';
  const nothing = !on && !asking && !n && !summary.trim();
  const why = offline ? 'You can submit when your client is connected again. Your drafts are saved.' : nothing ? 'Add a comment or a summary, or approve.' : null;
  const problem = failed ?? (submission?.state === 'unknown' || submission?.state === 'rejected' || submission?.state === 'partial' ? submission.message : null);
  const submit = async () => {
    setFailed(null);
    if (await set({ summary: summary.trim() })) await act('submit', { id, approving: on }).then((ok) => { if (!ok) setFailed(null); });
  };
  if (pull.state !== 'open') return <div className={css.closed}>{pull.state === 'merged' ? 'Merged' : 'Closed'}{pull.closedBy ? ` by ${pull.closedBy.name}` : ''}</div>;
  return (
    <div className={css.decide} ref={box}>
      <button type="button" className={css.approve} aria-pressed={on || approved} disabled={off !== undefined} title={off ?? (on ? 'Sent when you submit. Click to undo.' : again ? 'New changes came in after you approved' : 'Adds your approval to the review')} onClick={() => void set({ approving: !on, decision: 'comment' })}><Icon name="check" size={13} width={1.8} />{on ? 'Approve' : approved ? 'Approved' : again ? 'Approve again' : 'Approve'}</button>
      <button type="button" className={css.submitBtn} aria-expanded={open} disabled={off !== undefined} title={off} onClick={() => setOpen(!open)}>{sending ? 'Submitting' : 'Submit review'}{sending ? <Spinner size={12} /> : n > 0 && <span className={css.count}>{n}</span>}</button>
      {open && (
        <div className={css.submit} data-submit={id} role="dialog" aria-label="Submit review">
          <div>
            <div className={css.fact}><span data-tone={on ? 'good' : asking ? 'bad' : ''}><Icon name={on ? 'check' : asking ? 'cross' : 'minus'} width={1.7} /></span><b>{on ? 'Approve' : asking ? 'Request changes' : 'Not approving'}</b><Close onClick={() => setOpen(false)} /></div>
            <div className={css.fact}><span><Icon name="comment" width={1.3} /></span><b>{n === 0 ? 'No comments to publish' : n === 1 ? '1 comment will be published' : `${n} comments will be published`}</b></div>
          </div>
          <p className={css.why}>{approvals.given.length} of {approvals.needed} {approvals.needed === 1 ? 'approval' : 'approvals'}{approvals.given.length > 0 && `, from ${namesOf(approvals.given, me).replace(/^You$/, 'you')}`}.{approvals.outdated.length > 0 && ` ${namesOf(approvals.outdated, me)} approved an earlier revision and ${approvals.outdated.length > 1 || approvals.outdated[0]!.id === me ? 'have' : 'has'} to look again.`}</p>
          {review.cleared && !on && <p className={css.cleared} role="status">New changes came in, so your approval was not sent. Look at them, then approve again.</p>}
          <textarea aria-label="Review summary" placeholder="Add a summary (optional)" rows={3} autoFocus value={summary} onChange={(e) => setSummary(e.target.value)} onBlur={() => { if (summary !== review.summary) void set({ summary }); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey && !why && !sending) { e.preventDefault(); void submit(); } }} />
          {!on && boot.capabilities.requestChanges && <Segments label="Decision" value={review.decision} items={[['comment', 'Comment'], ['requestChanges', 'Request changes']]} onPick={(decision) => void set({ decision })} />}
          {problem && !sending && <p className={css.problem} role="alert">{problem}</p>}
          {submission?.state === 'unknown' && <p className={css.why} role="status">{submission.message}</p>}
          {why && !sending && <p className={css.why}>{why}</p>}
          <Button kind="main" style={{ height: 34 }} disabled={sending || why !== null} onClick={() => void submit()}>{sending ? <><Spinner />Submitting</> : problem ? 'Submit again' : 'Submit review'}</Button>
        </div>
      )}
    </div>
  );
}
