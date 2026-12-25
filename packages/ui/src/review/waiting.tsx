import type { Boot, PanelPlace, PullDetail, Settings } from '@insight/engine';
import type { Nav } from '../app.tsx';
import { Back, bits } from '../bits.tsx';
import { Block, Bone, CodeBones, Shape, TalkBones, TreeBones } from '../skeleton.tsx';
import css from './review.module.css';

export type PanelId = keyof Settings['panels'];
export const PANELS: PanelId[] = ['files', 'ai', 'threads', 'activity'];
const LABELS = { files: 'Files', ai: 'Ask AI', threads: 'Threads', activity: 'Activity' };

/** The review before anything of it is here, with every part where it will be. */
export function ReviewShape({ on, pull, boot, nav }: { on: boolean; pull: PullDetail['pull'] | undefined; boot: Boot; nav: Nav }) {
  const { panels } = boot.settings;
  const dock = (place: Exclude<PanelPlace, 'hidden'>) => {
    const list = PANELS.filter((p) => panels[p] === place);
    if (!list.length) return null;
    return (
      <aside className={css[place]}>
        {!(list.length === 1 && list[0] === 'files') && <div className={css.tabs}>{list.map((p, i) => <button key={p} type="button" disabled aria-pressed={i === 0}>{LABELS[p]}</button>)}</div>}
        {list[0] === 'files' ? <TreeBones on={on} /> : <TalkBones on={on} />}
      </aside>
    );
  };
  return (
    <div className={css.app} aria-busy="true">
      <header className={`${bits.head} ${css.head}`}>
        <Back label="Back to inbox" onClick={nav.back} />
        <div className={`${css.name} ${bits.grab}`}>{pull
          ? <><h1 className={css.title}>{pull.title}</h1><div className={`${css.sub} cut`}>{pull.repo} #{pull.number} by {pull.author.name}, from <code>{pull.sourceBranch}</code> into <code>{pull.targetBranch}</code></div></>
          : <Shape on={on}><div className={css.title}><Bone w={280} /></div><div className={css.sub}><Bone w={360} /></div></Shape>}</div>
        <div className={css.brk} />
        <Shape on={on} className={css.ghost}>{[34, 34, 120, 34, 92, 112].map((w, i) => <Block key={i} w={w} h={32} round={7} />)}</Shape>
      </header>
      <div className={css.cols}>
        {dock('left')}
        <main className={css.diff}><Shape on={on} className={css.bar}><Bone w={240} /></Shape><CodeBones on={on} />{dock('bottom')}</main>
        {dock('right')}
      </div>
    </div>
  );
}
