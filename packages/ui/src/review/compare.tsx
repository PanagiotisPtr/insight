import { useRef, useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import type { Boot, Comparison, PullDetail, Snapshot } from '@insight/engine';
import { ago, Button, Icon, namesOf } from '../bits.tsx';
import bits from '../bits.module.css';
import { AiText, useFollow } from '../ai.tsx';
import { act, type Pair } from '../data.ts';
import type { FileRef } from '../md.tsx';
import css from './revisions.module.css';

/** What is new since your last review, or null when you have seen it all. */
export function sinceMine(d: PullDetail, me: string | undefined): Pair | null {
  const { reviews, revisions, revision } = d.pull;
  const mine = reviews.findLast((r) => r.person.id === me)?.revision;
  return mine !== undefined && mine !== revision && revisions.some((r) => r.id === mine) ? { base: mine, revision } : null;
}
const numberOf = (d: PullDetail, id: string) => d.pull.revisions.find((r) => r.id === id)?.number ?? '?';

/** "today at 14:05", "December 22" or "December 22, 2025". */
export function dayOf(iso: string) {
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return `today at ${d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
  return d.toLocaleDateString('en', { month: 'long', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** Every revision, to see it as it was, and below them what to compare it with. */
export function RevisionMenu({ detail: d, shown, me, pair, canCompare, onPick, className, labelClass }: {
  detail: PullDetail; /** The revision on screen when nothing is picked. */ shown: string; me: string | undefined; pair: Pair | null; canCompare: boolean; onPick(p: Pair | null): void;
  className?: string | undefined; labelClass?: string | undefined;
}) {
  const { revisions, revision, reviews } = d.pull;
  const now = pair?.revision ?? shown;
  const base = pair?.base ?? null;
  const n = (id: string) => numberOf(d, id);
  const text = base ? `Revision ${n(base)} → ${n(now)}` : `Revision ${n(now)}`;
  const mine = sinceMine(d, me);
  const reviewed = new Set(reviews.filter((r) => r.person.id === me).map((r) => r.revision));
  const at = (id: string) => revisions.findIndex((r) => r.id === id);
  const newest = revisions.toReversed();
  const compare = (other: string): Pair => (at(other) < at(now) ? { base: other, revision: now } : { base: now, revision: other });
  const same = (p: Pair | null) => p !== null && base !== null && p.base === base && p.revision === now;
  const tick = (on: boolean) => <Icon name="check" size={13} width={1.8} className={`${bits.tick} ${on ? '' : css.off}`} />;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={`${bits.btn} ${className ?? ''}`} aria-label={`Revision: ${text}`} title="See any revision, or compare two">
        <Icon name="revisions" width={1.3} /><span className={labelClass}>{text}</span><Icon name="down" size={9} width={1.5} className={labelClass} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={bits.menuTop} align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className={`${bits.menu} ${css.menu}`}>
            <Menu.RadioGroup value={base ? null : now} aria-label="Revisions">
              {newest.map((r) => (
                <Menu.RadioItem key={r.id} value={r.id} closeOnClick className={`${bits.item} ${css.item}`} disabled={!canCompare && r.id !== shown && r.id !== revision} onClick={() => onPick(r.id === revision ? null : { base: null, revision: r.id })}>
                  {tick(!base && r.id === now)}
                  <span className={css.words}>
                    <span className={css.first}><b>Revision {r.number}</b>{r.id === revision && <i className={css.latest}>Latest</i>}{reviewed.has(r.id) && <i>You reviewed this</i>}</span>
                    {r.title && <span className={css.title} title={r.title}>{r.title}</span>}
                    <small>{[r.author?.name, ago(r.createdAt, true)].filter(Boolean).join(', ')}</small>
                  </span>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {canCompare && revisions.length > 1 && (
              <>
                <div className={bits.rule} />
                <Menu.RadioGroup value={base ? (same(mine) ? 'mine' : base) : null} aria-label="Compare">
                  {mine && <Menu.RadioItem value="mine" closeOnClick className={`${bits.item} ${css.item} ${css.slim}`} onClick={() => onPick(mine)}>{tick(same(mine))}<b>Changes since your last review</b><small>{n(mine.base!)} → {n(mine.revision)}</small></Menu.RadioItem>}
                  <div className={css.group}>Compare revision {n(now)} with</div>
                  {newest.filter((r) => r.id !== now).map((r) => (
                    <Menu.RadioItem key={r.id} value={r.id} closeOnClick aria-label={`Compare with revision ${r.number}`} className={`${bits.item} ${css.item} ${css.slim}`} onClick={() => onPick(compare(r.id))}>
                      {tick(base === r.id && !same(mine))}<b>Revision {r.number}</b><small>{ago(r.createdAt, true)}</small>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Says that this is an earlier revision, and leads back. */
export function PastBar({ detail: d, me, revision, past, onLatest }: { detail: PullDetail; me: string; revision: string; past: Snapshot | undefined; onLatest(): void }) {
  const r = d.pull.revisions.find((x) => x.id === revision);
  if (!r) return null;
  const given = past?.approvals.given ?? [];
  return (
    <section className={css.line} aria-label="Earlier revision">
      <p>You are looking at <b>revision {r.number} of {d.pull.revisions.at(-1)!.number}</b>, from {dayOf(r.createdAt)}.{past && <span> {given.length ? `Approved then by ${namesOf(given, me).replace(/^You\b/, 'you')}` : 'Nobody had approved it'}. Read only.</span>}</p>
      <button type="button" onClick={onLatest}>Go to the latest</button>
    </section>
  );
}

/** Says what is compared, and holds the summary of it. */
export function CompareBar({ detail: d, boot, pair, data, onPick, onRef }: { detail: PullDetail; boot: Boot; pair: Pair & { base: string }; data: Comparison | undefined; onPick(p: Pair | null): void; onRef(r: FileRef): void }) {
  const [hidden, setHidden] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const s = data?.summary ?? null;
  useFollow(box, s?.state === 'streaming' && !hidden);
  const input = { id: d.pull.id, ...pair };
  const online = boot.client.state === 'ok' || boot.client.state === 'degraded';
  const canAsk = boot.capabilities.revisionSummary;
  const ask = () => { setHidden(false); void act('summarize', input); };
  const askTitle = !canAsk ? 'Your client cannot summarize changes' : online ? 'Write a summary of what changed between these revisions' : 'You can ask for a summary when the client is back';
  const old = pair.revision !== d.pull.revision;
  return (
    <section className={css.compare} aria-label="Comparison">
      <div className={css.top}>
        <p><b>Revision {numberOf(d, pair.base)} <i>→</i> Revision {numberOf(d, pair.revision)}</b>{old && <span title={`You can only comment and approve on the latest revision, which is ${numberOf(d, d.pull.revision)}`}>Read only</span>}</p>
        <div className={css.end}>
          {canAsk && !s && <Button disabled={!online || !data?.files.length} title={askTitle} onClick={ask}><Icon name="spark" width={1.3} />Summarize</Button>}
          {s?.state === 'streaming' && <Button onClick={() => void act('stopSummary', input)}>Stop</Button>}
          {s && s.state !== 'streaming' && <Button aria-expanded={!hidden} onClick={() => setHidden(!hidden)}>{hidden ? 'Show summary' : 'Hide summary'}</Button>}
          {old && <Button title="Compare with the latest revision" onClick={() => onPick({ ...pair, revision: d.pull.revision })}>With the latest</Button>}
          <Button onClick={() => onPick(null)}>Stop comparing</Button>
        </div>
      </div>
      {s && !hidden && (
        <div className={css.summary} ref={box} role="region" aria-label="Summary" tabIndex={0}>
          <AiText what="summary" state={s.state} text={s.markdown} live={s.live} onRef={onRef} blocked={!online} onRetry={ask} />
          {s.state === 'done' && <div className={css.again}><button type="button" disabled={!online} title={askTitle} onClick={ask}>Write it again</button></div>}
        </div>
      )}
    </section>
  );
}
