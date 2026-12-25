import { useState } from 'react';
import type { Boot, Comparison, PullDetail } from '@insight/engine';
import { ago, Button, ChoiceMenu, Icon, type Choice } from '../bits.tsx';
import { act, type Pair } from '../data.ts';
import { Md, type FileRef } from '../md.tsx';
import { ProseBones } from '../skeleton.tsx';
import css from './review.module.css';

type What = 'all' | 'mine' | 'two';
/** What is new since your last review, or null when you have seen it all. */
export function sinceMine(d: PullDetail, me: string | undefined): Pair | null {
  const { reviews, revisions, revision } = d.pull;
  const mine = reviews.findLast((r) => r.person.id === me)?.revision;
  return mine !== undefined && mine !== revision && revisions.some((r) => r.id === mine) ? { base: mine, revision } : null;
}
const numberOf = (d: PullDetail, id: string) => d.pull.revisions.find((r) => r.id === id)?.number ?? '?';

/** Chooses between the whole change and what is new in it. */
export function RevisionMenu({ detail: d, me, pair, onPick, className, labelClass }: { detail: PullDetail; me: string | undefined; pair: Pair | null; onPick(p: Pair | null): void; className?: string | undefined; labelClass?: string | undefined }) {
  const { revisions, revision, targetBranch, reviews } = d.pull;
  const mine = sinceMine(d, me);
  const one = revisions.length < 2;
  const reviewed = reviews.some((r) => r.person.id === me);
  const value: What = !pair ? 'all' : mine && pair.base === mine.base && pair.revision === mine.revision ? 'mine' : 'two';
  const choices: Choice<What>[] = [
    { value: 'all', label: 'All changes', tip: `Everything that goes into ${targetBranch}`, icon: 'revisions' },
    { value: 'mine', label: 'Since your last review', tip: mine ? `Revision ${numberOf(d, mine.base)} to ${numberOf(d, revision)}` : reviewed ? 'You have reviewed the newest revision' : 'You have not reviewed this yet', icon: 'waiting', disabled: !mine },
    { value: 'two', label: 'Two revisions', tip: one ? 'There is only one revision' : `Compare any two of ${revisions.length}`, icon: 'split', disabled: one },
  ];
  return <ChoiceMenu label="Changes" choices={choices} value={value} className={className} labelClass={labelClass} onPick={(v) => onPick(v === 'all' ? null : v === 'mine' ? mine : { base: revisions.at(-2)!.id, revision })} />;
}

/** Says what is compared, and holds the summary of it. */
export function CompareBar({ detail: d, boot, pair, data, onPick, onRef }: { detail: PullDetail; boot: Boot; pair: Pair; data: Comparison | undefined; onPick(p: Pair | null): void; onRef(r: FileRef): void }) {
  const [hidden, setHidden] = useState(false);
  const list = d.pull.revisions;
  const at = (id: string) => list.findIndex((r) => r.id === id);
  const choice = (r: (typeof list)[number]): Choice<string> => ({ value: r.id, label: `${r.number}${r.title ? `. ${r.title}` : ''}`, tip: [r.author?.name, ago(r.createdAt, true), ...(r.id === d.pull.revision ? ['newest'] : [])].filter(Boolean).join(', ') });
  const text = (id: string) => `Revision ${numberOf(d, id)}`;
  const s = data?.summary ?? null;
  const input = { id: d.pull.id, ...pair };
  const online = boot.client.state === 'ok' || boot.client.state === 'degraded';
  const canAsk = boot.capabilities.revisionSummary;
  const ask = () => { setHidden(false); void act('summarize', input); };
  const askTitle = !canAsk ? 'Your client cannot summarize changes' : online ? 'Write a summary of what changed between these revisions' : 'You can ask for a summary when the client is back';
  return (
    <section className={css.compare} aria-label="Comparison">
      <div className={css.compareTop}>
        <span className={css.pair}>What changed from
          <ChoiceMenu label="From" align="start" className={css.pick} text={text(pair.base)} value={pair.base} choices={list.slice(0, -1).map(choice).reverse()} onPick={(base) => onPick({ base, revision: at(base) < at(pair.revision) ? pair.revision : d.pull.revision })} />
          to
          <ChoiceMenu label="To" align="start" className={css.pick} text={text(pair.revision)} value={pair.revision} choices={list.slice(1).map(choice).reverse()} onPick={(revision) => onPick({ base: at(pair.base) < at(revision) ? pair.base : list[at(revision) - 1]!.id, revision })} />
        </span>
        <span className={css.compareEnd}>
          {!s && <Button disabled={!canAsk || !online || !data?.files.length} title={askTitle} onClick={ask}><Icon name="spark" width={1.3} />{canAsk ? 'Summarize' : 'No summaries'}</Button>}
          {s?.state === 'streaming' && <Button onClick={() => void act('stopSummary', input)}>Stop</Button>}
          {s && s.state !== 'streaming' && <Button aria-expanded={!hidden} onClick={() => setHidden(!hidden)}>{hidden ? 'Show summary' : 'Hide summary'}</Button>}
          <Button onClick={() => onPick(null)}>All changes</Button>
        </span>
      </div>
      {pair.revision !== d.pull.revision && <div className={css.older}><span>This ends at an older revision, so you cannot comment here.</span><button type="button" onClick={() => onPick({ ...pair, revision: d.pull.revision })}>Compare up to the newest</button></div>}
      {s && !hidden && (
        <div className={css.summary} role="region" aria-label="Summary" aria-busy={s.state === 'streaming'} tabIndex={0}>
          {s.markdown ? <Md text={s.markdown} onRef={onRef} /> : s.state === 'streaming' ? <ProseBones on n={3} /> : null}
          {(s.state === 'failed' || s.state === 'stopped') && <div className={css.failed} role="status">{s.state === 'failed' ? 'The summary did not arrive.' : 'Stopped.'} <button type="button" disabled={!online} onClick={ask}>Try again</button></div>}
          {s.state === 'done' && <div className={css.failed}><button type="button" disabled={!online} title={askTitle} onClick={ask}>Write it again</button></div>}
        </div>
      )}
    </section>
  );
}
