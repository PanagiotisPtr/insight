import type { ReactNode } from 'react';
import type { PullDetail } from '@insight/engine';
import type { Nav } from './app.tsx';
import { Avatar, Icon, SearchButton, Spinner } from './bits.tsx';
import css from './bar.module.css';

/** One step of the path. The last one is where you are, and the others lead back there. */
export type Step = { label: string; note?: string; onPick?: () => void };

/**
 * The bar at the top of every screen, always the same: back, the path to where you are, search, and what you can do here.
 * Back goes one step up that path, never to wherever you happened to be before.
 */
export function Bar({ nav, path = [], search, children }: { nav: Nav; path?: Step[]; search?: () => void; children?: ReactNode }) {
  const steps: Step[] = [{ label: 'Dashboard', onPick: () => nav.go({ at: 'inbox' }) }, ...path];
  return (
    <header className={css.bar}>
      <button type="button" className={css.back} aria-label="Back" title="Back  ⌘←" disabled={!path.length} onClick={nav.back}><Icon name="back" size={16} width={1.8} /></button>
      <nav aria-label="Path" className={css.path}>
        <ol>
          {steps.map((s, i) => {
            const here = i === steps.length - 1;
            return (
              <li key={i} aria-current={here ? 'page' : undefined}>
                {here ? <h1 title={s.label}>{s.label}</h1> : <button type="button" className="cut" title={s.label} onClick={s.onPick}>{s.label}</button>}
                {s.note && <span>{s.note}</span>}
              </li>
            );
          })}
        </ol>
      </nav>
      <SearchButton className={css.search} onClick={search ?? (() => nav.openSearch())} />
      {children && <div className={css.end}>{children}</div>}
    </header>
  );
}

/** The top of a pull request, the same on both of its tabs. `actions` finish the review, and the rest changes what the tab shows. */
export function PullBar({ nav, id, tab, detail, note, actions, children }: { nav: Nav; id: string; tab: 'review' | 'walkthrough'; detail: { pull: PullDetail['pull']; row?: PullDetail['row'] } | undefined; note?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const pull = detail?.pull;
  const walk = detail?.row?.walkthrough;
  return (
    <>
      <Bar nav={nav} path={[pull ? { label: pull.title, note: `${pull.repo} #${pull.number}` } : { label: '' }]}>{actions}</Bar>
      <div className={css.tools} role="region" aria-label="Pull request">
        <div className={css.tabs} role="tablist" aria-label="Pull request">
          <button type="button" role="tab" aria-selected={tab === 'review'} onClick={() => { if (tab !== 'review') nav.open(id); }}>Review</button>
          <button type="button" role="tab" aria-selected={tab === 'walkthrough'} title={walk === 'busy' ? 'Being written now' : walk === 'ready' ? undefined : 'There is none yet. You can have it written.'} onClick={() => { if (tab !== 'walkthrough') nav.go({ at: 'walkthrough', id }); }}>Walkthrough{walk === 'busy' && <Spinner size={12} />}</button>
        </div>
        {pull && <div className={css.about}>{note ?? <><Avatar person={pull.author} size={18} /><span className="cut">{pull.author.name}</span><span className={`${css.branch} cut`} title={`From ${pull.sourceBranch} into ${pull.targetBranch}`}>{pull.sourceBranch}<i>→</i>{pull.targetBranch}</span></>}</div>}
        <div className={css.right}>{children}</div>
      </div>
    </>
  );
}
